import { Refine } from "@refinedev/core";
import routerProvider from "@refinedev/react-router";
import { useCallback } from "react";
import { BrowserRouter, useMatch } from "react-router-dom";
import { App as AntApp } from "antd";
import AppShell from "./layout/AppShell";
import AppRoutes from "./layout/AppRoutes";
import { authProvider } from "./providers/authProvider";
import { accessControlProvider } from "./providers/accessControlProvider";
import { dataProvider } from "./providers/dataProvider";
import { appResources } from "./config/resources";
import AppThemeProvider from "./theme/AppThemeProvider";
import { APP_NAME } from "./config/appBranding";
import { PATH_LOGIN } from "./config/paths";

const appRouterProvider = {
  ...routerProvider,
  parse: function useParse() {
    const parse = routerProvider.parse!();
    const login = useMatch(PATH_LOGIN);
    // Refine's useLogin otherwise decodes ?to again and follows it ahead of our auth provider.
    return useCallback(() => login ? { pathname: login.pathname } : parse(), [login, parse]);
  },
};

export default function App() {
  return (
    <BrowserRouter>
      <AppThemeProvider>
        <AntApp>
          <Refine
            routerProvider={appRouterProvider}
            dataProvider={dataProvider}
            authProvider={authProvider}
            accessControlProvider={accessControlProvider}
            options={{ syncWithLocation: true, title: { text: APP_NAME } }}
            resources={appResources}
          >
            <AppShell>
              <AppRoutes />
            </AppShell>
          </Refine>
        </AntApp>
      </AppThemeProvider>
    </BrowserRouter>
  );
}
