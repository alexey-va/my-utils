import { useState, type ReactNode } from "react";
import { Button, Drawer, Layout } from "antd";
import { MenuOutlined } from "@ant-design/icons";
import { useLocation } from "react-router-dom";
import { featureCatalog } from "../config/featureCatalog";
import ThemePicker from "../theme/ThemePicker";
import AppSider from "./AppSider";

export default function AppShell({ children }: { children: ReactNode }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const { pathname } = useLocation();
  const page = featureCatalog.find(
    (feature) => feature.path === pathname || feature.paths?.includes(pathname),
  );
  return (
    <Layout hasSider className="workspace">
      <div className="workspace__desktop-nav">
        <AppSider />
      </div>
      <Layout className="workspace__content">
        <a className="workspace__skip" href="#workspace-main">
          К содержимому
        </a>
        <header className="workspace__topbar">
          <Button
            className="workspace__menu-toggle"
            type="text"
            icon={<MenuOutlined />}
            aria-label="Открыть навигацию"
            aria-haspopup="dialog"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen(true)}
          />
          <div className="workspace__breadcrumb">
            <span>My Utils</span>
            <span className="workspace__location">
              <span aria-hidden>/</span>
              <strong>{page?.label ?? "Аккаунт"}</strong>
            </span>
          </div>
          <div className="workspace__topbar-end">
            <ThemePicker />
          </div>
        </header>
        <Layout.Content id="workspace-main" tabIndex={-1}>
          {children}
        </Layout.Content>
      </Layout>
      <Drawer
        rootClassName="workspace-nav-drawer"
        title="Навигация"
        placement="left"
        width={280}
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        styles={{ body: { padding: 0 } }}
        destroyOnHidden
      >
        <AppSider mobile onNavigate={() => setMenuOpen(false)} />
      </Drawer>
    </Layout>
  );
}
