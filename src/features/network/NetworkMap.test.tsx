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
    const [partial, unknown] = networkRoutes({ ...snapshot, links: [game] }, now);
    expect(routeState(partial)).toBe("partial");
    expect(routeState(unknown)).toBe("unknown");
    expect(routeState(partial, unknown)).toBe("partial");
    expect(routeState(route, unknown)).toBe("degraded");
  });

  it("allows 240 seconds only for the rate-limited Plan health check", () => {
    const health = { ...game, id: "plan-link-plan-health" };
    expect(linkState(health, now + 240_000, true)).toBe("ok");
    expect(linkState(health, now + 240_001, true)).toBe("stale");
    expect(linkState({ ...health, state: "unknown" }, now + 180_000, true)).toBe("unknown");
    expect(linkState({ ...health, state: "stale" }, now + 180_000, true)).toBe("stale");
    expect(linkState({ ...health, id: "plan-link-plan-login" }, now + 90_001, true)).toBe("stale");
    expect(linkState({ ...health, id: "nginx-plan-link" }, now + 90_001, true)).toBe("stale");
    const data = { ...snapshot, links: [entry, health] };
    const state = (sample: NetworkTopology, time: number) => networkRoutes(sample, time)[0].hops[2].link?.state;
    expect(state(data, now + 90_000)).toBe("ok");
    expect(state(data, now + 90_001)).toBe("stale");
    expect(state({ ...data, generated_at: at(150) }, now + 150_000)).toBe("stale");
    expect(state({ ...data, generated_at: at(150), observed_at: at(150) }, now + 150_000)).toBe("ok");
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

  it.each([0, 1100])("reads the exact SSH socket, separately from WireGuard and Minecraft, at width %i", async (size) => {
    const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(size);
    try {
      const probe = {
        ...entry, from: "host-velocity", to: "host-gercena", id: "host-velocity-host-gercena",
        probe: "ICMP · WireGuard", rtt_ms: 29.8, loss_pct: 0, received: 9,
      };
      const tcp = { ...game, id: "tunnel-host-gercena", from: "tunnel", to: probe.to,
        probe: "TCP · SSH", rtt_ms: 34.2, detail: "Повторных передач TCP за минуту — 2." };
      const data = {
        ...snapshot,
        nodes: [...snapshot.nodes,
          { ...snapshot.nodes[1], id: probe.from, label: "Velocity" },
          { ...snapshot.nodes[2], id: probe.to, label: "Gercena" },
        ],
        routes: [{ ...snapshot.routes[0], steps: ["outside", "edge", "tunnel", "spawn"] },
          { id: "nodes", label: "Между узлами", detail: "", steps: [probe.from, probe.to] }],
        links: [entry, tunnel, { ...game, from: "tunnel" }, probe],
      };
      expect(networkRoutes(data, now)[0].hops.at(-1)?.network).toBeUndefined();
      const links = [...data.links, tcp];
      const routes = networkRoutes({ ...data, links }, now);
      expect(routes[0].hops.at(-1)?.network?.id).toBe(tcp.id);
      expect(routes[1].hops.at(-1)?.link?.id).toBe(probe.id);
      const failed = networkRoutes({ ...data, links: [...data.links, { ...tcp, state: "down" }] }, now)[0];
      expect(routeState(failed)).toBe("down");
      expect(selectHop(failed, null, true).link?.id).toBe(tcp.id);
      expect(selectHop(failed, "game").link?.id).toBe("game");
      load.mockResolvedValueOnce({ ...data, links });
      open("&route=game-route&link=host-velocity-host-gercena");
      const graph = within(await screen.findByRole("group", { name: "Схема маршрута Игра" }));
      const arrow = graph.getByRole("button", { name: /Пинг SSH.*34,2 мс/ });
      expect(arrow).toHaveAttribute("aria-pressed", "true");
      expect(arrow).not.toHaveTextContent("Потери");
      expect(graph.queryByText("WireGuard")).not.toBeInTheDocument();
      const inspector = screen.getByRole("region", { name: "Выбранный участок" });
      expect(inspector).toHaveTextContent("Повторных передач TCP");
      expect(inspector).not.toHaveTextContent("Пинг ICMP");
      fireEvent.click(graph.getByRole("button", { name: /Spawn.*Ответ игры.*75,1 мс/ }));
      expect(screen.getByLabelText("Адрес")).toHaveTextContent("route=game-route&link=game");
      expect(screen.getByRole("region", { name: "Выбранный участок" })).toHaveTextContent("Отклик Minecraft");
      fireEvent.click(arrow);
      expect(screen.getByLabelText("Адрес")).toHaveTextContent("route=game-route&link=tunnel-host-gercena");
      fireEvent.click(screen.getByRole("button", { name: /Между узлами/ }));
      expect(screen.getByRole("region", { name: "Выбранный участок" })).toHaveTextContent("Пинг ICMP");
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

  it("keeps the Plan deep link in Monitoring and distinguishes unmonitored Website steps", async () => {
    load.mockResolvedValueOnce({
      ...snapshot,
      nodes: [...snapshot.nodes, { ...snapshot.nodes[2], id: "vote", label: "Голоса" }],
      routes: [
        { ...snapshot.routes[0], id: "portal", label: "Портал" },
        { ...snapshot.routes[0], id: "metrics", label: "Метрики" },
        { ...snapshot.routes[1], id: "plan", label: "Статистика Plan" },
        { id: "votes", label: "Голосования", detail: "Рейтинги", steps: ["outside", "edge", "vote"] },
      ],
      links: [entry, game, { ...tunnel, state: "down", detail: "HTTP 403" }, {
        ...game, id: "unobserved", to: "vote", state: "unknown", observed_at: null,
        history: [], rtt_ms: null, probe: "Без активной пробы",
      }],
    });
    open("&route=plan&link=ssh");
    const nav = within(await screen.findByRole("navigation", { name: "Маршруты" }));
    const monitoring = nav.getByRole("button", { name: /Сбой.*Мониторинг/ });
    expect(monitoring).toHaveAttribute("aria-current", "true");
    expect(screen.getByLabelText("Адрес")).toHaveTextContent("route=plan&link=ssh");
    const variants = within(screen.getByRole("group", { name: "Варианты маршрута" }));
    const plan = variants.getByRole("button", { name: /Сбой.*Plan/ });
    expect(plan).toHaveAttribute("aria-pressed", "true");
    expect(plan).toHaveTextContent(/^Plan$/);
    expect(screen.getByText("HTTP 403")).toBeVisible();
    fireEvent.click(nav.getByRole("button", { name: /Проверено частично.*Сайт/ }));
    expect(variants.getAllByRole("button").map((button) => button.textContent)).toEqual(["Портал", "Голосования"]);
    expect(variants.getByRole("button", { name: /В норме.*Портал/ })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(variants.getByRole("button", { name: /Проверено частично.*Голосования/ }));
    expect(screen.getByText(/Проверено 1 из 2 участков/)).toBeVisible();
    const diagram = screen.getByRole("group", { name: "Схема маршрута Голосования" });
    expect(diagram.querySelector(".network-link-reading")).toHaveAttribute("data-state", "ok");
    expect(within(diagram).getByRole("button", { name: /Голоса.*Нет данных/ })).toHaveAttribute("data-state", "unknown");
    fireEvent.click(monitoring);
    expect(screen.getByLabelText("Адрес")).toHaveTextContent("route=plan");
  });

  it("opens the new Plan health probe from a saved login link, even when another step failed", async () => {
    load.mockResolvedValueOnce({
      ...snapshot,
      nodes: [...snapshot.nodes, { ...snapshot.nodes[2], id: "plan-health", label: "Plan" }],
      routes: [{ id: "plan", label: "Plan", detail: "Статистика игроков", steps: ["outside", "edge", "plan-health"] }],
      links: [{ ...entry, state: "down" }, {
        ...game, id: "plan-link-plan-health", to: "plan-health", probe: "HTTPS · Plan /v1/whoami",
        observed_at: at(-150), detail: "Проверка Plan", history: [
          { at: at(-690), rtt_ms: 71, loss_pct: null },
          { at: at(-330), rtt_ms: 73, loss_pct: null },
          { at: at(-150), rtt_ms: 75.1, loss_pct: null },
        ],
      }],
    });
    open("&route=plan&link=plan-link-plan-login");
    const inspector = await screen.findByRole("region", { name: "Выбранный участок" });
    expect(inspector).toHaveTextContent("Проверка Plan");
    expect(inspector).toHaveTextContent("В норме");
    expect(inspector).toHaveTextContent("75,1 мс");
    const chart = within(inspector).getByRole("slider", { name: "Отклик за 15 мин" });
    expect(chart.querySelectorAll("circle")).toHaveLength(3);
    expect(chart.querySelectorAll("g line")).toHaveLength(1);
  });

  it("distinguishes one three-request ICMP outage from the share lost over the whole window", async () => {
    load.mockResolvedValueOnce({ ...snapshot, links: [{
      ...entry, sent: 90, received: 83, state: "degraded", loss_pct: 7.78,
      history: [{ at: at(-60), rtt_ms: null, loss_pct: 100 }, { at: at(0), rtt_ms: 5.2, loss_pct: 0 }],
    }, game, tunnel] });
    open();
    const inspector = within(await screen.findByRole("region", { name: "Выбранный участок" }));
    const loss = inspector.getByRole("slider", { name: "Потери по замерам" });
    fireEvent.keyDown(loss, { key: "Home" });
    expect(loss.getAttribute("aria-valuetext")).toContain("100%");
    expect(inspector.getByText("7,78%")).toBeVisible();
    const hint = inspector.getByText(/3 из 3 ICMP-запросов/);
    expect(hint).toHaveTextContent(/100%.*без ответа.*Итог за 15 мин.*7 из 90/);
    expect(hint).toHaveTextContent("По ICMP нельзя определить потери игровых пакетов");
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

  it.each(["offline", "unchanged"])("expires Plan after 90 seconds of %s snapshots", async (mode) => {
    vi.useFakeTimers();
    const data = {
      ...snapshot,
      routes: [{ ...snapshot.routes[0], id: "plan", label: "Plan" }],
      links: [entry, { ...game, id: "plan-link-plan-health", probe: "HTTPS · Plan /v1/whoami" }],
    };
    load.mockResolvedValue(data);
    if (mode === "offline") load.mockResolvedValueOnce(data).mockRejectedValue(new Error("offline"));
    open("&route=plan&link=plan-link-plan-health");
    await act(async () => {});
    const inspector = screen.getByRole("region", { name: "Выбранный участок" });
    expect(inspector).toHaveTextContent("В норме");
    await act(async () => { await vi.advanceTimersByTimeAsync(95_000); });
    expect(load).toHaveBeenCalledTimes(4);
    expect(inspector).toHaveTextContent("Данные устарели");
    expect(inspector).not.toHaveTextContent("75,1 мс");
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
