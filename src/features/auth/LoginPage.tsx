import { useEffect, useRef, useState } from "react";
import { useLogin } from "@refinedev/core";
import { Button, Form, Input } from "antd";
import { ExclamationCircleOutlined, EyeInvisibleOutlined, EyeOutlined } from "@ant-design/icons";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import PageLayout from "../../shared/components/PageLayout";
import AppPanel from "../../shared/components/AppPanel";
import { useStoredUser } from "../../auth/useStoredUser";
import { useAppLocale } from "../../shared/appLocale";
import {
  LOGIN_SESSION_RECOVERY_ERROR,
  restoreLoginSession,
  setGuestSessionRecoveryPaused,
} from "../../providers/authProvider";
import {
  LOGIN_REDIRECT_QUERY,
  PATH_ACCOUNT,
  PATH_ADMIN,
  PATH_HOME,
  PATH_REGISTER,
} from "../../config/paths";
import "./login.css";

type LoginValues = { login: string; password: string };
type RestoreState = "pending" | Awaited<ReturnType<typeof restoreLoginSession>>;

function loginFailure(message: string, ru: boolean) {
  switch (message) {
    case "Invalid credentials":
      return ru ? "Неверный логин или пароль." : message;
    case "Validation failed":
      return ru ? "Проверьте логин и пароль." : "Check your username and password.";
    case "Could not confirm sign-in.":
      return ru ? "Не удалось подтвердить вход." : message;
    case "Sign-in cancelled.":
      return ru ? "Вход отменён." : message;
    case "Could not reach the server. Check your connection and try again.":
      return ru ? "Нет связи с сервером. Попробуйте ещё раз." : message;
    default:
      return ru ? "Не удалось войти. Попробуйте ещё раз." : "Could not sign in. Please try again.";
  }
}

export default function Login() {
  const [searchParams] = useSearchParams();
  const rawTo = searchParams.get(LOGIN_REDIRECT_QUERY);
  const redirectTo = rawTo || PATH_ADMIN;
  const identity = useStoredUser();
  const locale = useAppLocale();
  const ru = locale === "ru";
  const [form] = Form.useForm<LoginValues>();
  const currentLogin = Form.useWatch("login", form);
  const [attemptedLogin, setAttemptedLogin] = useState<string>();
  const [restoreState, setRestoreState] = useState<RestoreState>();
  const activeLogin = useRef<AbortController | null>(null);
  const [waitState, setWaitState] = useState<"slow" | "cancelling">();
  const { mutate: login, isPending, data, error } = useLogin({
    mutationOptions: { networkMode: "always" },
  });
  useEffect(() => () => {
    activeLogin.current?.abort();
    setGuestSessionRecoveryPaused(false);
  }, []);

  useEffect(() => {
    if (!isPending) return;
    const timer = window.setTimeout(() => setWaitState("slow"), 5000);
    return () => window.clearTimeout(timer);
  }, [isPending]);

  const loginError = currentLogin === attemptedLogin ? data?.error?.message ?? error?.message : undefined;
  const cancelled = data?.error?.name === "LoginCancelled";
  const restoring = restoreState === "pending";
  const sessionMissing = restoreState === "expired" || restoreState === "different-account";
  const canRestore = data?.error?.name === LOGIN_SESSION_RECOVERY_ERROR && !sessionMissing;
  let feedback = loginError && loginFailure(loginError, ru);
  if (feedback && sessionMissing) {
    feedback = ru ? "Сессия не найдена. Войдите ещё раз." : "No matching session found. Please sign in again.";
  } else if (feedback && restoreState === "unavailable") {
    feedback = ru ? "Не удалось проверить сессию. Попробуйте ещё раз." : "Could not check the session. Please try again.";
  }

  if (identity) {
    return <Navigate to={identity.mustChangePassword ? PATH_ACCOUNT : redirectTo} replace />;
  }

  return (
    <PageLayout title={ru ? "Вход" : "Sign in"} className="login-page" lang={locale}>
      <AppPanel className="auth-panel login-panel">
        <Form<LoginValues>
          form={form}
          layout="vertical"
          requiredMark={false}
          aria-busy={isPending || restoring}
          disabled={restoring}
          onFinish={(values) => {
            if (activeLogin.current || isPending || restoring) return;
            const controller = new AbortController();
            activeLogin.current = controller;
            setGuestSessionRecoveryPaused(true);
            setAttemptedLogin(values.login);
            setRestoreState(undefined);
            setWaitState(undefined);
            login({ ...values, redirectTo, signal: controller.signal }, {
              onSettled: () => { activeLogin.current = null; },
            });
          }}
        >
          <Form.Item
            name="login"
            label={ru ? "Логин или почта" : "Username or email"}
            rules={[{ required: true, message: ru ? "Введите логин или почту." : "Enter your username or email." }]}
          >
            <Input
              name="username"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="next"
              size="large"
              autoFocus={window.matchMedia("(hover: hover) and (pointer: fine)").matches}
            />
          </Form.Item>
          <Form.Item
            name="password"
            label={ru ? "Пароль" : "Password"}
            rules={[{ required: true, message: ru ? "Введите пароль." : "Enter your password." }]}
          >
            <Input.Password
              name="password"
              autoComplete="current-password"
              enterKeyHint="go"
              size="large"
              iconRender={(visible) => (
                <button
                  type="button"
                  aria-label={visible ? (ru ? "Скрыть пароль" : "Hide password") : (ru ? "Показать пароль" : "Show password")}
                >
                  {visible ? <EyeOutlined aria-hidden /> : <EyeInvisibleOutlined aria-hidden />}
                </button>
              )}
            />
          </Form.Item>
          {feedback ? (
            <div className="login-feedback">
              <p role={cancelled ? "status" : "alert"}>
                {!cancelled && <ExclamationCircleOutlined aria-hidden />}
                <span>{feedback}</span>
              </p>
              {canRestore && attemptedLogin && (
                <Button
                  className="login-feedback__restore"
                  type="link"
                  disabled={isPending}
                  loading={restoring}
                  onClick={async () => {
                    if (isPending || restoring) return;
                    setRestoreState("pending");
                    try {
                      setRestoreState(await restoreLoginSession(attemptedLogin));
                    } catch {
                      setRestoreState("unavailable");
                    }
                  }}
                >
                  {ru ? "Восстановить сессию" : "Restore session"}
                </Button>
              )}
            </div>
          ) : null}
          <Button type="primary" htmlType="submit" disabled={restoring} loading={isPending} size="large" block>
            {isPending ? (ru ? "Входим…" : "Signing in…") : (ru ? "Войти" : "Sign in")}
          </Button>
          {isPending && waitState && (
            <div className="login-wait">
              <span role="status">
                {waitState === "cancelling"
                  ? (ru ? "Отменяем вход…" : "Cancelling sign-in…")
                  : (ru ? "Ждём ответ сервера…" : "Waiting for the server…")}
              </span>
              <Button
                type="link"
                disabled={waitState === "cancelling"}
                onClick={() => {
                  setWaitState("cancelling");
                  activeLogin.current?.abort();
                }}
              >
                {ru ? "Отменить" : "Cancel"}
              </Button>
            </div>
          )}
        </Form>
        <nav className="auth-panel__links" aria-label={ru ? "Другие варианты входа" : "Sign-in options"}>
          <Link to={PATH_REGISTER}>{ru ? "Создать аккаунт" : "Create an account"}</Link>
          <Link to={PATH_HOME}>{ru ? "Продолжить как гость" : "Continue as guest"}</Link>
        </nav>
      </AppPanel>
    </PageLayout>
  );
}
