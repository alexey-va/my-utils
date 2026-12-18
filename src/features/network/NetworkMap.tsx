import { ArrowRightOutlined, ReloadOutlined } from "@ant-design/icons";
import { Alert, Button, Empty, Select, Skeleton } from "antd";
import { useEffect, useLayoutEffect, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import AppPanel from "../../shared/components/AppPanel";
import NetworkDiagram from "./NetworkDiagram";
import ProbeHistory from "./ProbeHistory";
import { useTopology } from "./useTopology";
import { lastSeenLabel, lastSeenTime } from "./utils";
import {
  isIcmp, isSSH, isVoteCheck, metric, networkRoutes, planHealthId, retiredRoute, routeChecks, routeGroups, routeState, routeStatus, selectHop, snapshotMaxAgeMs, stateLabel,
  type Hop, type Route,
} from "./topology";
import type { NetworkTopology, TopologyLink } from "./types";
import "./topology.css";

function MeasuredAt({ value, now }: { value: string | null; now: number }) {
  const at = lastSeenTime(value);
  if (at === null) return <>Нет замеров</>;
  const date = new Date(at);
  return (
    <time dateTime={value ?? undefined} title={date.toLocaleString("ru-RU")}>
      {now - at > snapshotMaxAgeMs ? lastSeenLabel(at, now) : date.toLocaleTimeString("ru-RU")}
    </time>
  );
}

function RouteLabel({ routes, label }: { routes: Route[]; label: string }) {
  return <span className="network-route-label" data-state={routeState(...routes)}>
    <span>{label}</span>{" "}
    <span className="network-route-status">{routeStatus(routes)}</span>
  </span>;
}

function Readings({ link, data }: { link: TopologyLink; data: NetworkTopology }) {
  const icmp = isIcmp(link);
  const window = metric(data.window_seconds / 60, " мин");
  const history = {
    samples: link.history ?? [],
    end: Date.parse(data.generated_at),
    windowSeconds: data.window_seconds,
    interval: link.id === planHealthId ? 180 : data.interval_seconds,
  };
  const fresh = link.state !== "unknown" && link.state !== "stale";
  const hasRtt = link.history?.some((point) => point.rtt_ms !== null);
  const hasLoss = link.history?.some((point) => point.loss_pct !== null);
  if (!icmp && !hasRtt && link.rtt_ms === null) return null;
  const rttLabel = icmp ? "Пинг ICMP (RTT)" : isSSH(link) ? "Пинг SSH (RTT)"
    : isVoteCheck(link) ? "Макс. отклик" : link.probe.startsWith("Minecraft") ? "Весь запрос Minecraft" : "Весь запрос";
  return (
    <div className="network-readings">
      <div>
        <div className="network-readings__value">
          <span>{rttLabel}</span><strong>{metric(fresh && link.state !== "down" ? link.rtt_ms : null, " мс")}</strong>
        </div>
        <ProbeHistory {...history} field="rtt_ms" label={`${icmp || isSSH(link) ? "RTT" : "Отклик"} за ${window}`} />
        {!hasRtt && <p>Пока нет замеров</p>}
      </div>
      {icmp && <div>
        <div className="network-readings__value">
          <span>Потери за {window}</span><strong>{metric(fresh ? link.loss_pct : null, "%")}</strong>
        </div>
        <ProbeHistory {...history} field="loss_pct" label="Потери по замерам" />
        {!hasLoss && <p>Пока нет замеров потерь</p>}
      </div>}
    </div>
  );
}

// A single application check can span several round trips and process boxes. Show it only in the
// inspector, with the original caller rather than the previous diagram node.
function measurement(link: TopologyLink, source: Hop["node"], node: Hop["node"]) {
  if (isIcmp(link) || isSSH(link)) {
    const host = (item: Hop["node"]) => item.id.startsWith("host-") ? item.label : item.host;
    return { path: [host(source), host(node)], detail: link.detail };
  }
  if (!link.probe.startsWith("Minecraft")) {
    return { path: [link.id === "export-proxyarc" ? "Utils" : source.label, node.label], detail: link.detail };
  }
  if (!link.probe.includes("с Utils")) {
    return {
      path: [source.host, node.label],
      detail: "Яндекс запрашивает статус через SSH, затем ждёт контрольный ответ Minecraft. Пинг от Utils сюда не входит.",
    };
  }
  const gtnh = link.id === "edge-auth" || link.id === "outside-old-gtnh";
  const tfg = link.id === "edge-tfg-link" || link.id === "outside-old-tfg";
  const path = gtnh ? ["Utils", "Velocity", "GTNH"] : tfg ? ["Utils", "HAProxy", "TFG"] : ["Utils", "Velocity"];
  const via = gtnh ? "Velocity запрашивает статус у GTNH через SSH."
    : tfg ? "HAProxy передаёт запрос в TFG через SSH." : "На запрос статуса отвечает сам Velocity.";
  return { path, detail: "Utils запрашивает статус, затем ждёт контрольный ответ Minecraft. " + via + " Пинг со стрелок прибавлять не нужно." };
}

function Inspector({ route, selected, data, now }: {
  route: Route; selected: Hop; data: NetworkTopology; now: number;
}) {
  const { link, node } = selected;
  const source = route.hops[route.hops.findIndex((hop) => hop.node === node) - 1].node;
  if (!link) return <p className="network-inspector">Нет сведений об участке {source.label} → {node.label}.</p>;
  const { path, detail } = measurement(link, source, node);
  const minecraft = link.probe.startsWith("Minecraft");
  const fresh = link.state === "ok" || link.state === "degraded";
  return (
    <section className="network-inspector" aria-label="Выбранный участок">
      <div className="network-inspector__text">
        <h3>{path.map((part, index) => <span key={index}>{index > 0 && <ArrowRightOutlined aria-label="до" />}{part}</span>)}</h3>
        <div className="network-inspector__meta" data-state={link.state}>
          <span>{link.state === "unknown" && link.probe.startsWith("Без ") ? "Без проверки" : stateLabel[link.state]}</span>
          {link.observed_at && <MeasuredAt value={link.observed_at} now={now} />}
          {link.sent > 0 && <span>Ответов {link.received} из {link.sent}</span>}
        </div>
        {minecraft && fresh && link.detail && <p className="network-inspector__probe">{link.detail}</p>}
        {detail && <p className={minecraft ? undefined : "network-inspector__probe"}>{detail}</p>}
        {isIcmp(link) && link.sent > 0 && link.state !== "unknown" && link.state !== "stale" && (
          <p className="network-inspector__loss">
            Точка на 100% означает, что 3 из 3 ICMP-запросов остались без ответа.
            {" "}Итог за {metric(data.window_seconds / 60, " мин")} — доля запросов без ответа ({link.sent - link.received} из {link.sent}).
            {" "}По ICMP нельзя определить потери игровых пакетов.
          </p>
        )}
        <details>
          <summary>Как проверяем</summary>
          <p>{link.probe}</p>
          {minecraft && link.state === "down" && <p>{link.detail}</p>}
          {[source, node].map((item) => <p key={item.id}><strong>{item.label} · {item.host}</strong> {item.detail}</p>)}
        </details>
      </div>
      <Readings link={link} data={data} />
    </section>
  );
}

export default function NetworkMap() {
  const [params, setParams] = useSearchParams();
  const { data, now, loading, error, refresh } = useTopology();
  const routes = data ? networkRoutes(data, now) : [];
  const active = routes.find((route) => route.id === params.get("route")) ?? routes[0];
  const groups = routeGroups(routes);
  const current = groups.find((group) => group.routes.includes(active));
  const checks = active ? routeChecks(active) : [];
  const checked = checks.filter((check) => check?.state === "ok").length;
  const linkId = params.get("link");
  const selected = active && selectHop(active, linkId, params.get("route") === active.id);
  const fromHere = active?.steps[0] === "outside"
    ? routes.filter((route) => route.steps[0] === active.steps[0]) : [active];
  const family = fromHere.length > 8 ? fromHere.filter((route) => route.steps[1] === active.steps[1]) : fromHere;
  const routeList = useRef<HTMLDivElement>(null);

  const activeId = active?.id;
  // Retire old world bookmarks without leaving an invalid selection in the URL.
  useEffect(() => {
    if (!retiredRoute(params.get("route")) || !activeId) return;
    const next = new URLSearchParams(params);
    next.set("route", activeId);
    next.delete("link");
    setParams(next, { replace: true, preventScrollReset: true });
  }, [activeId, params, setParams]);

  useLayoutEffect(() => {
    const list = routeList.current;
    const item = list?.querySelector<HTMLButtonElement>("[aria-current]");
    if (!list || !item) return;
    const delta = item.getBoundingClientRect().top - list.getBoundingClientRect().top;
    if (delta < 0) list.scrollTop += delta;
    const visible = list.clientHeight - 18;
    if (delta + item.offsetHeight > visible) list.scrollTop += delta + item.offsetHeight - visible;
  }, [active?.id]);

  function select(route: Route, link?: TopologyLink) {
    const next = new URLSearchParams(params);
    next.set("route", route.id);
    if (link) next.set("link", link.id);
    else next.delete("link");
    setParams(next, { replace: route === active, preventScrollReset: true });
  }

  return (
    <>
      {error && <Alert showIcon type="warning" message={error}
        description={data ? "На карте остались результаты предыдущего запроса." : undefined}
        action={<Button onClick={refresh} loading={loading}>Повторить</Button>} />}
      {(!error || data) && <AppPanel className="network-panel network-map">
        {!data ? <div className="network-map__loading" role="status" aria-label="Загружаем карту сети">
          <Skeleton active paragraph={{ rows: 5 }} />
        </div> : !active || !current ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Нет маршрутов для отображения">
          <Button icon={<ReloadOutlined />} loading={loading} onClick={refresh}>Обновить</Button>
        </Empty> : <div className="network-map__layout">
          <nav className="network-routes" aria-label="Маршруты">
            <h2>Маршруты <span>{groups.length}</span></h2>
            <div className="network-routes__list" ref={routeList}>
              {groups.map((group) => (
                <button key={group.routes[0].id} type="button" aria-current={current === group ? "true" : undefined}
                  title={group.routes.map((route) => route.label + " · " + routeStatus([route])).join("\n")}
                  onClick={() => select(group.target)}>
                  <RouteLabel routes={group.routes} label={group.label} />
                </button>
              ))}
            </div>
          </nav>
          <div className="network-map__work">
            <header className="network-map__header">
              <h2>{current.label}</h2>
              <Select className="network-map__picker" aria-label="Маршрут" value={current.routes[0].id}
                onChange={(id) => select(groups.find((group) => group.routes[0].id === id)!.target)}
                options={groups.map((group) => ({
                  value: group.routes[0].id, label: <RouteLabel routes={group.routes} label={group.label} />,
                }))} />
              <span className="network-map__address">
                {active.detail}
                {routeState(active) === "partial" && <> · Проверено {checked} из {checks.length}</>}
              </span>
              <span className="network-map__freshness" title={`Обновление каждые ${data.interval_seconds} с`}>
                {data.observed_at && <span>Замер </span>}<MeasuredAt value={data.observed_at} now={now} />
              </span>
              <Button type="text" aria-label="Обновить карту сети" icon={<ReloadOutlined />}
                loading={loading} onClick={refresh} />
            </header>
            {current.routes.length > 1 && <div className="network-subroutes" role="group" aria-label="Варианты маршрута">
              {current.routes.map((route) => (
                <button key={route.id} type="button" aria-pressed={route === active} onClick={() => select(route)}>
                  <RouteLabel routes={[route]} label={route.id === "tfg" || route.id === "gtnh" ? "По домену" : route.label} />
                </button>
              ))}
            </div>}
            <NetworkDiagram routes={family} active={active} selected={selected} onSelect={select} />
            <Inspector key={selected.link?.id} route={active} selected={selected} data={data} now={now} />
          </div>
        </div>}
      </AppPanel>}
    </>
  );
}
