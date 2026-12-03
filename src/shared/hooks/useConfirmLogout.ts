import { useCallback } from "react";
import { App } from "antd";
import { useLogout, useTranslate, useWarnAboutChange } from "@refinedev/core";

/** Logout with Refine unsaved-changes guard when enabled. */
export function useConfirmLogout() {
  const { warnWhen, setWarnWhen } = useWarnAboutChange();
  const translate = useTranslate();
  const { message } = App.useApp();
  const { mutate: logout } = useLogout({
    mutationOptions: {
      onSettled: (result) => {
        if (result && !result.success) {
          void message.error("Could not sign out. Please try again.");
        }
      },
    },
  });

  return useCallback(() => {
    if (!warnWhen) {
      logout();
      return;
    }

    const confirm = window.confirm(
      translate(
        "warnWhenUnsavedChanges",
        "Are you sure you want to leave? You have unsaved changes.",
      ),
    );

    if (confirm) {
      setWarnWhen(false);
      logout();
    }
  }, [warnWhen, translate, setWarnWhen, logout]);
}
