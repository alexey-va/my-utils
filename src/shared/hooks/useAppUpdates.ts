import { useEffect, useRef } from "react";

const CHECK_INTERVAL = 5 * 60 * 1000;

function hasOpenEditor() {
  if (document.activeElement?.matches('input, textarea, select, [contenteditable="true"]')) return true;
  // Embedded tools can have drafts of their own that the shell cannot observe.
  return Array.from(document.querySelectorAll('iframe, [role="dialog"], [role="alertdialog"]'))
    .some(element => !element.closest(".workspace-nav-drawer") && element.getClientRects().length > 0);
}

export function useAppUpdates(pathname: string) {
  const pending = useRef(false);

  useEffect(() => {
    const build = document.querySelector<HTMLMetaElement>('meta[name="my-utils-build"]')?.content ?? "";
    if (!build) return;

    const controller = new AbortController();
    let checking = false;
    let edited = false;

    function markEdited() {
      // Blurring a field or submitting a form does not mean that its data was saved.
      edited = true;
    }

    function markControlChange(event: MouseEvent) {
      if (event.target instanceof Element && event.target.closest('form, [role="switch"], [role="checkbox"], [role="radio"]')) {
        markEdited();
      }
    }

    async function check(event?: Event) {
      if (checking || !navigator.onLine || document.visibilityState !== "visible") return;
      checking = true;
      try {
        const response = await fetch("/app-version.json", {
          cache: "no-store", credentials: "omit", redirect: "error", signal: controller.signal,
        });
        if (!response.ok) return;
        const { version } = await response.json();
        if (controller.signal.aborted || typeof version !== "string" || !version) return;
        pending.current = version !== build;
        if (pending.current && !edited && !hasOpenEditor() && navigator.onLine && document.visibilityState === "visible") {
          if (event?.type === "vite:preloadError") {
            // A cached document can still point to the old release after reloading.
            if (sessionStorage.getItem("my-utils-reloaded-build") === build) return;
            sessionStorage.setItem("my-utils-reloaded-build", build);
          }
          window.location.reload();
        }
      } catch {
        // Keep the current screen during an outage. Resume, reconnect or the next interval retries.
      } finally {
        checking = false;
      }
    }

    function onPageShow(event: PageTransitionEvent) {
      if (event.persisted) void check();
    }

    const { signal } = controller;
    document.addEventListener("input", markEdited, { capture: true, signal });
    document.addEventListener("change", markEdited, { capture: true, signal });
    document.addEventListener("submit", markEdited, { capture: true, signal });
    document.addEventListener("click", markControlChange, { capture: true, signal });
    document.addEventListener("visibilitychange", check, { signal });
    window.addEventListener("pageshow", onPageShow, { signal });
    window.addEventListener("online", check, { signal });
    window.addEventListener("vite:preloadError", check, { signal });
    const timer = window.setInterval(check, CHECK_INTERVAL);
    if (pending.current) void check();

    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [pathname]);
}
