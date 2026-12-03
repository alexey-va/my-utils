import { Suspense, useEffect, useState, type ComponentType, type ReactNode } from "react";
import { Routes, Route, Navigate, Link, createPath, useLocation } from "react-router-dom";
import { Button, Result } from "antd";
import { refreshSession } from "../api/client";
import { isLoggedIn, removeLegacySession, subscribeToSession } from "../auth/session";
import { useStoredUser } from "../auth/useStoredUser";
import LoginPage from "../features/auth/LoginPage";
import { appFeatures } from "../config/features";
import { PATH_ACCOUNT, PATH_LOGIN, PATH_REGISTER } from "../config/paths";
import { useAppUpdates } from "../shared/hooks/useAppUpdates";
import { useAppLocale } from "../shared/appLocale";
import ModuleStatus from "../shared/components/ModuleStatus";
import { lazySection } from "../shared/lazySection";
import AuthNotice from "./AuthNotice";
import { loginPathWithRedirect, rememberSection } from "./authNavigation";
import RequireAuth from "./RequireAuth";
import RequireAdmin from "./RequireAdmin";

const RegisterPage = lazySection(() => import("../features/auth/RegisterPage"));
const AccountPage = lazySection(() => import("../features/auth/AccountPage"));

function featureRoutePath(path: string): string | undefined {
  if (path === "/") {
    return undefined;
  }
  return path.replace(/^\//, "");
}

function FeatureRoute({
  Page,
  requiresAuth,
  requiresAdmin,
}: {
  Page: ComponentType;
  requiresAuth?: boolean;
  requiresAdmin?: boolean;
}) {
  const { pathname } = useLocation();
  const user = useStoredUser();
  useEffect(() => {
    if (user) rememberSection(user, pathname);
  }, [pathname, user]);

  let page = <Page />;
  if (requiresAdmin) {
    page = <RequireAdmin>{page}</RequireAdmin>;
  }
  if (requiresAuth) {
    page = <RequireAuth>{page}</RequireAuth>;
  }
  return page;
}

const RESUME_REFRESH_INTERVAL = 24 * 60 * 60 * 1000;

export default function AppRoutes() {
  const location = useLocation();
  const locale = useAppLocale();
  const isRu = locale === "ru";
  useAppUpdates(location.pathname);
  const [recovery, setRecovery] = useState<"pending" | "ready" | "unavailable">(
    () => isLoggedIn() ? "ready" : "pending",
  );
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    removeLegacySession();
    let mounted = true;
    let lastRefresh = Date.now();
    let needsRecovery = !isLoggedIn();

    function recover() {
      if (!needsRecovery) {
        return;
      }
      void refreshSession().then((result) => {
        if (mounted) {
          needsRecovery = result === "unavailable" && !isLoggedIn();
          setRecovery(needsRecovery ? "unavailable" : "ready");
        }
      });
    }

    const unsubscribe = subscribeToSession(() => {
      if (needsRecovery && isLoggedIn()) {
        needsRecovery = false;
        setRecovery("ready");
      }
    });
    recover();

    function refreshAfterResume() {
      if (document.visibilityState !== "visible") {
        return;
      }
      if (needsRecovery && !isLoggedIn()) {
        recover();
        return;
      }
      if (!isLoggedIn() || Date.now() - lastRefresh < RESUME_REFRESH_INTERVAL) {
        return;
      }
      lastRefresh = Date.now();
      void refreshSession().then((result) => {
        if (result === "unavailable") {
          lastRefresh = 0;
        }
      });
    }

    document.addEventListener("visibilitychange", refreshAfterResume);
    window.addEventListener("online", refreshAfterResume);
    return () => {
      mounted = false;
      unsubscribe();
      document.removeEventListener("visibilitychange", refreshAfterResume);
      window.removeEventListener("online", refreshAfterResume);
    };
  }, [attempt]);

  function afterRecovery(page: ReactNode, allowManualEntry = false) {
    if (recovery === "pending") {
      return (
        <section className="module-status" role="status" lang={locale}>
          {isRu ? "Восстанавливаем вход…" : "Restoring your session…"}
        </section>
      );
    }
    if (recovery === "unavailable" && !allowManualEntry) {
      return (
        <section className="module-status" lang={locale}>
          <span role="status">{isRu ? "Не удалось восстановить вход." : "Could not restore your session."}</span>
          <Button onClick={() => {
            setRecovery("pending");
            setAttempt((value) => value + 1);
          }}>
            {isRu ? "Повторить" : "Retry"}
          </Button>
          <Link to={loginPathWithRedirect(createPath(location))}>{isRu ? "Войти" : "Sign in"}</Link>
        </section>
      );
    }
    return page;
  }

  return (
    <>
      <AuthNotice />
      <Suspense fallback={<ModuleStatus />}>
        <Routes>
          {appFeatures.map((feature) => {
            const { id, path, Page, requiresAuth, requiresAdmin, index, paths, aliases } = feature;
            const routePath = featureRoutePath(path);
            const featurePage = (
              <FeatureRoute Page={Page} requiresAuth={requiresAuth} requiresAdmin={requiresAdmin} />
            );
            const element = requiresAuth || requiresAdmin ? afterRecovery(featurePage) : featurePage;

            return (
              <Route key={id}>
                {index ? (
                  <Route
                    index
                    element={element}
                  />
                ) : null}
                {routePath ? (
                  <Route
                    path={routePath}
                    element={element}
                  />
                ) : null}
                {paths?.map((additionalPath) => {
                  const additionalRoutePath = featureRoutePath(additionalPath);
                  return additionalRoutePath ? (
                    <Route
                      key={`${id}-${additionalPath}`}
                      path={additionalRoutePath}
                      element={element}
                    />
                  ) : null;
                })}
                {aliases?.map((alias) => (
                  <Route key={`${id}-${alias}`} path={alias} element={
                    <Navigate to={{ pathname: path, search: location.search, hash: location.hash }} replace />
                  } />
                ))}
              </Route>
            );
          })}
          <Route path={PATH_LOGIN.replace(/^\//, "")} element={<LoginPage />} />
          <Route path={PATH_REGISTER.replace(/^\//, "")} element={afterRecovery(<RegisterPage />, true)} />
          <Route
            path={PATH_ACCOUNT.replace(/^\//, "")}
            element={afterRecovery(
              <RequireAuth>
                <AccountPage />
              </RequireAuth>,
            )}
          />
          <Route
            path="*"
            element={
              <Result
                status="404"
                title="Page not found"
                extra={
                  <Button type="primary" href="/">
                    Open Workout
                  </Button>
                }
              />
            }
          />
        </Routes>
      </Suspense>
    </>
  );
}
