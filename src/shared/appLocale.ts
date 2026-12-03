import { useSyncExternalStore } from "react";

export type AppLocale = "en" | "ru";
export const APP_LOCALE_STORAGE_KEY = "my-utils.workout-locale";

const localeChange = "my-utils-locale-change";
let sessionLocale: AppLocale | undefined;

function readLocale(): AppLocale {
  try {
    const stored = window.localStorage.getItem(APP_LOCALE_STORAGE_KEY);
    if (stored === "ru" || stored === "en") return stored;
  } catch {
    // The preference still works for this session when storage is unavailable.
  }
  return sessionLocale ?? (navigator.language.toLowerCase().startsWith("ru") ? "ru" : "en");
}

function subscribe(listener: () => void) {
  window.addEventListener(localeChange, listener);
  window.addEventListener("storage", listener);
  window.addEventListener("languagechange", listener);
  return () => {
    window.removeEventListener(localeChange, listener);
    window.removeEventListener("storage", listener);
    window.removeEventListener("languagechange", listener);
  };
}

export function setAppLocale(locale: AppLocale) {
  try {
    window.localStorage.setItem(APP_LOCALE_STORAGE_KEY, locale);
    sessionLocale = undefined;
  } catch {
    sessionLocale = locale;
  }
  window.dispatchEvent(new Event(localeChange));
}

export function useAppLocale(): AppLocale {
  return useSyncExternalStore(subscribe, readLocale);
}
