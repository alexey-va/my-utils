import type { NetworkTopology, TopologyLink, TopologyNode, TopologyRoute } from "./types";
import { lastSeenTime } from "./utils";

export const stateLabel = {
  ok: "В норме",
  degraded: "Предупреждение",
  down: "Нет ответа",
  stale: "Данные устарели",
  unknown: "Нет данных",
};

const numberFormat = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });

export function metric(value: number | null, unit: string) {
  if (value === null || !Number.isFinite(value)) return "—";
  return (value > 0 && value < 0.01 ? "<0,01" : numberFormat.format(value)) + unit;
}

export function linkState(link: TopologyLink, now: number): TopologyLink["state"] {
  if (link.state === "stale") return "stale";
  const at = lastSeenTime(link.observed_at);
  if (link.state === "unknown" || at === null) return "unknown";
  return now - at > 90_000 ? "stale" : link.state;
}

export function isIcmp(link: TopologyLink) {
  return link.sent > 0 || link.loss_pct !== null || /^ICMP\b/i.test(link.probe);
}

export type Hop = { node: TopologyNode; link?: TopologyLink };
export type Route = TopologyRoute & { hops: Hop[] };

// Only adjacent steps belong to the route. Two paths may share a service but reach it through different links.
export function networkRoutes(data: NetworkTopology, now: number): Route[] {
  const nodes = new Map(data.nodes.map((node) => [node.id, node]));
  const links = data.links.map((link) => ({ ...link, state: linkState(link, now) }));
  return data.routes.flatMap((route) => {
    if (route.steps.length < 2) return [];
    const hops: Hop[] = [];
    for (const [index, id] of route.steps.entries()) {
      const node = nodes.get(id);
      if (!node) return [];
      const link = links.find((link) => link.from === route.steps[index - 1] && link.to === id);
      hops.push({ node, link });
    }
    return [{ ...route, hops }];
  });
}

export function routeState(route: Route) {
  const states = route.hops.slice(1).map((hop) => hop.link?.state ?? "unknown");
  return (["down", "degraded", "stale", "unknown", "ok"] as const).find((state) => states.includes(state)) ?? "unknown";
}

export function selectHop(route: Route, linkId: string | null, preferDestination = false) {
  const hops = route.hops.slice(1);
  return hops.find((hop) => hop.link?.id === linkId)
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
