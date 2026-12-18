import {
  ApiOutlined, ApartmentOutlined, CloudServerOutlined, GlobalOutlined,
  LinkOutlined, NodeIndexOutlined,
} from "@ant-design/icons";
import { Popover } from "antd";
import { useLayoutEffect, useRef, useState } from "react";
import type { TopologyLink } from "./types";
import { isIcmp, metric, routeTree, stateLabel, type Branch, type Hop, type Route } from "./topology";

const icons = {
  client: GlobalOutlined,
  edge: ApartmentOutlined,
  proxy: NodeIndexOutlined,
  server: CloudServerOutlined,
  service: ApiOutlined,
  tunnel: LinkOutlined,
};

type Props = {
  routes: Route[];
  active: Route;
  selected: Hop;
  onSelect: (route: Route, link?: TopologyLink) => void;
};

function Reading({ link }: { link: TopologyLink }) {
  const { state, rtt_ms, loss_pct, probe } = link;
  if (state === "stale") return <>Устарело</>;
  if (state === "unknown") return <>{probe === "Без активной пробы" ? "Без пробы" : "Нет данных"}</>;
  if (state === "down") return <>{loss_pct === 100 ? "Потери 100%" : "Нет ответа"}</>;
  if (rtt_ms === null && loss_pct === null) return <>{state === "ok" ? "Работает" : stateLabel[state]}</>;
  return <>{metric(rtt_ms, " мс")}{isIcmp(link) && loss_pct !== null && <> · {metric(loss_pct, "%")}</>}</>;
}

function Point({ node, link, selected, active, onClick }: Hop & {
  selected: boolean;
  active: boolean;
  onClick: () => void;
}) {
  const Icon = icons[node.kind];
  const content = <>
    <span className="network-point__identity"><Icon aria-hidden />{node.host}</span>
    <strong>{node.label}</strong>
    {link && <span className="network-point__reading" data-state={link.state}>
      <span className="network-signal" role="img" aria-label={stateLabel[link.state]} />
      <Reading link={link} />
    </span>}
  </>;
  if (!link) return (
    <Popover trigger="click" title={node.label} content={<div className="network-point-info">{node.detail}</div>}>
      <button type="button" className="network-point" aria-label={`Об узле ${node.label}`}>{content}</button>
    </Popover>
  );
  return (
    <button
      type="button" className="network-point"
      aria-pressed={selected} data-active={active}
      title={`${node.label} · ${node.host} · ${link.probe} · ${stateLabel[link.state]}`}
      onClick={onClick}
    >{content}</button>
  );
}

function connector(x1: number, y1: number, x2: number, y2: number) {
  if (y1 === y2) return `M${x1} ${y1}H${x2}`;
  const bend = x1 + Math.min((x2 - x1) / 2, 30);
  const r = Math.min(12, (x2 - x1) / 3);
  const dy = Math.sign(y2 - y1) * r;
  return `M${x1} ${y1}H${bend-r}Q${bend} ${y1} ${bend} ${y1+dy}V${y2-dy}Q${bend} ${y2} ${bend+r} ${y2}H${x2}`;
}

function RouteGraph({ routes, active, selected, onSelect, width }: Props & { width: number }) {
  const { branches, rows, columns } = routeTree(routes);
  const rowHeight = rows > 5 ? 60 : 94;
  const height = Math.max(242, rows * rowHeight + 24);
  const step = (width - 20) / columns;
  const boxWidth = Math.min(192, step - Math.min(58, step * 0.21));
  const x = (branch: Branch) => 10 + (branch.column + 0.5) * step;
  const y = (branch: Branch) => height / 2 + (branch.row - (rows - 1) / 2) * rowHeight;
  const choose = (branch: Branch) => onSelect(branch.routes.includes(active) ? active : branch.routes[0], branch.link);
  const compact = (branch: Branch) => branches.some((other) =>
    other !== branch && branch.column === other.column && Math.abs(y(branch) - y(other)) < 90);
  const legend = (Object.keys(stateLabel) as TopologyLink["state"][]).filter((state) =>
    branches.some((branch) => branch.link?.state === state));
  const legendFits = rows > 5 && branches.every((branch) => x(branch) - boxWidth / 2 > 500 || y(branch) > 102);
  // Paint shared stems from the active path last so an inactive fork never obscures them.
  const edges = branches.flatMap((parent) => parent.children.map((child) => ({ parent, child, active: child.routes.includes(active) })))
    .sort((a, b) => Number(a.active) - Number(b.active));
  return (
    <div className="network-graph" style={{ height }}>
      {legendFits && legend.length > 1 && <div className="network-graph__legend">
        {legend.map((state) => <span key={state} data-state={state}>
          <span className="network-signal" />{stateLabel[state]}
        </span>)}
      </div>}
      <svg width={width} height={height} aria-hidden="true">
        {edges.map(({ parent, child, active: onPath }) => {
          const endX = x(child) - boxWidth / 2 - 3;
          const endY = y(child);
          const d = connector(x(parent) + boxWidth / 2, y(parent), endX, endY);
          return (
            <g key={child.key} data-state={child.link?.state} data-active={onPath}
              data-selected={onPath && child.link?.id === selected.link?.id} onClick={() => choose(child)}>
              <path className="network-graph__line" d={d} />
              <path className="network-graph__arrow" d={`M${endX-6} ${endY-4}L${endX} ${endY}L${endX-6} ${endY+4}`} />
              <path className="network-graph__hit" d={d} />
            </g>
          );
        })}
      </svg>
      {branches.map((branch) => (
        <div className="network-graph__position" key={branch.key} data-compact={compact(branch)}
          style={{ left: x(branch), top: y(branch), width: boxWidth }}>
          <Point node={branch.node} link={branch.link} active={branch.routes.includes(active)}
            selected={branch.routes.includes(active) && !!branch.link && branch.link.id === selected.link?.id} onClick={() => choose(branch)} />
        </div>
      ))}
    </div>
  );
}

export default function NetworkDiagram(props: Props) {
  const { active, selected, onSelect, routes } = props;
  const container = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = container.current!;
    setWidth(element.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setWidth(element.clientWidth));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const compact = width < Math.max(...routes.map((r) => r.hops.length)) * 158 + 20;
  return (
    <div ref={container} className="network-diagram" role="group" aria-label={`Схема маршрута ${active.label}`}>
      {compact ? (
        <ol className="network-path">
          {active.hops.map((hop) => (
            <li key={hop.node.id} data-state={hop.link?.state}>
              <Point {...hop} active selected={hop === selected} onClick={() => onSelect(active, hop.link)} />
            </li>
          ))}
        </ol>
      ) : <RouteGraph {...props} width={width} />}
    </div>
  );
}
