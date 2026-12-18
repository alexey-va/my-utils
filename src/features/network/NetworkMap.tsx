import { ArrowRightOutlined, ReloadOutlined, RightOutlined } from "@ant-design/icons";
import { Alert, Button, Empty, Select, Skeleton } from "antd";
import { useLayoutEffect, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import AppPanel from "../../shared/components/AppPanel";
import NetworkDiagram from "./NetworkDiagram";
import ProbeHistory from "./ProbeHistory";
import { useTopology } from "./useTopology";
import { lastSeenLabel, lastSeenTime } from "./utils";
import {
  isIcmp, metric, networkRoutes, planHealthId, routeGroups, routeState, selectHop, snapshotMaxAgeMs, stateLabel,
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

function RouteLabel({ state, label }: { state: keyof typeof stateLabel; label: string }) {
  return <span className="network-route-label" data-state={state}>
    <span className="network-signal" role="img" aria-label={stateLabel[state]} />
    {label}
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
  const rttLabel = icmp ? "Пинг ICMP" : /^Minecraft\b/.test(link.probe) ? "Отклик Minecraft" : "Время ответа";
  return (
    <div className="network-readings">
      <div>
        <div className="network-readings__value">
          <span>{rttLabel}</span><strong>{metric(fresh && link.state !== "down" ? link.rtt_ms : null, " мс")}</strong>
        </div>
        <ProbeHistory {...history} field="rtt_ms" label={`${icmp ? "Пинг" : "Отклик"} за ${window}`} />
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

function Inspector({ route, selected, data, now, showNetwork }: {
  route: Route; selected: Hop; data: NetworkTopology; now: number; showNetwork: boolean;
}) {
  const { link, node } = selected;
  const source = route.hops[route.hops.indexOf(selected) - 1].node;
  if (!link) return <p className="network-inspector">Нет сведений об участке {source.label} → {node.label}.</p>;
  return (
    <section className="network-inspector" aria-label="Выбранный участок">
      <div className="network-inspector__text">
        <h3>{source.label}<ArrowRightOutlined aria-label="до" />{node.label}</h3>
        <div className="network-inspector__meta" data-state={link.state}>
          <span><span className="network-signal" />{stateLabel[link.state]}</span>
          {link.observed_at && <MeasuredAt value={link.observed_at} now={now} />}
          {link.sent > 0 && <span>Ответов {link.received} из {link.sent}</span>}
        </div>
        {showNetwork && <p className="network-inspector__probe">
          Пинг и потери относятся к WireGuard. Игровые серверы и базы данных подключены по SSH.
          Нажмите на карточку сервера, чтобы посмотреть результат его проверки.
        </p>}
        {link.detail && <p className="network-inspector__probe">{link.detail}</p>}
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
  const checked = active?.hops.filter((hop) => hop.link?.state === "ok").length;
  const linkId = params.get("link");
  const overview = active?.hops.some((hop) => hop.network?.id === linkId)
    ? routes.find((route) => route.id === "nodes") : undefined;
  const selected = active && selectHop(overview ?? active, linkId, params.get("route") === active.id);
  const fromHere = active?.steps[0] === "outside"
    ? routes.filter((route) => route.steps[0] === active.steps[0]) : [active];
  const family = fromHere.length > 8 ? fromHere.filter((route) => route.steps[1] === active.steps[1]) : fromHere;
  const routeList = useRef<HTMLDivElement>(null);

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
                  title={group.routes.map((route) => route.label + " · " + stateLabel[routeState(route)]).join("\n")}
                  onClick={() => select(group.target)}>
                  <RouteLabel state={group.state} label={group.label} />{current === group && <RightOutlined aria-hidden />}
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
                  value: group.routes[0].id, label: <RouteLabel state={group.state} label={group.label} />,
                }))} />
              <span className="network-map__address">
                {active.detail}
                {routeState(active) === "partial" && <> · Проверено {checked} из {active.hops.length - 1} участков</>}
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
                  <RouteLabel state={routeState(route)} label={route.id === "tfg" || route.id === "gtnh" ? "По домену" : route.label} />
                </button>
              ))}
            </div>}
            <NetworkDiagram routes={family} active={active} selected={selected} onSelect={select} />
            <Inspector key={selected.link?.id} route={overview ?? active} selected={selected} data={data} now={now}
              showNetwork={!!overview} />
          </div>
        </div>}
      </AppPanel>}
    </>
  );
}
