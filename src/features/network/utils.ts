import type { NetworkDoctorNode } from "./types";

const STALE_AFTER_MS = 45_000;
const OFFLINE_AFTER_MS = 120_000;
const relative = new Intl.RelativeTimeFormat("ru", { numeric: "always" });

export function lastSeenTime(value: string | null): number | null {
  if (!value || value.startsWith("0001-01-01")) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

export function nodeStatus({ node, issues }: NetworkDoctorNode, now: number) {
  if (node.disabled) return "disabled";
  if (issues.some((issue) => issue.code === "offline")) return "offline";
  const seen = lastSeenTime(node.last_seen);
  if (seen === null) return "unknown";
  const age = now - seen;
  if (age > OFFLINE_AFTER_MS) return "offline";
  if (age > STALE_AFTER_MS || issues.some((issue) => issue.code === "stale")) return "stale";
  return "online";
}

export function lastSeenLabel(seen: number, now: number): string {
  const seconds = Math.max(0, Math.floor((now - seen) / 1_000));
  if (seconds < 2) return "только что";
  if (seconds < 60) return relative.format(-seconds, "second");
  if (seconds < 3_600) return relative.format(-Math.floor(seconds / 60), "minute");
  if (seconds < 86_400) return relative.format(-Math.floor(seconds / 3_600), "hour");
  return relative.format(-Math.floor(seconds / 86_400), "day");
}

function physicalHostname(value: string) {
  const host = value?.trim().toLowerCase().replace(/\.$/, "");
  if (!host || host === "0.0.0.0" || host.startsWith("127.")) return null;
  if (["::", "::1", "[::1]", "ip6-localhost", "ip6-loopback"].includes(host)) return null;
  if (/^localhost[46]?(\.|$)/.test(host) || host.endsWith(".localhost")) return null;
  return host;
}

export function nodeGroups(entries: NetworkDoctorNode[]): NetworkDoctorNode[][] {
  const active = entries.filter(({ node }) => !node.disabled);
  const byId = new Map(active.map((entry) => [entry.node.id, entry]));
  const rootAgents = new Map<string, NetworkDoctorNode>();
  const paired = new Set<string>();
  for (const entry of active) {
    const { id, hostname } = entry.node;
    if (!id.endsWith("-root")) continue;
    const baseId = id.slice(0, -"-root".length);
    const base = byId.get(baseId);
    if (!base || baseId.endsWith("-root")) continue;
    const host = physicalHostname(hostname);
    if (!host || host !== physicalHostname(base.node.hostname)) continue;
    rootAgents.set(baseId, entry);
    paired.add(id);
  }
  return active.filter(({ node }) => !paired.has(node.id)).map((entry) => {
    const root = rootAgents.get(entry.node.id);
    return root ? [entry, root] : [entry];
  });
}

export function groupStatus(statuses: ReturnType<typeof nodeStatus>[]) {
  if (statuses.every((status) => status === statuses[0])) return statuses[0];
  if (statuses.includes("online")) return "partial";
  if (statuses.includes("stale")) return "stale";
  return statuses.includes("offline") ? "offline" : "unknown";
}

export function nodeNotes({ node, issues }: NetworkDoctorNode, agent = "агента"): string {
  const codes = new Set(issues.map((issue) => issue.code));
  const notes: string[] = [];
  if (codes.has("revision_mismatch") && codes.has("helpers_mismatch")) {
    notes.push(`Обновите сборку и служебные модули ${agent} до версии шлюза.`);
  } else if (codes.has("revision_mismatch")) {
    notes.push(`Версия ${agent} отличается от версии шлюза. Обновите агент.`);
  } else if (codes.has("helpers_mismatch")) {
    notes.push(`Обновите служебные модули ${agent} до версии шлюза.`);
  }
  if (codes.has("protocol_mismatch")) notes.push(`Версия подключения ${agent} отличается от версии шлюза.`);
  if (!node.diagnostics || codes.has("diagnostics_unavailable")) {
    if (lastSeenTime(node.last_seen) !== null) notes.push(`Нет данных о сборке ${agent}.`);
  } else {
    if (codes.has("node_build_unverified")) notes.push(`Сборка ${agent} не подтверждена.`);
    if (codes.has("fingerprint_unavailable")) notes.push(`Недостаточно данных для сверки файлов ${agent}.`);
    if (codes.has("helpers_unverified")) notes.push(`Нет данных о версии служебных модулей ${agent}.`);
  }
  return notes.join(" ");
}
