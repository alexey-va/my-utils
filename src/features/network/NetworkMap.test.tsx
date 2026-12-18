import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../api/errors";
import { fetchNetworkCredentials, fetchNetworkDoctor, fetchNetworkTopology } from "./api";
import NetworkPage from "./NetworkPage";
import { linkState, metric, networkRoutes, routeChecks, routeGroups, routeState, routeStatus, routeTree, selectHop } from "./topology";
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

function portSnapshot(id: "gtnh" | "tfg", state: TopologyLink["state"] = "ok"): NetworkTopology {
  const name = "old-" + id;
  const label = id === "gtnh" ? "Порт 26012" : "Порт 26013";
  const target = id === "gtnh" ? "auth" : "tfg-link";
  return {
    ...snapshot,
    nodes: [...snapshot.nodes,
      { ...snapshot.nodes[1], id: name, label },
      { ...snapshot.nodes[1], id: target, label: id === "gtnh" ? "Velocity GTNH" : "SSH к TFG" },
    ],
    routes: [
      { id, label: id.toUpperCase(), detail: "", steps: ["outside", "edge", target, "spawn"] },
      { id: name, label, detail: "", steps: ["outside", name, target, "spawn"] },
    ],
    links: [
      entry, { ...game, id: "edge-" + target, to: target }, { ...game, from: target },
      { ...game, id: "outside-" + name, from: "outside", to: name, state, detail: "Вход через порт",
        observed_at: state === "unknown" ? null : at(0), probe: "Minecraft · status и pong с Utils" },
      { ...tunnel, id: name + "-" + target, from: name, to: target, state: "unknown", observed_at: null,
        probe: "Проверяется вместе с явным портом", history: [] },
    ],
  };
}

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

  it.each(["gtnh", "tfg"] as const)("counts the shared %s check once and keeps real failures visible", (id) => {
    const data = portSnapshot(id);
    const routes = networkRoutes(data, now);
    expect(routeChecks(routes[1]).map((check) => check?.id)).toEqual(["outside-old-" + id, "game"]);
    expect(routeStatus(routes)).toBe("Работает");
    for (const [state, label] of [["down", "Сбой"], ["stale", "Данные устарели"], ["unknown", "Нет данных"]] as const) {
      const bad = networkRoutes(portSnapshot(id, state), now);
      expect(routeStatus(bad)).toBe(label);
      expect(routeStatus([bad[0]])).toBe("Работает");
      expect(routeGroups(bad)[0].target.id).toBe("old-" + id);
    }
    const withoutPort = data.links.filter((link) => link.id !== "outside-old-" + id);
    expect(routeStatus(networkRoutes({ ...data, links: withoutPort }, now))).toBe("Нет данных");
    const independent = data.links.map((link) => link.from === "old-" + id ? { ...link, probe: "systemd" } : link);
    expect(routeStatus(networkRoutes({ ...data, links: independent }, now))).toBe("Нет данных");
  });

  it("uses the SSH service behind Plan and uses no HTTP duration or WireGuard fallback", () => {
    const local = { ...tunnel, id: "plan-link", from: "outside", to: "plan-link" };
    const plan = { ...game, id: "plan-link-plan-health", from: local.to, to: "edge", probe: "HTTPS · Plan" };
    const tcp = { ...game, id: "plan-link-host-velocity", from: local.to, to: "host-velocity", probe: "TCP · SSH", rtt_ms: 9 };
    const data = {
      ...snapshot,
      nodes: [...snapshot.nodes, { ...snapshot.nodes[3], id: local.to, host: "Utils" }],
      routes: [{ ...snapshot.routes[0], id: "plan", steps: ["outside", local.to, "edge"] }],
      links: [local, plan, { ...entry, id: "host-utils-host-velocity", probe: "ICMP · WireGuard" }],
    };
    expect(networkRoutes(data, now)[0].hops[2].network).toBeUndefined();
    const [route] = networkRoutes({ ...data, links: [...data.links, tcp] }, now);
    expect(route.hops[2].network?.rtt_ms).toBe(9);
    expect(selectHop(route, plan.id).link?.rtt_ms).toBe(75.1);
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
    const chart = inspector.getByRole("slider", { name: "RTT за 15 мин" });
    expect(chart.querySelectorAll("circle")).toHaveLength(2);
    expect(chart.querySelectorAll("g line")).toHaveLength(0);
    fireEvent.keyDown(chart, { key: "Home" });
    expect(chart.getAttribute("aria-valuetext")).toContain("4 мс");
    fireEvent.keyDown(chart, { key: "ArrowRight" });
    expect(chart.getAttribute("aria-valuetext")).toContain("5,2 мс");
    expect(inspector.getByRole("slider", { name: "Потери по замерам" }).querySelectorAll("circle")).toHaveLength(3);
  });

  it.each(["end", "etd"])("replaces a retired %s bookmark and filters both worlds from older snapshots", async (world) => {
    const path = snapshot.routes[0];
    load.mockResolvedValueOnce({ ...snapshot, routes: [
      { ...path, id: "nodes", label: "Между узлами" },
      { ...path, id: "end", label: "End" },
      { ...path, id: "etd", label: "ETD" },
    ] });
    open("&route=" + world + "&link=classic-" + world);
    const nav = await screen.findByRole("navigation", { name: "Маршруты" });
    expect(within(nav).queryByRole("button", { name: /^End / })).not.toBeInTheDocument();
    expect(within(nav).queryByRole("button", { name: /^ETD / })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText("Адрес").textContent).toEqual("?view=topology&route=nodes"));
  });

  it("keeps ping and loss on the connection and lets it select the matching history", async () => {
    open("&route=game-route&link=game");
    const graph = within(await screen.findByRole("group", { name: "Схема маршрута Игра" }));
    const arrow = graph.getByRole("button", { name: /Пинг \(RTT\).*5,2 мс.*Потери.*11,11%/ });
    expect(graph.getByText(/RTT — время туда и обратно/)).toBeVisible();
    expect(arrow).toHaveAttribute("aria-pressed", "false");
    expect(graph.getByRole("button", { name: /HAProxy/ })).not.toHaveTextContent(/мс|%/);
    expect(graph.getByRole("button", { name: /Spawn/ })).not.toHaveTextContent(/мс/);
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
      const arrow = graph.getByRole("button", { name: /Пинг SSH \(RTT\).*34,2 мс/ });
      expect(arrow).toHaveAttribute("aria-pressed", "true");
      expect(arrow).not.toHaveTextContent("Потери");
      expect(graph.queryByText("WireGuard")).not.toBeInTheDocument();
      const inspector = screen.getByRole("region", { name: "Выбранный участок" });
      expect(inspector).toHaveTextContent("Повторных передач TCP");
      expect(inspector).not.toHaveTextContent("Пинг ICMP");
      fireEvent.click(graph.getByRole("button", { name: /Spawn.*Отвечает/ }));
      expect(screen.getByLabelText("Адрес")).toHaveTextContent("route=game-route&link=game");
      expect(screen.getByRole("region", { name: "Выбранный участок" })).toHaveTextContent("Весь запрос Minecraft");
      fireEvent.click(arrow);
      expect(screen.getByLabelText("Адрес")).toHaveTextContent("route=game-route&link=tunnel-host-gercena");
      fireEvent.click(screen.getByRole("button", { name: /Между узлами/ }));
      expect(screen.getByRole("region", { name: "Выбранный участок" })).toHaveTextContent("Пинг ICMP");
      expect(screen.getByText("Ответов 9 из 9")).toBeVisible();
    } finally {
      width.mockRestore();
    }
  });

  it("shows explicit GTNH statuses without status icons and maps the old handoff link to its real probe", async () => {
    load.mockResolvedValueOnce(portSnapshot("gtnh"));
    open("&route=old-gtnh&link=old-gtnh-auth");
    const nav = await screen.findByRole("navigation", { name: "Маршруты" });
    const row = within(nav).getByRole("button", { name: "GTNH Работает" });
    expect(within(row).getByText("Работает")).toBeVisible();
    expect(row.querySelector(".network-signal")).toBeNull();
    const options = screen.getByRole("group", { name: "Варианты маршрута" });
    expect(within(options).getByRole("button", { name: "По домену Работает" })).toBeVisible();
    expect(within(options).getByRole("button", { name: "Порт 26012 Работает" })).toHaveAttribute("aria-pressed", "true");
    expect(options.querySelector(".network-signal")).toBeNull();
    const inspector = screen.getByRole("region", { name: "Выбранный участок" });
    expect(inspector).toHaveTextContent("Вход через порт");
    expect(inspector).toHaveTextContent("Velocity запрашивает статус у GTNH");
    expect(inspector).toHaveTextContent("Весь запрос Minecraft");
    expect(screen.getByRole("group", { name: "Схема маршрута Порт 26012" })).not.toHaveTextContent(/Нет данных|См. порт/);
  });

  it.each(["ok", "down"] as const)("keeps vote handler status %s separate from the WireGuard arrow", async (state) => {
    const data: NetworkTopology = {
      ...snapshot,
      nodes: [
        { ...snapshot.nodes[0], id: "nginx", label: "Nginx" },
        { ...snapshot.nodes[0], id: "vote-ingress", label: "Приём голосов" },
        { ...snapshot.nodes[1], id: "proxyarc", label: "ProxyARC" },
      ],
      routes: [{ id: "votes", label: "Голосования", detail: "", steps: ["nginx", "vote-ingress", "proxyarc"] }],
      links: [
        { ...game, id: "nginx-vote-ingress", from: "nginx", to: "vote-ingress", probe: "HTTPS · Nginx", detail: "Приём на сайте" },
        { ...game, id: "vote-ingress-proxyarc", from: "vote-ingress", to: "proxyarc", probe: "HTTP · ProxyARC", state,
          detail: state === "down" ? "Нет ответа от HotMC" : "Ответили все четыре обработчика" },
        { ...entry, id: "host-utils-host-velocity", from: "host-utils", to: "host-velocity", probe: "ICMP · WireGuard",
          sent: 9, received: 9, loss_pct: 0 },
      ],
    };
    const [route] = networkRoutes(data, now);
    expect(selectHop(route, "nginx-votes")?.link?.id).toBe("nginx-vote-ingress");
    expect(selectHop(route, "votes-proxyarc")?.link?.id).toBe("host-utils-host-velocity");
    expect(routeChecks(route)).toHaveLength(3);
    load.mockResolvedValueOnce(data);
    open("&route=votes");
    const graph = within(await screen.findByRole("group", { name: "Схема маршрута Голосования" }));
    const status = state === "down" ? "Сбой" : "Работает";
    expect(screen.getByRole("button", { name: "Сайт " + status })).toBeVisible();
    expect(graph.getByText("ProxyARC").closest("button")).toHaveAttribute("data-state", state);
    expect(screen.getByText(data.links[1].detail)).toBeVisible();
    expect(screen.getByText("Макс. отклик")).toBeVisible();
    const arrow = graph.getByRole("button", { name: /Пинг .*5,2 мс.*Потери.*0%.*WireGuard/ });
    fireEvent.click(arrow);
    expect(screen.getByText("Пинг ICMP (RTT)")).toBeVisible();
    expect(screen.getByLabelText("Адрес")).toHaveTextContent("link=host-utils-host-velocity");
    expect(screen.getByRole("button", { name: "Сайт " + status })).toBeVisible();
  });

  it("shows each ping on its arrow and keeps the complete GTNH request out of the service boxes", async () => {
    const data = portSnapshot("gtnh");
    data.links[0] = { ...entry, id: "outside-edge", rtt_ms: 5.996 };
    data.links[1] = { ...data.links[1], probe: "Minecraft · GTNH с Utils через SRV", rtt_ms: 84.92 };
    load.mockResolvedValueOnce(data);
    open("&route=gtnh&link=edge-auth");
    const graph = await screen.findByRole("group", { name: "Схема маршрута GTNH" });
    expect(graph.querySelector(".network-link-reading")).toHaveTextContent("6 мс");
    for (const point of graph.querySelectorAll(".network-point")) expect(point).not.toHaveTextContent(/мс/);
    const inspector = screen.getByRole("region", { name: "Выбранный участок" });
    expect(inspector).toHaveTextContent("84,92 мс");
    expect(within(inspector).getByRole("heading")).toHaveTextContent(/Utils.*Velocity.*GTNH/);
    fireEvent.click(screen.getByRole("button", { name: "Порт 26012 Работает" }));
    expect(graph.querySelector(".network-link-reading")).toHaveTextContent("6 мс");
    fireEvent.click(within(graph).getByRole("button", { name: /Пинг.*6 мс/ }));
    expect(screen.getByLabelText("Адрес")).toHaveTextContent("route=old-gtnh&link=outside-edge");
    expect(screen.getByRole("region", { name: "Выбранный участок" })).not.toHaveTextContent("84,92 мс");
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
    const group = nav.getByRole("button", { name: /Мониторинг.*Сбой/ });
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
    const monitoring = nav.getByRole("button", { name: /Мониторинг.*Сбой/ });
    expect(monitoring).toHaveAttribute("aria-current", "true");
    expect(screen.getByLabelText("Адрес")).toHaveTextContent("route=plan&link=ssh");
    const variants = within(screen.getByRole("group", { name: "Варианты маршрута" }));
    const plan = variants.getByRole("button", { name: /Plan.*Сбой/ });
    expect(plan).toHaveAttribute("aria-pressed", "true");
    expect(within(plan).getByText("Сбой")).toBeVisible();
    expect(screen.getByText("HTTP 403")).toBeVisible();
    fireEvent.click(nav.getByRole("button", { name: /Сайт.*Проверено 1 из 2/ }));
    expect(variants.getAllByRole("button")).toHaveLength(2);
    expect(variants.getByRole("button", { name: /Портал.*Работает/ })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(variants.getByRole("button", { name: /Голосования.*Без проверки/ }));
    expect(screen.getByText(/Рейтинги.*Проверено 1 из 2/)).toBeVisible();
    const diagram = screen.getByRole("group", { name: "Схема маршрута Голосования" });
    expect(diagram.querySelector(".network-link-reading")).toHaveAttribute("data-state", "ok");
    expect(within(diagram).getByRole("button", { name: /Голоса.*Без проверки/ })).toHaveAttribute("data-state", "unknown");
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
    const arrow = graph.getByRole("button", { name: /Пинг.*Сбой.*Потери.*100%/ });
    expect(arrow).not.toHaveTextContent("0 мс");
    expect(arrow).toHaveTextContent("Сбой");
  });

  it("shows both phases of the same Spawn request, without adding the Utils ping", async () => {
    const detail = "Подключение и статус — 52,86 мс. Пинг Minecraft (RTT) — 25,41 мс.";
    load.mockResolvedValueOnce({ ...snapshot, links: [entry, { ...game, rtt_ms: 78.27, detail }, tunnel] });
    open("&route=game-route&link=game");
    const panel = await screen.findByRole("region", { name: "Выбранный участок" });
    expect(within(panel).getByText(detail)).toBeVisible();
    expect(panel).toHaveTextContent("Пинг от Utils сюда не входит");
    expect(panel).toHaveTextContent("78,27 мс");
    expect(panel).not.toHaveTextContent("5,2 мс");
  });

  it("hides old Minecraft phases when an open tab stops receiving fresh samples", async () => {
    const old = { ...game, detail: "Подключение и статус — 52,86 мс.", observed_at: at(-180) };
    load.mockResolvedValueOnce({ ...snapshot, links: [entry, old, tunnel] });
    open("&route=game-route&link=game");
    const panel = await screen.findByRole("region", { name: "Выбранный участок" });
    expect(panel).toHaveTextContent("Данные устарели");
    expect(panel).not.toHaveTextContent("52,86 мс");
  });

  it("restores deep links and separates Minecraft replies and service status from packet loss", async () => {
    open("&route=game-route&link=game");
    const inspector = await screen.findByRole("region", { name: "Выбранный участок" });
    expect(inspector).toHaveTextContent("Весь запрос Minecraft");
    expect(inspector).toHaveTextContent("75,1 мс");
    expect(inspector).not.toHaveTextContent(/Потери|Ответов/);
    const diagram = screen.getByRole("group", { name: "Схема маршрута Игра" });
    fireEvent.click(within(diagram).getByRole("button", { name: /HAProxy/ }));
    expect(screen.getByLabelText("Адрес")).toHaveTextContent("?view=topology&route=game-route&link=uplink");
    expect(screen.getByText("Пинг ICMP (RTT)")).toBeVisible();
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
