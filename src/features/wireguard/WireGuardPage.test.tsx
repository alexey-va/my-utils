import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../api/errors";
import type { WireGuardPeer, WireGuardPeerCategory, WireGuardPeerCredentials, WireGuardPeerMetrics, WireGuardRelay } from "./types";
import WireGuardPage from "./WireGuardPage";
import { mobileRelayHealth } from "./wireGuardHealth";

const appStyles = readFileSync("src/index.css", "utf8");

const api = vi.hoisted(() => ({
  createPeer: vi.fn(),
  deletePeer: vi.fn(),
  deleteRelay: vi.fn(),
  createCategory: vi.fn(),
  deleteCategory: vi.fn(),
  fetchRelays: vi.fn(),
  fetchPeers: vi.fn(),
  fetchMetrics: vi.fn(),
  fetchCredentials: vi.fn(),
  fetchSnapshot: vi.fn(),
  reorderPeers: vi.fn(),
  reorderCategories: vi.fn(),
  setExitPreference: vi.fn(),
  updatePeer: vi.fn(),
  updateCategory: vi.fn(),
}));

vi.mock("./api", () => ({
  createWireGuardPeer: api.createPeer,
  createWireGuardPeerCategory: api.createCategory,
  createWireGuardRelay: vi.fn(),
  deleteWireGuardPeer: api.deletePeer,
  deleteWireGuardPeerCategory: api.deleteCategory,
  deleteWireGuardRelay: api.deleteRelay,
  fetchWireGuardPeerCredentials: api.fetchCredentials,
  fetchWireGuardPeerMetrics: api.fetchMetrics,
  fetchWireGuardPeers: api.fetchPeers,
  fetchWireGuardRelays: api.fetchRelays,
  fetchWireGuardSnapshot: api.fetchSnapshot,
  reorderWireGuardPeers: api.reorderPeers,
  reorderWireGuardPeerCategories: api.reorderCategories,
  rotateWireGuardAgentToken: vi.fn(),
  setWireGuardExitPreference: api.setExitPreference,
  setWireGuardPeerEnabled: vi.fn(),
  updateWireGuardPeer: api.updatePeer,
  updateWireGuardPeerCategory: api.updateCategory,
}));

const userCategory: WireGuardPeerCategory = {
  id: "category-user",
  name: "Пользовательские",
  sortOrder: 0,
  createdAt: "2026-08-19T17:00:00Z",
  updatedAt: "2026-08-19T17:00:00Z",
};

const serviceCategory: WireGuardPeerCategory = {
  id: "category-service",
  name: "Служебные",
  sortOrder: 1,
  createdAt: "2026-08-19T17:00:00Z",
  updatedAt: "2026-08-19T17:00:00Z",
};

const relay: WireGuardRelay = {
  id: "relay-1",
  name: "utils → veesp",
  publicEndpoint: "utils.alexeyav.ru:51820",
  clientCidr: "10.89.0.0/24",
  clientDns: "1.1.1.1",
  interfaceName: "wg-users",
  serverPublicKey: "server-public-key",
  desiredRevision: 1,
  appliedRevision: 1,
  status: "READY",
  lastSeenAt: new Date().toISOString(),
  routingMode: "RU_DIRECT_AWG_DEFAULT",
  ruPrefixCount: 8_642,
  routingUpdatedAt: "2026-08-19T18:00:00Z",
  routingHealthy: true,
  routingCheckedAt: new Date().toISOString(),
  exitHealth: {
    schemaVersion: 1,
    checkedAt: new Date().toISOString(),
    overallStatus: "HEALTHY",
    activeExit: "primary",
    activeInterface: "awg-exit",
    changed: false,
    counters: {
      primary: { successes: 4, failures: 0 },
      secondary: { successes: 4, failures: 0 },
    },
    exits: {
      primary: { id: "primary", interface: "awg-exit", healthy: true, reason: null, expectedEgressIp: "91.197.0.191", observedEgressIp: "91.197.0.191", handshakeAtEpoch: 1_800_000_000, handshakeAgeSeconds: 5, latencyMs: 25 },
      secondary: { id: "secondary", interface: "awg-exit-b", healthy: true, reason: null, expectedEgressIp: "153.76.223.117", observedEgressIp: "153.76.223.117", handshakeAtEpoch: 1_800_000_000, handshakeAgeSeconds: 5, latencyMs: 35 },
    },
  },
  exitPreference: "AUTO",
  routeQuality: {
    measuredAt: new Date().toISOString(),
    direct: { target: "77.88.8.8", packetLossPercent: 0, averageRttMs: 2.7 },
    veesp: { target: "185.242.106.81", packetLossPercent: 0, averageRttMs: 26.6 },
  },
  createdAt: "2026-08-19T17:00:00Z",
  updatedAt: "2026-08-19T17:37:16Z",
};

const peer: WireGuardPeer = {
  id: "peer-1",
  name: "grophone",
  category: "Пользовательские",
  sortOrder: 0,
  publicKey: "peer-public-key",
  assignedIp: "10.89.0.2",
  enabled: true,
  latestHandshakeAt: new Date().toISOString(),
  totalReceiveBytes: 122_000_000,
  totalTransmitBytes: 161_000_000,
  currentDownloadBytesPerSecond: 1024,
  currentUploadBytesPerSecond: 512,
  metricsUpdatedAt: "2026-08-19T17:59:00Z",
  traffic: {
    range: "HOUR",
    from: "2026-08-19T17:00:00Z",
    to: "2026-08-19T18:00:00Z",
    downloadBytes: 4096,
    uploadBytes: 2048,
    ruDownloadBytes: 1024,
    ruUploadBytes: 512,
    nonRuDownloadBytes: 3072,
    nonRuUploadBytes: 1536,
  },
  createdAt: "2026-08-19T17:00:00Z",
  updatedAt: "2026-08-19T17:37:16Z",
};

const awgRelay: WireGuardRelay = {
  ...relay, id: "relay-awg", protocol: "AMNEZIAWG", interfaceName: "awg-users", clientCidr: "10.90.0.0/24",
};
const awgPeer = { ...peer, id: "peer-awg", name: "Планшет", assignedIp: "10.90.0.2" };

