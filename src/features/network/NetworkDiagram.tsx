import {
  BranchesOutlined, CloudOutlined, CloudServerOutlined, HddOutlined, ToolOutlined,
} from "@ant-design/icons";
import { Button, Popover } from "antd";
import { useLayoutEffect, useRef, useState } from "react";
import type { TopologyLink, TopologyNode } from "./types";
import { isIcmp, metric, routeTree, stateLabel, type Branch, type Hop, type Route } from "./topology";

type Props = {
  routes: Route[];
  active: Route;
  selected: Hop;
  onSelect: (route: Route, link?: TopologyLink) => void;
};

// The icon identifies the machine. A proxy, a tunnel and a plugin can all share it.
function Host({ node }: { node: TopologyNode }) {
  const name = node.host;
  const Icon = name === "Яндекс" ? CloudOutlined
    : name === "Utils" || node.label === "Utils" ? ToolOutlined
    : name === "Gercena" || node.label === "Gercena" ? HddOutlined : CloudServerOutlined;
  return <span className="network-point__identity"><Icon aria-hidden />{name}</span>;
}

function Reading({ link }: { link: TopologyLink }) {
  const { state, rtt_ms, probe } = link;
  if (state === "stale") return <>Устарело</>;
  if (state === "unknown") return <>{probe === "Без активной пробы" ? "Без пробы" : "Нет данных"}</>;
  if (state === "down") return <>Нет ответа</>;
  if (rtt_ms !== null) return <>{metric(rtt_ms, " мс")}</>;
  if (state !== "ok") return <>{stateLabel[state]}</>;
  if (/^(SSH|TCP) · .*порт/.test(probe)) return <>Порт открыт</>;
  return <>Работает</>;
}

type Control = { selected: boolean; onClick: () => void };

function LinkReading({ link, selected, onClick }: Control & { link: TopologyLink }) {
  const unavailable = link.state === "stale" || link.state === "unknown";
  return (
    <button className="network-link-reading" type="button" aria-pressed={selected}
      data-state={link.state} onClick={onClick} title={link.probe}>
      <span className="network-signal" role="img" aria-label={stateLabel[link.state]} />
      {unavailable ? stateLabel[link.state] : <>
        <span>Пинг<strong>{link.state === "down" ? "—" : metric(link.rtt_ms, " мс")}</strong></span>
        <span>Потери<strong>{metric(link.loss_pct, "%")}</strong></span>
      </>}
    </button>
  );
}

