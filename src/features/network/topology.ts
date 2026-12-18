import type { NetworkTopology, TopologyLink, TopologyNode, TopologyRoute } from "./types";
import { lastSeenTime } from "./utils";

export const stateLabel = {
  ok: "В норме",
  degraded: "Предупреждение",
  down: "Сбой",
  stale: "Данные устарели",
  partial: "Проверено частично",
  unknown: "Нет данных",
};

const numberFormat = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });

// Plan rate-limits identical requests. Its health check runs once every three minutes.
export const planHealthId = "plan-link-plan-health";
export const snapshotMaxAgeMs = 90_000;

const voteHandler = "vote-ingress-proxyarc";

export function isVoteCheck(link: TopologyLink) {
  return link.id === "nginx-vote-ingress" || link.id === voteHandler;
}

export function retiredRoute(id: string | null) {
  return id === "end" || id === "etd";
}

export function metric(value: number | null, unit: string) {
  if (value === null || !Number.isFinite(value)) return "—";
  return (value > 0 && value < 0.01 ? "<0,01" : numberFormat.format(value)) + unit;
}

export function linkState(link: TopologyLink, now: number, freshSnapshot = false): TopologyLink["state"] {
  if (link.state === "stale") return "stale";
  const at = lastSeenTime(link.observed_at);
  if (link.state === "unknown" || at === null) return "unknown";
  const maxAge = freshSnapshot && link.id === planHealthId ? 240_000 : snapshotMaxAgeMs;
  return now - at > maxAge ? "stale" : link.state;
}

export function isIcmp(link: TopologyLink) {
  return link.sent > 0 || link.loss_pct !== null || /^ICMP\b/i.test(link.probe);
}

export type Hop = { node: TopologyNode; link?: TopologyLink; network?: TopologyLink; coveredBy?: TopologyLink };

// A TCP reading belongs to a specific SSH service. Never substitute the WireGuard overview.
export function isSSH(link: TopologyLink) {
  return link.probe === "TCP · SSH";
}

export function arrowReading(hop: Hop) {
  return hop.network ?? (hop.link && (isIcmp(hop.link) || isSSH(hop.link)) ? hop.link : undefined);
}

export type Route = TopologyRoute & { hops: Hop[] };

// Only adjacent steps belong to the route. Two paths may share a service but reach it through different links.
export function networkRoutes(data: NetworkTopology, now: number): Route[] {
  const nodes = new Map(data.nodes.map((node) => [node.id, node]));
  const observed = lastSeenTime(data.observed_at);
  const fresh = observed !== null && now - Math.min(observed, Date.parse(data.generated_at)) <= snapshotMaxAgeMs;
  const links = data.links.map((link) => ({ ...link, state: linkState(link, now, fresh) }));
  const byId = new Map(links.map((link) => [link.id, link]));
  // Only reuse a measurement for the same endpoints, direction and transport.
  function transport(source: TopologyNode | undefined, target: TopologyNode, link?: TopologyLink) {
    if (!source || !link || isIcmp(link) || isSSH(link) || source.host === target.host) return;
    if (source.kind === "tunnel") {
      const host = target.host === "Gercena" ? "host-gercena" : target.host === "Яндекс" ? "host-velocity" : undefined;
      const ssh = host && byId.get(source.id + "-" + host);
      if (ssh && isSSH(ssh) && !isIcmp(ssh)) return ssh;
    }
    const wireGuard = source.id === "bridge" && target.host === "Utils" ? byId.get("bridge-host-utils")
      : (link.id === "prom-export" || link.id === voteHandler) ? byId.get("host-utils-host-velocity") : undefined;
    if (wireGuard && isIcmp(wireGuard) && wireGuard.probe.includes("WireGuard")) return wireGuard;
    // The port probe validates the public IP against the main entrance before connecting.
    if (["outside-old-gtnh", "outside-old-tfg"].includes(link.id) && link.state === "ok") {
      const publicPing = byId.get("outside-edge");
      if (publicPing && isIcmp(publicPing)) return publicPing;
    }
  }
  return data.routes.flatMap((route) => {
    if (retiredRoute(route.id) || route.steps.length < 2) return [];
    const hops: Hop[] = [];
    for (const [index, id] of route.steps.entries()) {
      const node = nodes.get(id);
      if (!node) return [];
      const link = links.find((link) => link.from === route.steps[index - 1] && link.to === id);
      const previous = hops.at(-1);
      const source = previous?.node;
      // The explicit Minecraft port already checks the following local handoff.
      // Keep that node and its saved link, but count the actual probe only once.
      const coveredBy = link?.state === "unknown" && link.probe === "Проверяется вместе с явным портом"
        && previous?.link?.from === "outside" && previous.link.probe.startsWith("Minecraft")
        ? previous.link : undefined;
      const network = transport(source, node, link);
      hops.push({ node, link, network, coveredBy });
    }
    return [{ ...route, label: route.id === "plan" ? "Plan" : route.label, hops }];
  });
}

export function routeChecks(route: Route) {
  return route.hops.slice(1).flatMap(({ link, network, coveredBy }) =>
    [...(coveredBy ? [] : [link]), ...(network ? [network] : [])]);
}

export function routeState(...routes: Route[]): keyof typeof stateLabel {
  const states = routes.flatMap(routeChecks).map((check) => check?.state ?? "unknown");
  const problem = (["down", "degraded", "stale"] as const).find((state) => states.includes(state));
  if (problem) return problem;
  if (!states.includes("ok")) return "unknown";
  return states.includes("unknown") ? "partial" : "ok";
}

