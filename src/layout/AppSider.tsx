import { useCallback, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Layout, Menu, Tooltip } from "antd";
import {
  HomeOutlined,
  LoginOutlined,
  LogoutOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  UserOutlined,
} from "@ant-design/icons";
import { useMenu } from "@refinedev/core";
import { APP_NAME } from "../config/appBranding";
import { PATH_ACCOUNT, PATH_HOME, PATH_LOGIN } from "../config/paths";
import { SIDER_EXPANDED_WIDTH, SIDER_RAIL_WIDTH } from "../config/sidebar";
import { useConfirmLogout } from "../shared/hooks/useConfirmLogout";
import { buildMenuRouteMap } from "../shared/utils/buildMenuRouteMap";
import { useAppLocale } from "../shared/appLocale";
import AppTitle from "./AppTitle";
import SiderFooterButton from "./SiderFooterButton";
import { renderSiderMenu } from "./sider/renderSiderMenu";
import { useStoredUser } from "../auth/useStoredUser";

export default function AppSider({
  mobile = false,
  signInPath,
  activeFeature,
  onNavigate,
}: {
  mobile?: boolean;
  signInPath: string;
  activeFeature?: string;
  onNavigate?: () => void;
}) {
  const [expanded, setExpanded] = useState(mobile);
  const location = useLocation();
  const navigate = useNavigate();
  const onGrafanaTab = location.pathname === "/observability";
  const identity = useStoredUser();
  const locale = useAppLocale();
  const ru = locale === "ru";
  const { menuItems, selectedKey: resourceKey, defaultOpenKeys } = useMenu();
  const selectedKey = menuItems.find((item) => item.name === activeFeature)?.key ?? resourceKey;
  const confirmLogout = useConfirmLogout();

  const routeByKey = useMemo(() => buildMenuRouteMap(menuItems), [menuItems]);
  const siderWidth = expanded ? SIDER_EXPANDED_WIDTH : SIDER_RAIL_WIDTH;

  const handleMenuClick = useCallback(
    ({ key }: { key: string }) => {
      const route = routeByKey.get(key);
      if (route) {
        navigate(route);
        onNavigate?.();
      }
    },
    [routeByKey, navigate, onNavigate],
  );

  const menuNodes = renderSiderMenu({ tree: menuItems, selectedKey, identity, locale });

  const signInLabel = ru ? "Войти" : "Sign in";
  const signOutLabel = ru ? "Выйти" : "Logout";
  const toggleLabel = expanded ? (ru ? "Свернуть" : "Collapse") : (ru ? "Развернуть" : "Expand");

  const brand = <AppTitle />;

  return (
    <Layout.Sider
      lang={locale}
      className={`app-sider${expanded ? " app-sider--expanded" : ""}${mobile ? " app-sider--mobile" : ""}`}
      collapsed={false}
      width={mobile ? "100%" : siderWidth}
      collapsible={false}
      trigger={null}
    >
      <div className="app-sider__inner">
        {!mobile && (
          <div className="app-sider__brand">
            {expanded ? (
              brand
            ) : (
              <Tooltip title={APP_NAME} placement="right">
                <div className="app-sider__brand-hit">{brand}</div>
              </Tooltip>
            )}
          </div>
        )}

        <Menu
          className="app-sider__menu"
          mode="inline"
          inlineCollapsed={!expanded}
          selectedKeys={selectedKey ? [selectedKey] : []}
          defaultOpenKeys={defaultOpenKeys}
          onClick={handleMenuClick}
        >
          {menuNodes}
        </Menu>

        <div className="app-sider__footer">
          {onGrafanaTab ? (
            <SiderFooterButton
              expanded={expanded}
              icon={<HomeOutlined />}
              label={ru ? "В приложение" : "Back to app"}
              onClick={() => {
                navigate(PATH_HOME);
                onNavigate?.();
              }}
            />
          ) : null}
          {identity ? (
            <SiderFooterButton
              expanded={expanded}
              icon={<UserOutlined />}
              label={identity.username}
              onClick={() => {
                navigate(PATH_ACCOUNT);
                onNavigate?.();
              }}
            />
          ) : null}
          {(identity || location.pathname !== PATH_LOGIN) && (
            <SiderFooterButton
              expanded={expanded}
              icon={identity ? <LogoutOutlined /> : <LoginOutlined />}
              label={identity ? signOutLabel : signInLabel}
              onClick={() => {
                if (identity) {
                  confirmLogout();
                } else {
                  navigate(signInPath);
                }
                onNavigate?.();
              }}
            />
          )}
          {!mobile ? (
            <SiderFooterButton
              expanded={expanded}
              icon={expanded ? <MenuFoldOutlined /> : <MenuUnfoldOutlined />}
              label={toggleLabel}
              ariaLabel={ru ? `${toggleLabel} меню` : `${toggleLabel} sidebar`}
              onClick={() => setExpanded((value) => !value)}
            />
          ) : null}
        </div>
      </div>
    </Layout.Sider>
  );
}
