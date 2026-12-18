import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../api/errors";
import { fetchNetworkCredentials, fetchNetworkDoctor, fetchNetworkTopology } from "./api";
import NetworkPage from "./NetworkPage";
import { linkState, metric, networkRoutes, routeState, routeTree, selectHop } from "./topology";
import type { NetworkTopology, TopologyLink } from "./types";

vi.mock("./api", () => ({
  fetchNetworkTopology: vi.fn(),
  fetchNetworkDoctor: vi.fn().mockResolvedValue({ nodes: [] }),
  fetchNetworkCredentials: vi.fn().mockResolvedValue({ credentials: [] }),
}));

const load = vi.mocked(fetchNetworkTopology);
const now = Date.parse("2026-12-01T10:00:00Z");
const at = (seconds: number) => new Date(now + seconds * 1_000).toISOString();
const entry: TopologyLink = {
  id: "uplink", from: "outside", to: "edge", probe: "ICMP · 3 пакета", detail: "Внешний вход",
  sent: 9, received: 8, state: "ok", observed_at: at(0), rtt_ms: 5.2, loss_pct: 11.11,
  history: [
    { at: at(-90), rtt_ms: 4, loss_pct: 0 },
    { at: at(-60), rtt_ms: null, loss_pct: 33.33 },
    { at: at(0), rtt_ms: 5.2, loss_pct: 0 },
  ],
};
const game: TopologyLink = {
  ...entry, id: "game", from: "edge", to: "spawn", probe: "Minecraft · status и pong", detail: "Статус сервера",
  rtt_ms: 75.1, loss_pct: null, sent: 0, received: 0, history: [{ at: at(0), rtt_ms: 75.1, loss_pct: null }],
};
const tunnel: TopologyLink = {
  ...game, id: "ssh", to: "tunnel", probe: "systemd · tunnel", detail: "Состояние службы",
  rtt_ms: null, history: [{ at: at(0), rtt_ms: null, loss_pct: null }],
};
const snapshot: NetworkTopology = {
  generated_at: at(0), observed_at: at(0), interval_seconds: 30, window_seconds: 900,
  nodes: [
    { id: "outside", host: "Utils", label: "Вход", kind: "client", detail: "Точка проверки" },
    { id: "edge", host: "Яндекс", label: "HAProxy", kind: "edge", detail: "Прокси" },
    { id: "spawn", host: "Gercena", label: "Spawn", kind: "server", detail: "Игровой сервер" },
    { id: "tunnel", host: "Яндекс", label: "SSH", kind: "tunnel", detail: "Служба" },
  ],
  routes: [
    { id: "game-route", detail: "Игровое подключение", label: "Игра", steps: ["outside", "edge", "spawn"] },
    { id: "service", detail: "Между узлами", label: "Туннель", steps: ["outside", "edge", "tunnel"] },
  ],
  links: [entry, game, tunnel],
};

function Address() {
  const { search } = useLocation();
  return <output aria-label="Адрес">{search}</output>;
}

function open(query = "") {
  return render(<MemoryRouter initialEntries={["/network?view=topology" + query]}><NetworkPage /><Address /></MemoryRouter>);
}