function Point({ node, link, selected, active, grouped, onClick }: Hop & Control & {
  active: boolean;
  grouped?: boolean;
}) {
  const content = <>
    {!grouped && <Host node={node} />}
    <strong>{node.label}</strong>
    {link && !isIcmp(link) && <span className="network-point__reading" data-state={link.state}>
      <span className="network-signal" role="img" aria-label={stateLabel[link.state]} />
      {grouped && link.rtt_ms !== null && (link.state === "ok" || link.state === "degraded")
        && <span className="network-point__metric-label">Отклик</span>}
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

function layout(routes: Route[], width: number) {
  const { branches, rows, columns } = routeTree(routes);
  const gaps: number[] = Array(columns - 1).fill(28);
  for (const branch of branches) {
    if (branch.link && isIcmp(branch.link)) gaps[branch.column - 1] = 146;
  }
  const gapWidth = gaps.reduce((total, gap) => total + gap, 0);
  const available = width - 32 - gapWidth;
  const boxWidth = Math.min(190, available / columns);
  // Give measured spans their own room before distributing extra space to all arrows.
  const extra = Math.min(110, (available - columns * boxWidth) / (columns + 1));
  const span = (columns - 1) * (boxWidth + extra) + gapWidth;
  const centers = [(width - span) / 2];
  gaps.forEach((gap, i) => centers.push(centers[i] + boxWidth + gap + extra));
  const rowHeight = rows > 5 ? 66 : 100;
  const height = Math.max(242, rows * rowHeight + 24);
  const x = (branch: Branch) => centers[branch.column];
  const y = (branch: Branch) => height / 2 + (branch.row - (rows - 1) / 2) * rowHeight;
  return { branches, rows, height, boxWidth, x, y };
}

function RouteGraph({ active, selected, onSelect, width, graph }: Props & {
  width: number;
  graph: ReturnType<typeof layout>;
}) {
  const { branches, rows, height, boxWidth, x, y } = graph;
  const choose = (branch: Branch) => onSelect(branch.routes.includes(active) ? active : branch.routes[0], branch.link);
  const compact = (branch: Branch) => branches.some((other) =>
    other !== branch && branch.column === other.column && Math.abs(y(branch) - y(other)) < 90);
  const legend = (Object.keys(stateLabel) as TopologyLink["state"][]).filter((state) =>
    branches.some((branch) => branch.link?.state === state));
  const legendFits = rows > 5 && branches.every((branch) => x(branch) - boxWidth / 2 > 500 || y(branch) > 102);
  // Paint shared stems from the active path last so an inactive fork never obscures them.
  const edges = branches.flatMap((parent) => parent.children.map((child) => ({ parent, child, active: child.routes.includes(active) })))
    .sort((a, b) => Number(a.active) - Number(b.active));
  const grouped = rows === 1 && active.id !== "nodes";
  return (
    <div className="network-graph" data-grouped={grouped} style={{ height }}>
      {legendFits && legend.length > 1 && <div className="network-graph__legend">
        {legend.map((state) => <span key={state} data-state={state}>
          <span className="network-signal" />{stateLabel[state]}
        </span>)}
      </div>}
      {grouped && branches.map((first, i) => {
        if (branches[i - 1]?.node.host === first.node.host) return null;
        let end = i;
        while (branches[end + 1]?.node.host === first.node.host) end++;
        return <div key={first.key} className="network-graph__host"
          style={{ left: x(first) - boxWidth / 2, top: y(first) - 87, width: x(branches[end]) - x(first) + boxWidth }}>
          <Host node={first.node} />
        </div>;
      })}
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
      {edges.map(({ parent, child, active: onPath }) => child.link && isIcmp(child.link) &&
        <div className="network-graph__metrics" key={child.key}
          style={{ left: (x(parent) + x(child)) / 2, top: y(child) - 6, maxWidth: x(child) - x(parent) - boxWidth - 4 }}>
          <LinkReading link={child.link} selected={onPath && child.link.id === selected.link?.id} onClick={() => choose(child)} />
        </div>
      )}
      {branches.map((branch) => (
        <div className="network-graph__position" key={branch.key} data-compact={compact(branch)}
          style={{ left: x(branch), top: y(branch), width: boxWidth }}>
          <Point node={branch.node} link={branch.link} active={branch.routes.includes(active)} grouped={grouped}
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
  const [expanded, setExpanded] = useState(false);
  useLayoutEffect(() => {
    const element = container.current!;
    setWidth(element.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setWidth(element.clientWidth));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const family = layout(routes, width);
  const canExpand = routes.length > 1 && family.boxWidth >= 118;
  const graph = canExpand && expanded ? family : layout([active], width);
  const game = active.steps[0] === "outside" && active.hops[0].node.host === "Utils";
  const hosts = active.hops.slice(1).map(({ node }) => node.host).filter((host, i, all) => host !== all[i - 1]);
  return (
    <div ref={container} className="network-diagram" role="group" aria-label={`Схема маршрута ${active.label}`}>
      {(game || canExpand) && <div className="network-diagram__tools">
        {game && <span>Игрок → {hosts.join(" → ")}
          <span>Utils только проверяет вход</span></span>}
        {canExpand && <Button size="small" type="text" icon={<BranchesOutlined />} aria-pressed={expanded}
          onClick={() => setExpanded(!expanded)}>{expanded ? "Один маршрут" : "Все ветки"}</Button>}
      </div>}
      {graph.boxWidth < 118 ? (
        <ol className="network-path">
          {active.hops.map((hop) => (
            <li key={hop.node.id} data-state={hop.link?.state}>
              {hop.link && isIcmp(hop.link) && <LinkReading link={hop.link} selected={hop === selected}
                onClick={() => onSelect(active, hop.link)} />}
              <Point {...hop} active selected={hop === selected} onClick={() => onSelect(active, hop.link)} />
            </li>
          ))}
        </ol>
      ) : <RouteGraph {...props} width={width} graph={graph} />}
    </div>
  );
}
