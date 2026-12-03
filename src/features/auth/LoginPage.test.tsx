import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import App from "../../App";
import { APP_LOCALE_STORAGE_KEY } from "../../shared/appLocale";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.replaceState({}, "", "/");
});

it("offers cancellation for a slow sign-in and keeps the entered credentials for retry", async () => {
  vi.useFakeTimers();
  window.history.replaceState({}, "", "/login");
  localStorage.setItem(APP_LOCALE_STORAGE_KEY, "ru");
  let loginSignal: AbortSignal | undefined;
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (url !== "/api/auth/login") return new Response(null, { status: 401 });
    loginSignal = init?.signal ?? undefined;
    return new Promise<Response>((_, reject) => {
      loginSignal?.addEventListener("abort", () => reject(loginSignal?.reason), { once: true });
    });
  });
  vi.stubGlobal("fetch", fetch);
  render(<App />);
  const username = screen.getByLabelText("Логин или почта");
  const password = screen.getByLabelText("Пароль");
  fireEvent.change(username, { target: { value: "mobile-test" } });
  fireEvent.change(password, { target: { value: "test-password" } });
  await act(async () => {
    fireEvent.submit(password.closest("form")!);
    await vi.advanceTimersByTimeAsync(10);
  });

  expect(loginSignal?.aborted).toBe(false);
  expect(screen.queryByRole("button", { name: "Отменить" })).not.toBeInTheDocument();
  await act(() => vi.advanceTimersByTimeAsync(5000));
  expect(screen.getByText("Ждём ответ сервера…")).toBeVisible();
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Отменить" }));
    await vi.advanceTimersByTimeAsync(20);
  });

  expect(loginSignal?.aborted).toBe(true);
  expect(fetch.mock.calls.filter(([url]) => url === "/api/auth/login")).toHaveLength(1);
  expect(screen.getByText("Вход отменён.")).toBeVisible();
  expect(screen.getByRole("button", { name: "Войти" })).toBeEnabled();
  expect(password).toHaveValue("test-password");
  expect(screen.queryByRole("button", { name: "Восстановить сессию" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Отменить" })).not.toBeInTheDocument();
}, 15_000);
