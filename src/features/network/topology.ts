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

export type Hop = { node: TopologyNode; link?: TopologyLink; network?: TopologyLink };

// An SSH service check and an ICMP sample over WireGuard describe different paths.
export function arrowReading(hop: Hop) {
  return hop.network ?? (hop.link && isIcmp(hop.link) ? hop.link : undefined);
}

export type Route = TopologyRoute & { hops: Hop[] };

// Only adjacent steps belong to the route. Two paths may share a service but reach it through different links.
export function networkRoutes(data: NetworkTopology, now: number): Route[] {
  const nodes = new Map(data.nodes.map((node) => [node.id, node]));
  const observed = lastSeenTime(data.observed_at);
  const fresh = observed !== null && now - Math.min(observed, Date.parse(data.generated_at)) <= snapshotMaxAgeMs;
  const links = data.links.map((link) => ({ ...link, state: linkState(link, now, fresh) }));
  const overview = data.routes.find((route) => route.id === "nodes");
  const backbone = overview && overview.steps.every((id) => nodes.has(id))
    ? links.find((link) => link.from === "host-velocity" && link.to === "host-gercena"
      && overview.steps[overview.steps.indexOf(link.to) - 1] === link.from
      && isIcmp(link) && link.probe.includes("WireGuard"))
    : undefined;
  return data.routes.flatMap((route) => {
    if (route.steps.length < 2) return [];
    const hops: Hop[] = [];
    for (const [index, id] of route.steps.entries()) {
      const node = nodes.get(id);
      if (!node) return [];
      const link = links.find((link) => link.from === route.steps[index - 1] && link.to === id);
      const source = hops.at(-1)?.node;
      const network = link && !isIcmp(link) && source?.host === "Яндекс" && node.host === "Gercena"
        ? backbone : undefined;
      hops.push({ node, link, network });
    }
    return [{ ...route, label: route.id === "plan" ? "Plan" : route.label, hops }];
  });
}

export function routeState(...routes: Route[]): keyof typeof stateLabel {
  const states = routes.flatMap((route) => route.hops.slice(1).map((hop) => hop.link?.state ?? "unknown"));
  const problem = (["down", "degraded", "stale"] as const).find((state) => states.includes(state));
  if (problem) return problem;
  if (!states.includes("ok")) return "unknown";
  return states.includes("unknown") ? "partial" : "ok";
}

// Preserve each check and its deep link, including the two explicit game ports.
const sections = [
  { label: "GTNH", ids: ["gtnh", "old-gtnh"] },
  { label: "TFG", ids: ["tfg", "old-tfg"] },
  { label: "Другие миры", ids: ["end", "etd"] },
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
      ?? group.routes[0];
    return { ...group, target, state: routeState(...group.routes) };
  });
}

export function selectHop(route: Route, linkId: string | null, preferDestination = false) {
  const hops = route.hops.slice(1);
  return hops.find((hop) => hop.link?.id === linkId)
    ?? (linkId === "plan-link-plan-login" ? hops.find((hop) => hop.link?.id === planHealthId) : undefined)
    ?? hops.find((hop) => hop.link?.state === "down")
    ?? hops.find((hop) => hop.link?.state === "degraded")
    ?? hops.find((hop) => hop.link?.state === "stale")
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
