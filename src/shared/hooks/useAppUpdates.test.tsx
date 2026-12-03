import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAppUpdates } from "./useAppUpdates";

const deployment = () => Response.json({ version: "14d298b6-9e0a-4b49-8893-161e18d9091d" });

function changeVisibility() {
  fireEvent(document, new Event("visibilitychange"));
}

describe("useAppUpdates", () => {
  const request = vi.fn<typeof fetch>();
  const reload = vi.fn();
  let build: HTMLMetaElement;
  let visibility: DocumentVisibilityState;

  beforeEach(() => {
    build = document.createElement("meta");
    build.name = "my-utils-build";
    build.content = "549eabb4-fd78-4a2d-b2b9-9b96a69b0cca";
    document.head.append(build);

    visibility = "visible";
    request.mockReset();
    reload.mockClear();
    vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    vi.stubGlobal("fetch", request);
    vi.stubGlobal("location", { ...window.location, reload });
  });

  afterEach(() => {
    cleanup();
    build.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  it("keeps the active page for a failed chunk and reopens only a confirmed new release once", async () => {
    request.mockResolvedValueOnce(Response.json({ version: build.content }))
      .mockResolvedValueOnce(deployment())
      .mockResolvedValueOnce(deployment());
    renderHook(() => useAppUpdates("/"));
    const chunkError = () => fireEvent(window, new Event("vite:preloadError"));
    await act(async () => { chunkError(); });
    expect(reload).not.toHaveBeenCalled();
    await act(async () => { chunkError(); });
    await act(async () => { chunkError(); });
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("waits for the foreground if the version response arrives in the background", async () => {
    const { promise, resolve } = Promise.withResolvers<Response>();
    request.mockReturnValueOnce(promise).mockResolvedValueOnce(deployment());
    renderHook(() => useAppUpdates("/"));

    changeVisibility();
    expect(request).toHaveBeenCalledTimes(1);

    visibility = "hidden";
    changeVisibility();
    await act(async () => resolve(deployment()));
    expect(request).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();

    visibility = "visible";
    await act(async () => changeVisibility());
    expect(request).toHaveBeenCalledTimes(2);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("keeps a draft entered while the version request was pending, even after blur", async () => {
    const { promise, resolve } = Promise.withResolvers<Response>();
    request.mockReturnValueOnce(promise);
    renderHook(() => useAppUpdates("/"));
    render(<input aria-label="Draft" />);
    const draft = screen.getByRole("textbox", { name: "Draft" });

    changeVisibility();
    expect(request).toHaveBeenCalledTimes(1);

    draft.focus();
    fireEvent.input(draft, { target: { value: "Unsubmitted draft" } });
    draft.blur();
    expect(draft).not.toHaveFocus();

    await act(async () => resolve(deployment()));
    expect(reload).not.toHaveBeenCalled();
    expect(draft).toHaveValue("Unsubmitted draft");
  });

  it("retries on the next resume if the older server returns HTML for the version URL", async () => {
    request
      .mockResolvedValueOnce(new Response("<!doctype html><title>My Utils</title>", {
        headers: { "content-type": "text/html" },
      }))
      .mockResolvedValueOnce(deployment());
    renderHook(() => useAppUpdates("/"));

    await act(async () => changeVisibility());
    expect(request).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();

    await act(async () => changeVisibility());
    expect(request).toHaveBeenCalledTimes(2);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