const peerMetrics = {
  peerId: peer.id,
  range: "HOUR" as const,
  from: "2026-08-19T17:00:00Z",
  to: "2026-08-19T18:00:00Z",
  summary: {
    downloadBytes: 4096,
    uploadBytes: 2048,
    ruDownloadBytes: 1024,
    ruUploadBytes: 512,
    nonRuDownloadBytes: 3072,
    nonRuUploadBytes: 1536,
  },
  points: [{
    bucketStart: "2026-08-19T17:59:00Z",
    downloadBytes: 4096,
    uploadBytes: 2048,
    ruDownloadBytes: 1024,
    ruUploadBytes: 512,
    nonRuDownloadBytes: 3072,
    nonRuUploadBytes: 1536,
  }],
};

const exitHealthHistory = {
  range: "HOUR" as const,
  from: "2026-08-19T17:00:00Z",
  to: "2026-08-19T18:00:00Z",
  points: [
    {
      bucketStart: "2026-08-19T17:58:00Z",
      primaryAvailabilityPercent: 100,
      secondaryAvailabilityPercent: 100,
      primaryAverageLatencyMs: 25,
      secondaryAverageLatencyMs: 35,
      primaryFailureReason: null,
      secondaryFailureReason: null,
      activeExit: "primary" as const,
      overallStatus: "HEALTHY" as const,
      samples: 1,
    },
    {
      bucketStart: "2026-08-19T17:59:00Z",
      primaryAvailabilityPercent: 0,
      secondaryAvailabilityPercent: 100,
      primaryAverageLatencyMs: null,
      secondaryAverageLatencyMs: 36,
      primaryFailureReason: "egress_probe_failed",
      secondaryFailureReason: null,
      activeExit: "secondary" as const,
      overallStatus: "DEGRADED" as const,
      samples: 1,
    },
  ],
};

const snapshot = (
  nextRelay: WireGuardRelay = relay,
  nextPeers: WireGuardPeer[] = [peer],
  nextMetrics: Record<string, WireGuardPeerMetrics> = { [peer.id]: peerMetrics },
  nextCategories: WireGuardPeerCategory[] = [userCategory, serviceCategory],
) => ({
  relay: nextRelay,
  categories: nextCategories,
  peers: nextPeers,
  peerMetrics: nextMetrics,
  exitHealthHistory,
});

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((nextResolve, nextReject) => {
    resolve = nextResolve;
    reject = nextReject;
  });
  return { promise, resolve, reject };
}

beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

beforeEach(() => {
  vi.resetAllMocks();
  api.fetchRelays.mockResolvedValue([relay]);
  api.fetchPeers.mockResolvedValue([peer]);
  api.fetchMetrics.mockResolvedValue(peerMetrics);
  api.fetchSnapshot.mockResolvedValue(snapshot());
  api.deletePeer.mockResolvedValue(undefined);
  api.createCategory.mockResolvedValue({ ...userCategory, id: "category-new", name: "Рабочие", sortOrder: 2 });
  api.deleteCategory.mockResolvedValue(undefined);
  api.reorderPeers.mockResolvedValue(undefined);
  api.reorderCategories.mockResolvedValue(undefined);
  api.setExitPreference.mockResolvedValue(relay);
  api.updatePeer.mockResolvedValue(peer);
  api.updateCategory.mockResolvedValue(userCategory);
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
});