beforeEach(() => {
  load.mockReset().mockResolvedValue(snapshot);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("Topology data", () => {
  it("uses the directed edges and shares a single branch up to the fork", () => {
    const routes = networkRoutes({ ...snapshot, links: [game, tunnel, entry] }, now);
    const tree = routeTree(routes);
    expect(tree).toMatchObject({ rows: 2, columns: 3 });
    expect(tree.branches.map(({ node, row, column, link }) => [node.id, row, column, link?.id])).toEqual([
      ["outside", 0.5, 0, undefined], ["edge", 0.5, 1, "uplink"],
      ["spawn", 0, 2, "game"], ["tunnel", 1, 2, "ssh"],
    ]);
    expect(selectHop(routes[0], "ssh").link?.id).toBe("uplink");
    expect(selectHop(routes[0], null, true).link?.id).toBe("game");
    expect(networkRoutes({ ...snapshot, nodes: [] }, now)).toEqual([]);
  });

  it("keeps unavailable metrics distinct from measured zero and expires observations after 90 seconds", () => {
    expect(metric(null, "%")).toBe("—");
    expect(metric(0, "%")).toBe("0%");
    expect(metric(0.001, "%")).toBe("<0,01%");
    expect(linkState(entry, now + 90_000)).toBe("ok");
    expect(linkState(entry, now + 90_001)).toBe("stale");
    expect(linkState({ ...game, observed_at: null }, now)).toBe("unknown");
    const [route] = networkRoutes({ ...snapshot, links: [entry, { ...game, state: "degraded" }] }, now);
    expect(routeState(route)).toBe("degraded");
    expect(selectHop(route, null).link?.id).toBe("game");
  });
});

describe("RCNet network map", () => {
  it("reads only the topology, keeps history gaps, and supports keyboard inspection", async () => {
    open();
    const inspector = within(await screen.findByRole("region", { name: "Выбранный участок" }));
    expect(fetchNetworkDoctor).not.toHaveBeenCalled();
    expect(fetchNetworkCredentials).not.toHaveBeenCalled();
    expect(inspector.getByText("Ответов 8 из 9")).toBeVisible();
    expect(inspector.getByText("11,11%")).toBeVisible();
    const chart = inspector.getByRole("slider", { name: "Пинг за 15 мин" });
    expect(chart.querySelectorAll("circle")).toHaveLength(2);
    expect(chart.querySelectorAll("g line")).toHaveLength(0);
    fireEvent.keyDown(chart, { key: "Home" });
    expect(chart.getAttribute("aria-valuetext")).toContain("4 мс");
    fireEvent.keyDown(chart, { key: "ArrowRight" });
    expect(chart.getAttribute("aria-valuetext")).toContain("5,2 мс");
    expect(inspector.getByRole("slider", { name: "Потери по замерам" }).querySelectorAll("circle")).toHaveLength(3);
  });

  it("keeps ping and loss on the connection and lets it select the matching history", async () => {
    open("&route=game-route&link=game");
    const graph = within(await screen.findByRole("group", { name: "Схема маршрута Игра" }));
    const arrow = graph.getByRole("button", { name: /Пинг.*5,2 мс.*Потери.*11,11%/ });
    expect(arrow).toHaveAttribute("aria-pressed", "false");
    expect(graph.getByRole("button", { name: /HAProxy/ })).not.toHaveTextContent(/мс|%/);
    expect(graph.getByRole("button", { name: /Spawn/ })).toHaveTextContent("75,1 мс");
    fireEvent.click(arrow);
    expect(arrow).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByLabelText("Адрес")).toHaveTextContent("link=uplink");
    expect(screen.getByText("Ответов 8 из 9")).toBeVisible();
  });

  it("shows a single machine above its consecutive services and keeps the host icon in other branches", async () => {
    const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1200);
    try {
      open("&route=service&link=ssh");
      const graph = await screen.findByRole("group", { name: "Схема маршрута Туннель" });
      expect(within(graph).getAllByText("Яндекс")).toHaveLength(1);
      expect(within(graph).getByText("Яндекс").querySelector(".anticon-cloud")).toBeInTheDocument();
      fireEvent.click(within(graph).getByRole("button", { name: /Все ветки/ }));
      const hosts = within(graph).getAllByText("Яндекс");
      expect(hosts).toHaveLength(2);
      for (const host of hosts) expect(host.querySelector(".anticon-cloud")).toBeInTheDocument();
      fireEvent.click(within(graph).getByRole("button", { name: /Spawn/ }));
      expect(screen.getByLabelText("Адрес")).toHaveTextContent("route=game-route&link=game");
    } finally {
      width.mockRestore();
    }
  });

  it.each([0, 1100])("keeps the SSH service and WireGuard history separate at width %i", async (size) => {
    const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(size);
    try {
      const probe = {
        ...entry, from: "host-velocity", to: "host-gercena", id: "host-velocity-host-gercena",
        probe: "ICMP · WireGuard", rtt_ms: 29.8, loss_pct: 0, received: 9,
      };
      load.mockResolvedValueOnce({
        ...snapshot,
        nodes: [...snapshot.nodes,
          { ...snapshot.nodes[1], id: probe.from, label: "Velocity" },
          { ...snapshot.nodes[2], id: probe.to, label: "Gercena" },
        ],
        routes: [...snapshot.routes, { id: "nodes", label: "Между узлами", detail: "", steps: [probe.from, probe.to] }],
        links: [...snapshot.links, probe],
      });
      open("&route=game-route&link=host-velocity-host-gercena");
      const graph = within(await screen.findByRole("group", { name: "Схема маршрута Игра" }));
      const arrow = graph.getByRole("button", { name: /Пинг.*29,8 мс.*Потери.*0%.*WireGuard/ });
      expect(arrow).toHaveAttribute("aria-pressed", "true");
      expect(screen.getByRole("region", { name: "Выбранный участок" })).toHaveTextContent("Пинг ICMP");
      fireEvent.click(graph.getByRole("button", { name: /Spawn.*Ответ игры.*75,1 мс/ }));
      expect(screen.getByLabelText("Адрес")).toHaveTextContent("route=game-route&link=game");
      expect(screen.getByRole("region", { name: "Выбранный участок" })).not.toHaveTextContent("Потери");
      fireEvent.click(arrow);
      expect(screen.getByLabelText("Адрес")).toHaveTextContent("route=game-route&link=host-velocity-host-gercena");
      expect(screen.getByText("Ответов 9 из 9")).toBeVisible();
    } finally {
      width.mockRestore();
    }
  });

  it("opens a failed secondary check from Monitoring and still supports direct links and new routes", async () => {
    const failed = { ...tunnel, state: "down" as const };
    load.mockResolvedValueOnce({
      ...snapshot,
      routes: [
        { ...snapshot.routes[0], id: "logs", label: "Логи" },
        { ...snapshot.routes[1], id: "scrape", label: "Сбор метрик" },
        { ...snapshot.routes[0], id: "metrics", label: "Метрики Velocity" },
        { ...snapshot.routes[0], id: "new", label: "Другой сервис" },
      ],
      links: [entry, game, failed],
    });
    open("&route=logs");
    const nav = within(await screen.findByRole("navigation", { name: "Маршруты" }));
    const group = nav.getByRole("button", { name: /Сбой.*Мониторинг/ });
    expect(group).toHaveAttribute("aria-current", "true");
    expect(nav.getAllByRole("button")).toHaveLength(2);
    const variants = within(screen.getByRole("group", { name: "Варианты маршрута" }));
    expect(variants.getByRole("button", { name: /Логи/ })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(group);
    expect(screen.getByLabelText("Адрес")).toHaveTextContent("route=scrape");
    expect(screen.getByRole("button", { name: /SSH.*Сбой/ })).toHaveAttribute("data-state", "down");
    fireEvent.click(variants.getByRole("button", { name: /Метрики Velocity/ }));
    expect(screen.getByLabelText("Адрес")).toHaveTextContent("route=metrics");
    expect(screen.getByRole("region", { name: "Выбранный участок" })).toHaveTextContent("75,1 мс");
  });

  it("retains actual full loss on failed probes without claiming a zero ping", async () => {
    load.mockResolvedValueOnce({ ...snapshot, links: [
      { ...entry, state: "down", rtt_ms: null, loss_pct: 100, received: 0 }, game, tunnel,
    ] });
    open();
    const graph = within(await screen.findByRole("group", { name: "Схема маршрута Игра" }));
    const arrow = graph.getByRole("button", { name: /Сбой.*Пинг.*Потери.*100%/ });
    expect(arrow).not.toHaveTextContent("0 мс");
    expect(arrow).toHaveTextContent("—");
  });

  it("restores deep links and separates Minecraft replies and service status from packet loss", async () => {
    open("&route=game-route&link=game");
    const inspector = await screen.findByRole("region", { name: "Выбранный участок" });
    expect(inspector).toHaveTextContent("Отклик Minecraft");
    expect(inspector).toHaveTextContent("75,1 мс");
    expect(inspector).not.toHaveTextContent(/Потери|Ответов/);
    const diagram = screen.getByRole("group", { name: "Схема маршрута Игра" });
    fireEvent.click(within(diagram).getByRole("button", { name: /HAProxy/ }));
    expect(screen.getByLabelText("Адрес")).toHaveTextContent("?view=topology&route=game-route&link=uplink");
    expect(screen.getByText("Пинг ICMP")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: /Туннель/ }));
    expect(screen.getByLabelText("Адрес")).toHaveTextContent("?view=topology&route=service");
    const service = screen.getByRole("region", { name: "Выбранный участок" });
    expect(service).toHaveTextContent("systemd · tunnel");
    expect(service).not.toHaveTextContent(/мс|Потери|Ответов/);
    expect(screen.queryByRole("slider")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "Узлы" }));
    expect(await screen.findByRole("button", { name: "Подключить узел" })).toBeVisible();
    expect(screen.getByLabelText("Адрес")).toBeEmptyDOMElement();
    expect(fetchNetworkCredentials).toHaveBeenCalledOnce();
  });

  it("preserves the graph with no readings and retries an initial failure", async () => {
    load.mockRejectedValueOnce(new Error("network")).mockResolvedValue({
      ...snapshot, observed_at: null, links: snapshot.links.map((link) => ({
        ...link, observed_at: null, state: "unknown", rtt_ms: null, loss_pct: null, sent: 0, received: 0, history: [],
      })),
    });
    open("&route=gone&link=gone");
    fireEvent.click(await screen.findByRole("button", { name: "Повторить" }));
    expect(await screen.findByRole("group", { name: "Схема маршрута Игра" })).toBeVisible();
    expect(screen.getByText("Нет замеров")).toBeVisible();
    const diagram = screen.getByRole("group", { name: "Схема маршрута Игра" });
    expect(diagram.querySelector(".network-link-reading")).toHaveTextContent("Нет данных");
    expect(diagram).not.toHaveTextContent(/0%|0 мс/);
    expect(screen.queryByRole("slider")).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Выбранный участок" })).not.toHaveTextContent(/0%|0 мс/);
  });

  it("ages the last result after failed polls and drops it when admin access is revoked", async () => {
    vi.useFakeTimers();
    load.mockResolvedValueOnce(snapshot).mockRejectedValue(new Error("offline"));
    open();
    await act(async () => {});
    await act(async () => { await vi.advanceTimersByTimeAsync(95_000); });
    expect(load).toHaveBeenCalledTimes(4);
    expect(screen.getByText("На карте остались результаты предыдущего запроса.")).toBeVisible();
    expect(screen.getByRole("region", { name: "Выбранный участок" })).toHaveTextContent("Данные устарели");
    const diagram = screen.getByRole("group", { name: "Схема маршрута Игра" });
    expect(diagram.querySelector(".network-link-reading")).toHaveTextContent("Данные устарели");
    expect(diagram).not.toHaveTextContent(/5,2 мс|11,11%/);
    load.mockRejectedValueOnce(new ApiError(403, "forbidden"));
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(screen.queryByRole("region", { name: "Выбранный участок" })).not.toBeInTheDocument();
    expect(screen.getByText(/Войдите с правами/)).toBeVisible();
  });
});
