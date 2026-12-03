import type { WireGuardRelay } from "./types";

type HealthLine = { label: string; tone: "online" | "idle" | "syncing" | "warning" | "error" };

// The agent reports every 15 seconds. The API expires a check after 45 seconds
// and declares a relay offline after two minutes without a heartbeat.
const CHECK_MAX_AGE_MS = 45_000;
const HEARTBEAT_MAX_AGE_MS = 120_000;

export function relativeTime(value: string | null, now = Date.now()): string {
  if (!value) return "данных ещё нет";
  const seconds = Math.max(0, Math.round((now - new Date(value).getTime()) / 1000));
  if (seconds < 10) return "только что";
  if (seconds < 60) return `${seconds} сек. назад`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} мин. назад`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} ч. назад`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} дн. назад`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months} мес. назад`;
  const years = Math.floor(days / 365);
  return `${years} г. назад`;
}

export function relayHealth(relay: WireGuardRelay): HealthLine {
  switch (relay.status) {
    case "READY": return { label: "VPN работает", tone: "online" };
    case "DEGRADED":
      return relay.exitHealth?.activeExit === "secondary"
        ? { label: "VPN работает через резерв", tone: "warning" }
        : { label: "VPN работает с ограничениями", tone: "warning" };
    case "DOWN": return { label: "VPN не работает", tone: "error" };
    case "SYNCING": return { label: "VPN синхронизируется", tone: "syncing" };
    case "STALE": return { label: "VPN: агент не отвечает", tone: "error" };
    default: return { label: "VPN ждёт агента", tone: "idle" };
  }
}

export function routingHealth(relay: WireGuardRelay, now = Date.now()): HealthLine {
  if (relay.status === "STALE") return { label: "Маршрутизация недоступна", tone: "error" };
  if (relay.routingHealthy === false) return { label: "Маршрутизация не работает", tone: "error" };
  if (!relay.routingCheckedAt || now - new Date(relay.routingCheckedAt).getTime() > CHECK_MAX_AGE_MS) {
    return { label: "Маршрутизация недоступна", tone: "error" };
  }
  if (relay.routingHealthy !== true) return { label: "Маршрутизация настраивается", tone: "syncing" };
  if (relay.routingMode === "RU_DIRECT_AWG_DEFAULT") {
    return { label: "Маршрутизация работает", tone: "online" };
  }
  return { label: "Маршрутизация по странам выключена", tone: "idle" };
}

function isFreshReport(value: string | null, now: number, maxAge = CHECK_MAX_AGE_MS): boolean {
  const age = value ? now - Date.parse(value) : NaN;
  return age >= -5_000 && age <= maxAge;
}

function expiredCheck(name: string, value: string | null, now: number): HealthLine {
  const label = value && Date.parse(value) < now
    ? `Проверка ${name} устарела · ${relativeTime(value, now)}`
    : `Нет свежей проверки ${name}`;
  return { label, tone: "warning" };
}

export function mobileRelayHealth(relay: WireGuardRelay, now: number, loadFailure: string | null): HealthLine[] {
  const lines: HealthLine[] = [];
  if (loadFailure) lines.push({ label: loadFailure, tone: "error" });
  if (!relay.lastSeenAt || relay.status === "WAITING_FOR_AGENT") {
    return [...lines, { label: "VPN ждёт агента", tone: "idle" }];
  }
  const lastSeen: HealthLine = { label: `Последний ответ агента ${relativeTime(relay.lastSeenAt, now)}`, tone: "idle" };
  if (relay.status === "STALE" || !isFreshReport(relay.lastSeenAt, now, HEARTBEAT_MAX_AGE_MS)) {
    if (!loadFailure) lines.push({ label: "Агент VPN не отвечает", tone: "error" });
    return [...lines, lastSeen];
  }

  const exits = relay.exitHealth && isFreshReport(relay.exitHealth.checkedAt, now) ? relay.exitHealth : null;
  if (relay.status === "DOWN" || exits?.overallStatus === "DOWN") {
    lines.push({ label: "VPN не работает", tone: "error" });
  }
  if (exits?.activeExit === "secondary") {
    lines.push({
      label: exits.exits.secondary.healthy ? "VPN через резервный выход" : "Выбран резервный выход",
      tone: "warning",
    });
  }
  if (relay.status === "SYNCING") lines.push(relayHealth(relay));

  if (!isFreshReport(relay.routingCheckedAt, now)) {
    lines.push(expiredCheck("маршрутизации", relay.routingCheckedAt, now));
  } else if (relay.routingHealthy !== true) {
    lines.push(routingHealth(relay, now));
  }
  if (!exits) {
    lines.push(expiredCheck("выходов", relay.exitHealth?.checkedAt ?? null, now));
  } else {
    if (!exits.exits.primary.healthy && !exits.exits.secondary.healthy) {
      lines.push({ label: "Оба выхода недоступны", tone: "error" });
    } else {
      if (!exits.exits.primary.healthy) {
        lines.push({ label: "Основной выход недоступен", tone: exits.activeExit === "primary" ? "error" : "warning" });
      }
      if (!exits.exits.secondary.healthy) {
        lines.push({ label: "Резервный выход недоступен", tone: exits.activeExit === "secondary" ? "error" : "warning" });
      }
      if (!exits.activeExit) lines.push({ label: "Активный выход не определён", tone: "error" });
    }
  }

  const quality = relay.routeQuality;
  if (quality) {
    if (isFreshReport(quality.measuredAt, now)) {
      for (const [route, probe] of [["внутреннем", quality.direct], ["внешнем", quality.veesp]] as const) {
        const loss = probe.packetLossPercent;
        if (loss > 0) {
          const percent = loss < 0.1 ? "<0,1" : loss.toLocaleString("ru-RU", { maximumFractionDigits: 1 });
          lines.push({ label: `Потери на ${route} маршруте ${percent}%`, tone: loss >= 10 ? "error" : "warning" });
        }
      }
    } else {
      lines.push(expiredCheck("потерь", quality.measuredAt, now));
    }
  }

  if (loadFailure) lines.push(lastSeen);
  if (lines.length > 0) return lines;
  if (relay.status === "DEGRADED" || exits?.overallStatus === "DEGRADED") {
    return [{ label: "VPN работает с ограничениями", tone: "warning" }];
  }
  return [{ label: "VPN работает · основной выход", tone: "online" }];
}
