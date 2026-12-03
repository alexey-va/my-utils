import { useLogin } from "@refinedev/core";
import { Alert, Button, Form, Input } from "antd";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import PageLayout from "../../shared/components/PageLayout";
import AppPanel from "../../shared/components/AppPanel";
import { useStoredUser } from "../../auth/useStoredUser";
import {
  LOGIN_REDIRECT_QUERY,
  PATH_ACCOUNT,
  PATH_ADMIN,
  PATH_HOME,
  PATH_REGISTER,
} from "../../config/paths";

export default function Login() {
  const [searchParams] = useSearchParams();
  const rawTo = searchParams.get(LOGIN_REDIRECT_QUERY);
  const redirectTo = rawTo || PATH_ADMIN;
  const identity = useStoredUser();
  const { mutate: login, isPending, data, error } = useLogin({
    mutationOptions: { networkMode: "always" },
  });
  const loginError = data?.error?.message ?? error?.message;

  if (identity) {
    return <Navigate to={identity.mustChangePassword ? PATH_ACCOUNT : redirectTo} replace />;
  }

  return (
    <PageLayout title="Sign in">
      <AppPanel className="auth-panel">
        <Form
          layout="vertical"
          requiredMark={false}
          onFinish={(values: { login: string; password: string }) =>
            login({ ...values, redirectTo })
          }
        >
          <Form.Item name="login" label="Username or email" rules={[{ required: true }]}>
            <Input autoComplete="username" size="large" autoFocus />
          </Form.Item>
          <Form.Item name="password" label="Password" rules={[{ required: true }]}>
            <Input.Password autoComplete="current-password" size="large" />
          </Form.Item>
          {loginError ? (
            <Alert
              type="error"
              showIcon
              message={loginError}
              className="auth-panel__alert"
            />
          ) : null}
          <Button type="primary" htmlType="submit" loading={isPending} size="large" block>
            Sign in
          </Button>
        </Form>
        <nav className="auth-panel__links" aria-label="Sign-in options">
          <Link to={PATH_REGISTER}>Create an account</Link>
          <Link to={PATH_HOME}>Continue as guest</Link>
        </nav>
      </AppPanel>
    </PageLayout>
  );
}