describe("WireGuardPage", () => {
  it("keeps the shared page inset when rendered directly inside the app content", async () => {
    render(<WireGuardPage />);

    await screen.findByRole("heading", { name: "VPN" });
    expect(appStyles).toMatch(/\.ant-layout-content > div:not\(\.app-page\)/);
    expect(appStyles).not.toMatch(/\.ant-layout-content > div\s*\{[^}]*padding:\s*0\s*!important/);
  });

  it("renders a flat operational surface with the route status and no nested cards or table", async () => {
    const { container } = render(<WireGuardPage />);

    expect(await screen.findByRole("heading", { name: "VPN" })).toBeInTheDocument();
    expect(await screen.findByText("VPN работает")).toBeInTheDocument();
    expect(screen.getByText("Маршрутизация работает")).toBeInTheDocument();
    expect(screen.queryByLabelText("Протокол VPN")).not.toBeInTheDocument();
    expect(screen.getByText("Создать новый WireGuard-профиль")).toBeInTheDocument();
    expect(screen.queryByText("RU → напрямую")).not.toBeInTheDocument();
    expect(screen.queryByText("Остальное → Veesp")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Internal: потери 0%, задержка 2.7 мс")).toBeInTheDocument();
    expect(screen.getByLabelText("External: потери 0%, задержка 26.6 мс")).toBeInTheDocument();
    expect(screen.queryByText("External-трафик автоматически уходит через исправный exit")).not.toBeInTheDocument();
    expect(screen.queryByText("Фактический выход в интернет через каждый AWG-интерфейс")).not.toBeInTheDocument();
    const addDevice = screen.getByRole("button", { name: "Добавить устройство" });
    expect(addDevice.closest(".wireguard-peer-add")).toBeInTheDocument();
    fireEvent.click(addDevice);
    expect(await screen.findByPlaceholderText("Например, телефон")).toHaveAttribute("aria-label", "Название устройства");
    expect(screen.queryByLabelText("Автообновление каждые 5 секунд")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Обновить данные" })).not.toBeInTheDocument();
    expect(screen.queryByText("Обновить")).not.toBeInTheDocument();
    expect(container.querySelector(".app-panel")).not.toBeInTheDocument();
    expect(container.querySelector(".ant-table")).not.toBeInTheDocument();
  }, 15_000);

  it("defaults to legacy WireGuard and issues a native profile on the selected AmneziaWG relay", async () => {
    api.fetchRelays.mockResolvedValue([awgRelay, relay]);
    api.fetchSnapshot.mockImplementation(async (id: string) => (
      id === awgRelay.id ? snapshot(awgRelay, [], {}) : snapshot()
    ));
    api.createPeer.mockResolvedValue({ peer: awgPeer, clientConfig: "[Interface]\nJc = 4", fileName: "tablet.conf" });
    render(<WireGuardPage />);

    await screen.findByText(peer.name);
    const selector = screen.getByLabelText("Протокол VPN");
    expect(within(selector).getByRole("radio", { name: "WireGuard" })).toBeChecked();
    fireEvent.click(within(selector).getByRole("radio", { name: "AmneziaWG" }));

    await screen.findByText("Создать новый AmneziaWG-профиль");
    expect(screen.queryByText(peer.name)).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Главный сервер")).not.toBeInTheDocument();
    expect(screen.getByText("Общий выход с WireGuard")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Добавить устройство" }));
    fireEvent.change(await screen.findByLabelText("Название устройства"), { target: { value: awgPeer.name } });
    fireEvent.click(screen.getByRole("button", { name: "Создать и показать конфиг" }));

    const profile = await screen.findByRole("dialog", { name: "Конфигурация AmneziaWG" });
    expect(api.createPeer).toHaveBeenCalledWith(awgRelay.id, { name: awgPeer.name, category: userCategory.name });
    expect(within(profile).getByText("Сканируй в приложении AmneziaWG")).toBeInTheDocument();
    expect(within(profile).getByText("tablet.conf")).toBeInTheDocument();
    expect(within(profile).getByText(/Jc = 4/)).toBeInTheDocument();
  }, 15_000);

  it("discards pending credentials and snapshot results when switching relays", async () => {
    const oldSnapshot = deferred<ReturnType<typeof snapshot>>();
    const oldCredentials = deferred<WireGuardPeerCredentials>();
    api.fetchRelays.mockResolvedValue([relay, awgRelay]);
    api.fetchSnapshot.mockImplementation(async (id: string, range: string) => {
      if (id === awgRelay.id) return snapshot(awgRelay, [awgPeer], {});
      return range === "WEEK" ? oldSnapshot.promise : snapshot();
    });
    api.fetchCredentials.mockReturnValue(oldCredentials.promise);
    render(<WireGuardPage />);

    fireEvent.click(await screen.findByRole("button", { name: `Действия ${peer.name}` }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Показать конфиг" }));
    expect(api.fetchCredentials).toHaveBeenCalledWith(relay.id, peer.id);
    fireEvent.click(screen.getByRole("radio", { name: "7д" }));
    await waitFor(() => expect(api.fetchSnapshot).toHaveBeenCalledWith(relay.id, "WEEK"));
    fireEvent.click(screen.getByRole("radio", { name: "AmneziaWG" }));
    await screen.findByText(awgPeer.name);

    await act(async () => {
      oldCredentials.resolve({ peer, clientConfig: "old config", fileName: "old.conf" });
      oldSnapshot.resolve(snapshot());
    });
    expect(screen.getByText(awgPeer.name)).toBeInTheDocument();
    expect(screen.queryByText(peer.name)).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "24ч" })).toBeChecked();

    api.fetchCredentials.mockResolvedValue({ peer: awgPeer, clientConfig: "selected config", fileName: "selected.conf" });
    fireEvent.click(screen.getByRole("button", { name: `Действия ${awgPeer.name}` }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Показать конфиг" }));
    expect(await screen.findByRole("dialog", { name: "Конфигурация AmneziaWG" })).toHaveTextContent("selected.conf");
    expect(api.fetchCredentials).toHaveBeenLastCalledWith(awgRelay.id, awgPeer.id);
  }, 15_000);

  it("keeps the surviving relay available after deleting the selected one", async () => {
    api.fetchRelays.mockResolvedValue([relay, awgRelay]);
    api.fetchSnapshot.mockImplementation(async (id: string) => id === relay.id ? snapshot(relay, [], {}) : snapshot(awgRelay, [], {}));
    api.deleteRelay.mockResolvedValue(undefined);
    render(<WireGuardPage />);

    await screen.findByText("Создать новый WireGuard-профиль");
    fireEvent.click(screen.getByRole("radio", { name: "AmneziaWG" }));
    await screen.findByText("Создать новый AmneziaWG-профиль");
    fireEvent.click(screen.getByText("Инфраструктура"));
    fireEvent.click(screen.getByRole("button", { name: "Удалить relay" }));
    const confirm = await screen.findByRole("dialog");
    fireEvent.click(within(confirm).getByRole("button", { name: "Удалить" }));

    await screen.findByText("Создать новый WireGuard-профиль");
    expect(api.deleteRelay).toHaveBeenCalledWith(awgRelay.id);
    expect(screen.queryByLabelText("Протокол VPN")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Главный сервер")).toBeInTheDocument();
  }, 15_000);

  it("shows reserve operation and broken routing instead of a false green status", async () => {
    const secondary = relay.exitHealth?.exits.secondary;
    const brokenRelay: WireGuardRelay = {
      ...relay,
      status: "DEGRADED",
      routingHealthy: false,
      exitHealth: {
        ...relay.exitHealth!,
        overallStatus: "DEGRADED",
        activeExit: "secondary",
        activeInterface: "awg-exit-b",
        exits: {
          ...relay.exitHealth!.exits,
          primary: { ...relay.exitHealth!.exits.primary, healthy: false, reason: "interface_missing", observedEgressIp: null, handshakeAtEpoch: 0, handshakeAgeSeconds: null, latencyMs: null },
          secondary: secondary!,
        },
      },
    };
    api.fetchRelays.mockResolvedValue([brokenRelay]);
    api.fetchSnapshot.mockResolvedValue(snapshot(brokenRelay));

    render(<WireGuardPage />);

    expect(await screen.findByText("VPN работает через резерв")).toBeInTheDocument();
    expect(screen.getByText("Маршрутизация не работает")).toBeInTheDocument();
    expect(screen.queryByText("VPN работает")).not.toBeInTheDocument();
  });

  it("lets an administrator choose the preferred exit server", async () => {
    const updatedRelay = { ...relay, exitPreference: "SECONDARY" as const, desiredRevision: 2 };
    api.setExitPreference.mockResolvedValue(updatedRelay);
    api.fetchSnapshot
      .mockResolvedValueOnce(snapshot())
      .mockResolvedValue(snapshot(updatedRelay));
    render(<WireGuardPage />);

    const selector = await screen.findByLabelText("Главный сервер");
    fireEvent.click(within(selector).getByRole("radio", { name: "Резерв" }));

    await waitFor(() => expect(api.setExitPreference).toHaveBeenCalledWith("relay-1", "SECONDARY"));
    expect(await within(selector).findByText("Резерв")).toBeInTheDocument();
  });

  it("does not let an older polling snapshot roll back a saved exit preference", async () => {
    const polls: Array<() => void> = [];
    const stalePoll = deferred<ReturnType<typeof snapshot>>();
    const updatedRelay = { ...relay, exitPreference: "SECONDARY" as const, desiredRevision: 2 };
    vi.spyOn(globalThis, "setInterval").mockImplementation(((handler: TimerHandler, timeout?: number) => {
      if (timeout === 3_000 && typeof handler === "function") polls.push(handler as () => void);
      return 1;
    }) as typeof setInterval);
    api.setExitPreference.mockResolvedValue(updatedRelay);
    api.fetchSnapshot
      .mockResolvedValueOnce(snapshot())
      .mockImplementationOnce(() => stalePoll.promise)
      .mockResolvedValue(snapshot(updatedRelay));
    render(<WireGuardPage />);

    const selector = await screen.findByLabelText("Главный сервер");
    await waitFor(() => expect(polls).toHaveLength(1));
    await act(async () => { polls[0](); });
    await waitFor(() => expect(api.fetchSnapshot).toHaveBeenCalledTimes(2));

    fireEvent.click(within(selector).getByRole("radio", { name: "Резерв" }));
    await waitFor(() => expect(api.setExitPreference).toHaveBeenCalledWith(relay.id, "SECONDARY"));
    await waitFor(() => expect(api.fetchSnapshot).toHaveBeenCalledTimes(3));
    const reserveOption = within(selector).getByRole("radio", { name: "Резерв" }).closest("label");
    const automaticOption = within(selector).getByRole("radio", { name: "Авто" }).closest("label");
    await waitFor(() => expect(reserveOption).toHaveClass("ant-segmented-item-selected"));

    await act(async () => { stalePoll.resolve(snapshot()); });
    expect(reserveOption).toHaveClass("ant-segmented-item-selected");
    expect(automaticOption).not.toHaveClass("ant-segmented-item-selected");
  }, 15_000);

  it("shows backend rates beside arrows and period traffic underneath without a calculating state", async () => {
    render(<WireGuardPage />);

    const download = await screen.findByLabelText("Текущая скорость скачивания 1.00 KiB/s");
    const upload = screen.getByLabelText("Текущая скорость отдачи 512 B/s");
    expect(download).toHaveClass("wireguard-traffic--download");
    expect(download).toHaveTextContent("↓ 1.00 KiB/s");
    expect(upload).toHaveClass("wireguard-traffic--upload");
    expect(upload).toHaveTextContent("↑ 512 B/s");
    expect(screen.getByLabelText("Скачано за 24ч 4.00 KiB")).toBeInTheDocument();
    expect(screen.getByLabelText("Отдано за 24ч 2.00 KiB")).toBeInTheDocument();
    expect(screen.queryByText(/считается/i)).not.toBeInTheDocument();
  });

  it("refreshes relay and peer data every 3 seconds while the tab is visible", async () => {
    const polls: Array<() => void> = [];
    vi.spyOn(globalThis, "setInterval").mockImplementation(((handler: TimerHandler, timeout?: number) => {
      if (timeout === 3_000 && typeof handler === "function") polls.push(handler as () => void);
      return 1;
    }) as typeof setInterval);
    render(<WireGuardPage />);

    expect(await screen.findByLabelText("Скачано за 24ч 4.00 KiB")).toBeInTheDocument();
    expect(polls.length).toBeGreaterThan(0);
    const updatedPeer = { ...peer, traffic: { ...peer.traffic, downloadBytes: 8192 } };
    api.fetchSnapshot.mockResolvedValue(snapshot(relay, [updatedPeer], { [peer.id]: peerMetrics }));
    await act(async () => { polls.forEach((poll) => poll()); });

    expect(await screen.findByLabelText("Скачано за 24ч 8.00 KiB")).toBeInTheDocument();
    expect(api.fetchSnapshot.mock.calls.length).toBeGreaterThan(1);
    expect(api.fetchRelays).toHaveBeenCalledTimes(1);
  });

  it("polls one batched snapshot instead of fan-out requests for peers and previews", async () => {
    const polls: Array<() => void> = [];
    vi.spyOn(globalThis, "setInterval").mockImplementation(((handler: TimerHandler, timeout?: number) => {
      if (timeout === 3_000 && typeof handler === "function") polls.push(handler as () => void);
      return 1;
    }) as typeof setInterval);

    render(<WireGuardPage />);

    await screen.findByLabelText("Превью трафика grophone");
    expect(api.fetchSnapshot).toHaveBeenCalledWith(relay.id, "DAY");
    expect(polls).toHaveLength(1);
    const metricsCallsBeforePoll = api.fetchMetrics.mock.calls.length;
    await act(async () => { polls[0](); });
    await waitFor(() => expect(api.fetchSnapshot).toHaveBeenCalledTimes(2));
    expect(api.fetchMetrics).toHaveBeenCalledTimes(metricsCallsBeforePoll);
  });

  it("shows both exits and the active path without the redundant routing guide", async () => {
    render(<WireGuardPage />);

    expect(await screen.findByRole("region", { name: "Выходы в интернет" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Основной exit" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Резервный exit" })).toBeInTheDocument();
    expect(screen.getByText("Активен")).toBeInTheDocument();
    expect(screen.getByText("91.197.0.191")).toBeInTheDocument();
    expect(screen.getByText("153.76.223.117")).toBeInTheDocument();
    expect(screen.queryByText("Как устроен VPN и маршрутизация")).not.toBeInTheDocument();
  });

  it("renders the server key as plain copyable text instead of a boxed code field", async () => {
    render(<WireGuardPage />);

    const serverKey = await screen.findByText("server-public-key");
    expect(serverKey).toHaveClass("wireguard-server-key");
    expect(serverKey.querySelector("code")).toBeNull();
  });

  it("shows persisted real exit checks with outages and active-exit changes", async () => {
    render(<WireGuardPage />);

    const history = await screen.findByRole("region", { name: "История healthcheck туннелей" });
    expect(within(history).getByLabelText("Основной exit: доступность 50%")).toBeInTheDocument();
    expect(within(history).getByLabelText("Резервный exit: доступность 100%")).toBeInTheDocument();
    expect(within(history).getByLabelText("Сбой основного exit: egress_probe_failed")).toBeInTheDocument();
    expect(within(history).getByText("Переключение на резервный exit")).toBeInTheDocument();
  });

  it("puts devices and the add action first on mobile and shows diagnostics on demand", async () => {
    const media = window.matchMedia;
    vi.spyOn(window, "matchMedia").mockImplementation((query) => ({
      ...media(query), matches: query === "(max-width: 575px)",
    }));
    vi.spyOn(Date, "now").mockReturnValue(Date.parse(relay.lastSeenAt!));
    let poll: (() => void) | undefined;
    vi.spyOn(globalThis, "setInterval").mockImplementation(((handler: TimerHandler, timeout?: number) => {
      if (timeout === 3_000 && typeof handler === "function") poll = handler as () => void;
      return 1;
    }) as typeof setInterval);
    render(<WireGuardPage />);

    const diagnostics = await screen.findByRole("button", { name: "VPN работает · основной выход" });
    expect(diagnostics).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("region", { name: "История healthcheck туннелей" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Суммарный трафик VPN" })).toBeNull();
    expect(screen.queryByLabelText("Главный сервер")).toBeNull();
    const addDevice = screen.getByRole("button", { name: "Добавить устройство" });
    const peerDetails = (await screen.findByText(peer.name)).closest("details")!;
    expect(addDevice.compareDocumentPosition(peerDetails) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole("button", { name: "Добавить категорию" })).toBeVisible();
    const peerSummary = peerDetails.querySelector("summary")!;
    expect(peerSummary).toHaveTextContent("Онлайн");
    const address = within(peerDetails).getByText(peer.assignedIp);
    expect(address).not.toBeVisible();
    fireEvent.click(peerSummary);
    expect(address).toBeVisible();
    expect(within(peerDetails).getByRole("button", { name: `Действия ${peer.name}` })).toBeVisible();
    expect(within(peerDetails).getByRole("button", { name: `Открыть график ${peer.name}` })).toBeVisible();
    expect(within(peerDetails).getByRole("button", { name: `Изменить порядок ${peer.name}` })).toBeVisible();
    fireEvent.click(peerSummary);
    expect(address).not.toBeVisible();

    const requests = api.fetchSnapshot.mock.calls.length;
    fireEvent.click(diagnostics);
    expect(diagnostics).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("region", { name: "Суммарный трафик VPN" })).toBeVisible();
    expect(screen.getByText("Переключение на резервный exit")).toBeVisible();
    expect(api.fetchSnapshot).toHaveBeenCalledTimes(requests);
    const exitDetails = screen.getByText("Основной exit", { exact: true }).closest("details")!;
    const exitSummary = exitDetails.querySelector("summary")!;
    expect(exitSummary).toHaveTextContent("Активен");
    const handshake = within(exitDetails).getByText("Handshake");
    expect(handshake).not.toBeVisible();
    fireEvent.click(exitSummary);
    expect(handshake).toBeVisible();
    fireEvent.click(diagnostics);

    api.fetchSnapshot.mockResolvedValue(snapshot({
      ...relay, status: "DEGRADED", routingHealthy: false,
      exitHealth: { ...relay.exitHealth!, activeExit: "secondary" },
    }));
    await act(async () => { poll!(); });
    expect(diagnostics).toHaveAttribute("aria-expanded", "false");
    expect(diagnostics.querySelector("strong")).toHaveTextContent("Маршрутизация не работает");
    expect(diagnostics).toHaveTextContent("VPN через резервный выход");
    api.fetchSnapshot.mockResolvedValue(snapshot());
    await act(async () => { poll!(); });
    expect(diagnostics).toHaveTextContent("VPN работает · основной выход");
    expect(diagnostics).toHaveAttribute("aria-expanded", "false");
  });

  it("preserves a collapsed category when fresh VPN data arrives", async () => {
    api.fetchSnapshot
      .mockResolvedValueOnce(snapshot())
      .mockResolvedValue(snapshot(relay, [{ ...peer, name: "Обновлённое имя" }]));
    render(<WireGuardPage />);

    const category = (await screen.findByText(userCategory.name, { selector: "button span" })).closest("button")!;
    fireEvent.click(category);
    fireEvent.click(screen.getByRole("radio", { name: "7д" }));
    await screen.findByText("Обновлённое имя");
    expect(category).toHaveAttribute("aria-expanded", "false");
  });

  it("updates the relative heartbeat age every second without another API request", async () => {
    const lastSeenAt = "2026-08-19T18:00:00Z";
    const lastSeenMs = new Date(lastSeenAt).getTime();
    let clockTick: (() => void) | undefined;
    api.fetchRelays.mockResolvedValue([{ ...relay, lastSeenAt }]);
    api.fetchSnapshot.mockResolvedValue(snapshot({ ...relay, lastSeenAt }));
    vi.spyOn(Date, "now").mockReturnValue(lastSeenMs + 11_000);
    vi.spyOn(globalThis, "setInterval").mockImplementation(((handler: TimerHandler, timeout?: number) => {
      if (timeout === 1_000 && typeof handler === "function") clockTick = handler as () => void;
      return 1;
    }) as typeof setInterval);
    render(<WireGuardPage />);

    expect(await screen.findByText("Обновлено 11 сек. назад")).toBeInTheDocument();
    expect(clockTick).toBeTypeOf("function");
    const requestsBeforeTick = api.fetchRelays.mock.calls.length;
    vi.mocked(Date.now).mockReturnValue(lastSeenMs + 12_000);
    await act(async () => { clockTick?.(); });

    expect(screen.getByText("Обновлено 12 сек. назад")).toBeInTheDocument();
    expect(api.fetchRelays).toHaveBeenCalledTimes(requestsBeforeTick);
  });

  it("shows global speed and traffic sums and reloads every peer for the selected period", async () => {
    const secondPeer: WireGuardPeer = {
      ...peer,
      id: "peer-2",
      name: "tablet",
      assignedIp: "10.89.0.3",
    };
    api.fetchSnapshot.mockResolvedValue(snapshot(relay, [peer, secondPeer], {
      [peer.id]: peerMetrics,
      [secondPeer.id]: { ...peerMetrics, peerId: secondPeer.id },
    }));
    render(<WireGuardPage />);

    expect(await screen.findByLabelText("Суммарная скорость скачивания 2.00 KiB/s")).toBeInTheDocument();
    expect(screen.getByLabelText("Суммарная скорость отдачи 1.00 KiB/s")).toBeInTheDocument();
    expect(screen.getByLabelText("Скачано всеми устройствами за 24ч 8.00 KiB")).toBeInTheDocument();
    expect(screen.getByLabelText("Отдано всеми устройствами за 24ч 4.00 KiB")).toBeInTheDocument();
    expect(api.fetchSnapshot).toHaveBeenCalledWith(relay.id, "DAY");

    fireEvent.click(screen.getByRole("radio", { name: "7д" }));
    await waitFor(() => expect(api.fetchSnapshot).toHaveBeenLastCalledWith(relay.id, "WEEK"));
  });

  it("uses only the compact relative last-seen text for an offline peer", async () => {
    const handshake = new Date("2026-08-19T18:00:00Z");
    vi.spyOn(Date, "now").mockReturnValue(handshake.getTime() + 30 * 60 * 60_000);
    const offlinePeer = { ...peer, latestHandshakeAt: handshake.toISOString() };
    api.fetchSnapshot.mockResolvedValue(snapshot(relay, [offlinePeer]));

    render(<WireGuardPage />);

    expect(await screen.findByText("1 дн. назад")).toBeInTheDocument();
    expect(screen.queryByText(/19\.08\.2026/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Был в сети/)).not.toBeInTheDocument();
  });

  it("keeps the actions menu aligned without the decorative key icon", async () => {
    render(<WireGuardPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Действия grophone" }));
    const menu = await screen.findByRole("menu");

    expect(within(menu).getByRole("menuitem", { name: "Показать конфиг" })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "Изменить" })).toBeInTheDocument();
    expect(menu.querySelector(".anticon-key")).toBeNull();
  }, 10_000);

  it("keeps the peer actions menu open while live data refreshes", async () => {
    const polls: Array<() => void> = [];
    vi.spyOn(globalThis, "setInterval").mockImplementation(((handler: TimerHandler, timeout?: number) => {
      if (timeout === 3_000 && typeof handler === "function") polls.push(handler as () => void);
      return 1;
    }) as typeof setInterval);
    render(<WireGuardPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Действия grophone" }));
    expect(await screen.findByRole("menu")).toBeInTheDocument();
    await act(async () => { polls[0](); });
    await waitFor(() => expect(api.fetchSnapshot).toHaveBeenCalledTimes(2));

    expect(screen.getByRole("menu")).toBeInTheDocument();
  }, 10_000);

  it("creates and keeps an empty custom category as its own record", async () => {
    const workCategory = { ...userCategory, id: "category-work", name: "Рабочие", sortOrder: 2 };
    api.createCategory.mockResolvedValue(workCategory);
    api.fetchSnapshot
      .mockResolvedValueOnce(snapshot())
      .mockResolvedValue(snapshot(relay, [peer], { [peer.id]: peerMetrics }, [
        userCategory,
        serviceCategory,
        workCategory,
      ]));
    render(<WireGuardPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Категория" }));
    const dialog = await screen.findByRole("dialog", { name: "Новая категория" });
    fireEvent.change(within(dialog).getByLabelText("Название категории"), { target: { value: "Рабочие" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Создать" }));

    await waitFor(() => expect(api.createCategory).toHaveBeenCalledWith(relay.id, "Рабочие"));
    expect(await screen.findByRole("button", { name: "Действия категории Рабочие" })).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Рабочие" })).toHaveTextContent("Перетащи сюда нужные устройства");
  }, 15_000);

  it("renames a peer and moves it to another category", async () => {
    const updated = { ...peer, name: "Main phone", category: "Служебные" };
    let renamed = false;
    api.updatePeer.mockImplementation(async () => {
      renamed = true;
      return updated;
    });
    // Background polling must not apply the rename before the mutation occurs.
    api.fetchSnapshot.mockImplementation(async () => renamed
      ? snapshot(relay, [updated], { [updated.id]: peerMetrics })
      : snapshot());
    render(<WireGuardPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Действия grophone" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Изменить" }, { timeout: 10_000 }));
    const dialog = await screen.findByRole("dialog", { name: "Изменить устройство" });
    const dialogQueries = within(dialog);
    fireEvent.change(dialogQueries.getByLabelText("Название"), { target: { value: "Main phone" } });
    fireEvent.mouseDown(dialogQueries.getByRole("combobox", { name: "Категория" }));
    const serviceOption = await waitFor(() => {
      const option = document.querySelector<HTMLElement>('.ant-select-item-option[title="Служебные"]');
      expect(option).not.toBeNull();
      return option!;
    });
    fireEvent.click(serviceOption);
    fireEvent.click(dialogQueries.getByRole("button", { name: "Сохранить" }));

    await waitFor(() => expect(api.updatePeer).toHaveBeenCalledWith(relay.id, peer.id, {
      name: "Main phone",
      category: "Служебные",
    }));
    expect(await screen.findByText("Main phone")).toBeInTheDocument();
  }, 15_000);

  it("exposes pointer and keyboard sortable handles for peers and categories", async () => {
    const tablet = { ...peer, id: "peer-2", name: "tablet", assignedIp: "10.89.0.3", sortOrder: 1 };
    api.fetchSnapshot.mockResolvedValue(snapshot(relay, [peer, tablet], {
      [peer.id]: peerMetrics,
      [tablet.id]: { ...peerMetrics, peerId: tablet.id },
    }));
    render(<WireGuardPage />);

    const tabletHandle = await screen.findByRole("button", { name: "Изменить порядок tablet" });
    expect(tabletHandle).toHaveAttribute("title", expect.stringContaining("пробел"));
    expect(tabletHandle).toHaveAttribute("tabindex", "0");
    expect(screen.getByRole("button", { name: "Изменить порядок категории Пользовательские" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Изменить порядок категории Служебные" })).toBeEnabled();
  }, 15_000);

  it("removes a deleted peer immediately without waiting for the snapshot read-back", async () => {
    render(<WireGuardPage />);
    await screen.findByRole("button", { name: "Действия grophone" });
    api.fetchSnapshot.mockImplementation(() => new Promise(() => undefined));

    fireEvent.click(screen.getByRole("button", { name: "Действия grophone" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Удалить" }));
    const confirm = await screen.findByRole("dialog", { name: "Удалить grophone?" });
    fireEvent.click(within(confirm).getByRole("button", { name: "Удалить" }));

    await waitFor(() => expect(api.deletePeer).toHaveBeenCalledWith(relay.id, peer.id));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Действия grophone" })).not.toBeInTheDocument());
  }, 15_000);

  it("uses one preview scale for every peer so low traffic stays visually low", async () => {
    const slowPeer: WireGuardPeer = {
      ...peer,
      id: "peer-2",
      name: "slowphone",
      assignedIp: "10.89.0.3",
    };
    const fastMetrics: WireGuardPeerMetrics = {
      ...peerMetrics,
      peerId: peer.id,
      range: "HOUR",
      from: "2026-08-19T17:00:00Z",
      to: "2026-08-19T18:00:00Z",
      points: [{
        bucketStart: "2026-08-19T17:59:00Z",
        downloadBytes: 60_000,
        uploadBytes: 0,
        ruDownloadBytes: 0,
        ruUploadBytes: 0,
        nonRuDownloadBytes: 60_000,
        nonRuUploadBytes: 0,
      }],
    };
    const slowMetrics = {
      ...fastMetrics,
      peerId: slowPeer.id,
      points: [{ ...fastMetrics.points[0], downloadBytes: 60, nonRuDownloadBytes: 60 }],
    };
    api.fetchSnapshot.mockResolvedValue(snapshot(relay, [peer, slowPeer], {
      [peer.id]: fastMetrics,
      [slowPeer.id]: slowMetrics,
    }));

    render(<WireGuardPage />);

    const fastPreview = await screen.findByLabelText("Превью трафика grophone");
    const slowPreview = await screen.findByLabelText("Превью трафика slowphone");
    await waitFor(() => {
      const fastHeight = Number(fastPreview.querySelector(".wireguard-peer__preview-download")?.getAttribute("height"));
      const slowHeight = Number(slowPreview.querySelector(".wireguard-peer__preview-download")?.getAttribute("height"));
      expect(fastHeight).toBe(34);
      expect(slowHeight).toBeLessThan(1);
    });
  });

  it("places a fresh sparse bucket near the end of the selected preview timeline", async () => {
    api.fetchSnapshot.mockImplementation(async (_relayId: string, range: string) => {
      const rangeMetrics = {
      peerId: peer.id,
      range: range as "HOUR" | "WEEK",
      from: range === "WEEK" ? "2026-08-13T12:00:00Z" : "2026-08-20T11:00:00Z",
      to: "2026-08-20T12:00:00Z",
      summary: {
        downloadBytes: 4096,
        uploadBytes: 0,
        ruDownloadBytes: 4096,
        ruUploadBytes: 0,
        nonRuDownloadBytes: 0,
        nonRuUploadBytes: 0,
      },
      points: [{
        bucketStart: "2026-08-20T11:30:00Z",
        downloadBytes: 4096,
        uploadBytes: 0,
        ruDownloadBytes: 4096,
        ruUploadBytes: 0,
        nonRuDownloadBytes: 0,
        nonRuUploadBytes: 0,
      }],
      };
      return snapshot(relay, [peer], { [peer.id]: rangeMetrics });
    });
    render(<WireGuardPage />);

    fireEvent.click(await screen.findByRole("radio", { name: "7д" }));
    const preview = await screen.findByLabelText("Превью трафика grophone");

    await waitFor(() => {
      expect(api.fetchSnapshot).toHaveBeenLastCalledWith(relay.id, "WEEK");
      expect(screen.getByText("7д назад")).toBeInTheDocument();
      expect(screen.getByText("сейчас")).toBeInTheDocument();
      const bar = preview.querySelector(".wireguard-peer__preview-download");
      expect(Number(bar?.getAttribute("x"))).toBeGreaterThan(120);
      expect(Number(bar?.getAttribute("width"))).toBeLessThan(4);
    });
  });

  it("refreshes compact traffic previews through the single snapshot timer", async () => {
    const threeSecondPolls: Array<() => void> = [];
    vi.spyOn(globalThis, "setInterval").mockImplementation(((handler: TimerHandler, timeout?: number) => {
      if (timeout === 3_000 && typeof handler === "function") {
        threeSecondPolls.push(handler as () => void);
      }
      return 1;
    }) as typeof setInterval);
    render(<WireGuardPage />);

    await screen.findByLabelText("Превью трафика grophone");
    await waitFor(() => expect(threeSecondPolls).toHaveLength(1));
    const callsBeforePoll = api.fetchSnapshot.mock.calls.length;
    await act(async () => {
      threeSecondPolls.forEach((poll) => poll());
    });

    await waitFor(() => expect(api.fetchSnapshot.mock.calls.length).toBeGreaterThan(callsBeforePoll));
  });

  it("opens a traffic drawer and loads all selectable time ranges", async () => {
    render(<WireGuardPage />);

    const graphTrigger = await screen.findByRole("button", { name: "Открыть график grophone" });
    expect(screen.queryByRole("button", { name: "График grophone" })).not.toBeInTheDocument();
    fireEvent.click(graphTrigger);
    const drawer = await screen.findByRole(
      "dialog",
      { name: "Трафик grophone" },
      { timeout: 15_000 },
    );
    const drawerQueries = within(drawer);
    expect(drawer.closest(".ant-drawer-content-wrapper")).toHaveStyle({ transitionProperty: "transform, opacity" });
    expect(drawerQueries.getByLabelText("Гистограмма трафика, общая шкала до 4.00 KiB")).toBeInTheDocument();
    expect(drawerQueries.getByLabelText("Начало периода 2026-08-19T17:00:00Z")).toBeInTheDocument();
    expect(drawerQueries.getByLabelText("Конец периода 2026-08-19T18:00:00Z")).toBeInTheDocument();
    expect(api.fetchMetrics).toHaveBeenCalledWith(relay.id, peer.id, "DAY");
    expect(drawerQueries.getByRole("tab", { name: "Общий" })).toHaveAttribute("aria-selected", "true");
    expect(drawerQueries.getByRole("tab", { name: "RU" })).toBeInTheDocument();
    expect(drawerQueries.getByRole("tab", { name: "Внешние" })).toBeInTheDocument();
    expect(drawerQueries.getByLabelText("Общий трафик скачано 4.00 KiB")).toBeInTheDocument();
    expect(drawerQueries.getByLabelText("Общий трафик отдано 2.00 KiB")).toBeInTheDocument();
    expect(drawerQueries.queryByLabelText("Разрез графика")).not.toBeInTheDocument();
    expect(drawerQueries.getByRole("radio", { name: "1ч" })).toBeInTheDocument();
    expect(drawerQueries.getByRole("radio", { name: "24ч" })).toBeChecked();
    expect(drawerQueries.getByRole("radio", { name: "7д" })).toBeInTheDocument();
    expect(drawerQueries.getByRole("radio", { name: "30д" })).toBeInTheDocument();
    expect(drawerQueries.queryByText("Потяните рамку по графику, чтобы приблизить")).not.toBeInTheDocument();

    fireEvent.click(drawerQueries.getByRole("radio", { name: "1ч" }));
    await waitFor(() => expect(api.fetchMetrics).toHaveBeenLastCalledWith(relay.id, peer.id, "HOUR"));

    fireEvent.click(drawerQueries.getByRole("tab", { name: "Внешние" }));
    expect(drawerQueries.getByLabelText("Внешние скачано 3.00 KiB")).toBeInTheDocument();
    expect(drawerQueries.getByLabelText("Внешние отдано 1.50 KiB")).toBeInTheDocument();
    expect(drawerQueries.getByLabelText("Гистограмма трафика, общая шкала до 4.00 KiB")).toBeInTheDocument();
  }, 15_000);

  it("zooms the detailed chart on both axes by dragging and keeps the zoom between route tabs", async () => {
    render(<WireGuardPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Открыть график grophone" }));
    const drawer = await screen.findByRole("dialog", { name: "Трафик grophone" });
    const drawerQueries = within(drawer);
    const chart = await drawerQueries.findByLabelText("Интерактивный график Общий трафик");
    vi.spyOn(chart, "getBoundingClientRect").mockReturnValue({
      x: 100,
      y: 50,
      left: 100,
      top: 50,
      right: 600,
      bottom: 350,
      width: 500,
      height: 300,
      toJSON: () => undefined,
    });

    fireEvent.pointerDown(chart, { button: 0, pointerId: 1, clientX: 274, clientY: 112 });
    fireEvent.pointerMove(chart, { pointerId: 1, clientX: 486, clientY: 262 });
    expect(drawerQueries.getByLabelText("Выбранная область масштаба")).toBeInTheDocument();
    expect(drawerQueries.getByText(/Выбрано:/)).toBeInTheDocument();
    fireEvent.pointerUp(chart, { pointerId: 1, clientX: 486, clientY: 262 });

    expect(drawerQueries.getByText(/Приближение ×/)).toBeInTheDocument();
    expect(drawerQueries.getByRole("button", { name: "Назад по масштабу" })).toBeInTheDocument();
    expect(drawerQueries.getByRole("button", { name: "Показать весь период" })).toBeInTheDocument();
    fireEvent.click(drawerQueries.getByRole("tab", { name: "Внешние" }));
    expect(drawerQueries.getByRole("button", { name: "Показать весь период" })).toBeInTheDocument();

    const firstZoomStart = drawerQueries.getByText("Начало").parentElement?.getAttribute("aria-label");
    fireEvent.pointerDown(chart, { button: 0, pointerId: 2, clientX: 274, clientY: 112 });
    fireEvent.pointerMove(chart, { pointerId: 2, clientX: 486, clientY: 262 });
    fireEvent.pointerUp(chart, { pointerId: 2, clientX: 486, clientY: 262 });
    expect(drawerQueries.getByText("Начало").parentElement?.getAttribute("aria-label")).not.toBe(firstZoomStart);
    fireEvent.click(drawerQueries.getByRole("button", { name: "Назад по масштабу" }));
    expect(drawerQueries.getByText("Начало").parentElement?.getAttribute("aria-label")).toBe(firstZoomStart);

    fireEvent.doubleClick(chart);
    expect(drawerQueries.queryByRole("button", { name: "Показать весь период" })).not.toBeInTheDocument();
  }, 30_000);

  it("keeps a fixed loading shell until the first response arrives", () => {
    api.fetchRelays.mockImplementation(() => new Promise(() => undefined));
    const { container } = render(<WireGuardPage />);

    expect(container.querySelector(".wireguard-loading-shell")).toBeInTheDocument();
    expect(container.querySelector(".wireguard-loading-shell")).toHaveAttribute("aria-busy", "true");
  });

  it("does not present a failed relay request as an unconfigured VPN", async () => {
    api.fetchRelays.mockRejectedValue(new ApiError(502, "Bad Gateway"));

    render(<WireGuardPage />);

    expect(await screen.findByRole("alert")).toHaveTextContent("VPN API временно недоступен");
    expect(screen.getByRole("button", { name: "Повторить" })).toBeInTheDocument();
    expect(screen.queryByText("VPN ещё не настроен")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Настроить relay" })).not.toBeInTheDocument();
  });
});

describe("mobile relay health", () => {
  const now = Date.parse(relay.lastSeenAt!);
  const exits = relay.exitHealth!;
  const probes = relay.routeQuality!;
  const labels = (changes: Partial<WireGuardRelay>, failure: string | null = null) =>
    mobileRelayHealth({ ...relay, ...changes }, now, failure).map((line) => line.label);

  it("reports the observed exit, routing and packet loss together", () => {
    expect(labels({
      status: "DEGRADED",
      routingHealthy: false,
      exitHealth: {
        ...exits, activeExit: "secondary", overallStatus: "DEGRADED",
        exits: { ...exits.exits, primary: { ...exits.exits.primary, healthy: false } },
      },
      routeQuality: {
        ...probes,
        direct: { ...probes.direct, packetLossPercent: 0.5 },
        veesp: { ...probes.veesp, packetLossPercent: 25 },
      },
    })).toEqual([
      "VPN через резервный выход", "Маршрутизация не работает", "Основной выход недоступен",
      "Потери на внутреннем маршруте 0,5%", "Потери на внешнем маршруте 25%",
    ]);
    expect(labels({ exitPreference: "SECONDARY" })).toEqual(["VPN работает · основной выход"]);
    expect(labels({ exitHealth: { ...exits, activeExit: "secondary" } })).toEqual(["VPN через резервный выход"]);
  });

  it("reports standby failure, active failure and an unselected exit even if the relay still says READY", () => {
    const primaryDown = { ...exits.exits.primary, healthy: false };
    const secondaryDown = { ...exits.exits.secondary, healthy: false };
    expect(labels({ exitHealth: { ...exits, exits: { ...exits.exits, secondary: secondaryDown } } })).toEqual(["Резервный выход недоступен"]);
    expect(labels({ exitHealth: { ...exits, exits: { ...exits.exits, primary: primaryDown } } })).toEqual(["Основной выход недоступен"]);
    expect(labels({ exitHealth: { ...exits, activeExit: null } })).toEqual(["Активный выход не определён"]);
    expect(labels({ exitHealth: {
      ...exits, activeExit: null, overallStatus: "DOWN", exits: { primary: primaryDown, secondary: secondaryDown },
    } })).toContain("VPN не работает");
  });

  it("distinguishes expired, missing and unreachable monitors from working VPN", () => {
    const old = new Date(now - 46_000).toISOString();
    expect(labels({
      routingCheckedAt: old,
      exitHealth: { ...exits, checkedAt: old, activeExit: "secondary" },
      routeQuality: { ...probes, measuredAt: old, veesp: { ...probes.veesp, packetLossPercent: 80 } },
    })).toEqual([
      "Проверка маршрутизации устарела · 46 сек. назад", "Проверка выходов устарела · 46 сек. назад",
      "Проверка потерь устарела · 46 сек. назад",
    ]);
    expect(labels({ exitHealth: null })).toEqual(["Нет свежей проверки выходов"]);
    expect(labels({ lastSeenAt: new Date(now - 180_000).toISOString() })).toEqual(["Агент VPN не отвечает", "Последний ответ агента 3 мин. назад"]);
    expect(labels({ status: "WAITING_FOR_AGENT", lastSeenAt: null })).toEqual(["VPN ждёт агента"]);
    expect(labels({}, "Не удалось получить состояние VPN.")).toEqual(["Не удалось получить состояние VPN.", "Последний ответ агента только что"]);
  });
});