export function routeStatus(routes: Route[]) {
  const state = routeState(...routes);
  const checks = routes.flatMap(routeChecks);
  if (state === "ok") return "Работает";
  if (state === "degraded" && checks.some((check) =>
    check?.state === "degraded" && (check.loss_pct ?? 0) > 0)) return "Есть потери";
  if (state === "degraded" && checks.some((check) =>
    check?.state === "degraded" && (check.rtt_ms ?? 0) > (isIcmp(check) || isSSH(check) ? 100 : 500))) return "Долгий ответ";
  if (state === "partial" || state === "unknown") {
    const pending = checks.filter((check) => !check || check.state === "unknown");
    if (pending.some((check) => !check?.probe.startsWith("Без "))) return "Нет данных";
    if (routes.length > 1) {
      const complete = routes.filter((route) => routeState(route) === "ok").length;
      if (complete) return `Проверено ${complete} из ${routes.length}`;
    }
    return "Без проверки";
  }
  return stateLabel[state];
}

// Preserve each check and its deep link, including the two explicit game ports.
const sections = [
  { label: "GTNH", ids: ["gtnh", "old-gtnh"] },
  { label: "TFG", ids: ["tfg", "old-tfg"] },
  { label: "Базы данных", ids: ["sql", "redis"] },
  { label: "Сайт", ids: ["portal", "votes"] },
  { label: "Мониторинг", ids: ["metrics", "scrape", "logs", "plan"] },
];

export function routeGroups(routes: Route[]) {
  const groups = new Map<string, { label: string; routes: Route[] }>();
  for (const route of routes) {
    const section = sections.find(({ ids }) => ids.includes(route.id));
    const key = section?.ids[0] ?? route.id;
    if (groups.has(key)) continue;
    const items = section?.ids.flatMap((id) => routes.filter((item) => item.id === id)) ?? [route];
    groups.set(key, { label: section?.label ?? route.label, routes: items });
  }
  return Array.from(groups.values(), (group) => {
    // Surface a broken secondary check before a healthy primary or an unmonitored step.
    const target = group.routes.find((route) => routeState(route) === "down")
      ?? group.routes.find((route) => routeState(route) === "degraded")
      ?? group.routes.find((route) => routeState(route) === "stale")
      ?? group.routes.find((route) => routeStatus([route]) === "Нет данных")
      ?? group.routes[0];
    return { ...group, target };
  });
}

export function selectHop(route: Route, linkId: string | null, preferDestination = false) {
  const hops = route.hops.slice(1);
  const checks = hops.flatMap((hop) => hop.network ? [hop, { ...hop, link: hop.network }] : [hop]);
  // Old vote bookmarks selected either the unmeasured ingress or its WireGuard arrow.
  const currentId = route.id === "votes" && linkId === "nginx-votes" ? "nginx-vote-ingress"
    : route.id === "votes" && linkId === "votes-proxyarc" ? "host-utils-host-velocity" : undefined;
  const requested = checks.find((hop) => hop.link?.id === linkId)
    ?? (currentId ? checks.find((hop) => hop.link?.id === currentId) : undefined);
  return (requested?.coveredBy ? hops.find((hop) => hop.link === requested.coveredBy) : requested)
    ?? (linkId === "host-velocity-host-gercena" ? checks.find((hop) => hop.link && isSSH(hop.link)) : undefined)
    ?? (linkId === "plan-link-plan-login" ? hops.find((hop) => hop.link?.id === planHealthId) : undefined)
    ?? checks.find((hop) => hop.link?.state === "down")
    ?? checks.find((hop) => hop.link?.state === "degraded")
    ?? checks.find((hop) => hop.link?.state === "stale")
    ?? checks.find((hop) => !hop.coveredBy && hop.link?.state === "unknown" && !hop.link.probe.startsWith("Без "))
    ?? (preferDestination ? hops.at(-1) : undefined)
    ?? hops.find((hop) => hop.link && isIcmp(hop.link))
    ?? hops.find((hop) => hop.link?.rtt_ms != null)
    ?? hops.find((hop) => hop.link)
    ?? hops[0];
}

export type Branch = Hop & {
  key: string;
  routes: Route[];
  children: Branch[];
  row: number;
  column: number;
};

// Merge shared prefixes, reserving one row per leaf. Each branch owns a contiguous range of rows.
export function routeTree(routes: Route[]) {
  const branches: Branch[] = [];
  const roots: Branch[] = [];
  for (const route of routes) {
    let siblings = roots;
    route.hops.forEach((hop, column) => {
      let branch = siblings.find((item) => item.node.id === hop.node.id);
      if (!branch) {
        branch = { ...hop, key: JSON.stringify(route.steps.slice(0, column + 1)), routes: [], children: [], row: 0, column };
        siblings.push(branch);
        branches.push(branch);
      }
      branch.routes.push(route);
      siblings = branch.children;
    });
  }
  const columns = Math.max(...routes.map((route) => route.hops.length));
  let rows = 0;
  function place(branch: Branch) {
    const start = rows;
    if (branch.children.length) branch.children.forEach(place);
    else {
      branch.column = columns - 1;
      rows++;
    }
    branch.row = (start + rows - 1) / 2;
  }
  roots.forEach(place);
  return { branches, rows, columns };
}
