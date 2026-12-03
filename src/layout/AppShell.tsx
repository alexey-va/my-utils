import { useState, type ReactNode } from "react";
import { Button, Drawer, Layout } from "antd";
import { LoginOutlined, MenuOutlined } from "@ant-design/icons";
import { createPath, Link, useLocation } from "react-router-dom";
import { featureCatalog } from "../config/featureCatalog";
import { PATH_HOME, PATH_LOGIN, PATH_REGISTER } from "../config/paths";
import { useStoredUser } from "../auth/useStoredUser";
import { useAppLocale } from "../shared/appLocale";
import ThemePicker from "../theme/ThemePicker";
import AppSider from "./AppSider";
import { loginPathWithRedirect } from "./authNavigation";
import "./mobileNavigation.css";

export default function AppShell({ children }: { children: ReactNode }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const location = useLocation();
  const { pathname } = location;
  const identity = useStoredUser();
  const locale = useAppLocale();
  const ru = locale === "ru";
  const signInPath = loginPathWithRedirect(pathname === PATH_REGISTER ? PATH_HOME : createPath(location));
  const page = featureCatalog.find(
    (feature) => feature.path === pathname || feature.paths?.includes(pathname),
  );
  return (
    <Layout hasSider className="workspace">
      <div className="workspace__desktop-nav">
        <AppSider signInPath={signInPath} activeFeature={page?.id} />
      </div>
      <Layout className="workspace__content">
        <a className="workspace__skip" href="#workspace-main">
          {ru ? "К содержимому" : "Skip to content"}
        </a>
        <header className="workspace__topbar" lang={locale}>
          <Button
            className="workspace__menu-toggle"
            type="text"
            icon={<MenuOutlined />}
            aria-label={ru ? "Открыть меню" : "Open menu"}
            aria-haspopup="dialog"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen(true)}
          />
          <div className="workspace__breadcrumb">
            <span>My Utils</span>
            <span className="workspace__location">
              <span aria-hidden>/</span>
              <strong>{(ru && page?.labelRu) || page?.label || (ru ? "Аккаунт" : "Account")}</strong>
            </span>
          </div>
          <div className="workspace__topbar-end">
            {!identity && pathname !== PATH_LOGIN && (
              <Link
                className="workspace__sign-in"
                to={signInPath}
                aria-label={ru ? "Войти в аккаунт" : "Sign in to your account"}
              >
                <LoginOutlined aria-hidden />
                {ru ? "Войти" : "Sign in"}
              </Link>
            )}
            <ThemePicker />
          </div>
        </header>
        <Layout.Content id="workspace-main" tabIndex={-1}>
          {children}
        </Layout.Content>
      </Layout>
      <Drawer
        rootClassName="workspace-nav-drawer"
        title={ru ? "Меню" : "Menu"}
        closable={{ placement: "end", "aria-label": ru ? "Закрыть меню" : "Close menu" }}
        placement="top"
        height="auto"
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        styles={{ body: { padding: 0 } }}
        destroyOnHidden
      >
        <AppSider mobile signInPath={signInPath} activeFeature={page?.id} onNavigate={() => setMenuOpen(false)} />
      </Drawer>
    </Layout>
  );
}
