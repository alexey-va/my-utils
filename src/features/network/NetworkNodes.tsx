import { EllipsisOutlined, PlusOutlined, SearchOutlined } from "@ant-design/icons";
import { Alert, Button, Dropdown, Empty, Input, Spin } from "antd";
import { useEffect, useState } from "react";
import AppPanel from "../../shared/components/AppPanel";
import type { NetworkDoctorNode, NetworkNode } from "./types";
import { groupStatus, lastSeenLabel, lastSeenTime, nodeGroups, nodeNotes, nodeStatus } from "./utils";

const statusLabels = {
  online: "На связи",
  partial: "Частично на связи",
  offline: "Нет связи",
  stale: "Отклик задерживается",
  disabled: "Отключён",
  unknown: "Связь неизвестна",
};

type Props = {
  entries: NetworkDoctorNode[];
  checkedAt: number;
  receivedAt: number;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onEnroll: () => void;
  onToggleNode: (node: NetworkNode) => void;
};

function LastSeen({ value, now }: { value: string | null; now: number }) {
  const seen = lastSeenTime(value);
  return (
    <span className="network-node__seen">
      {seen === null ? "Нет данных о последнем отклике" : <>Последний отклик <time dateTime={value ?? undefined} title={new Date(seen).toLocaleString("ru-RU")}>{lastSeenLabel(seen, now)}</time></>}
    </span>
  );
}

export function DisabledNodes({ entries, checkedAt, receivedAt, onToggleNode }: Pick<Props, "entries" | "checkedAt" | "receivedAt" | "onToggleNode">) {
  const disabled = entries.filter(({ node }) => node.disabled);
  if (!disabled.length) return null;
  return (
    <details className="network-disabled">
      <summary>Отключённые узлы</summary>
      <ul className="network-disabled-list">
        {disabled.map(({ node }) => (
          <li key={node.id}>
            <div><strong>{node.name || node.id}</strong><LastSeen value={node.last_seen} now={checkedAt + Math.max(0, Date.now() - receivedAt)} /></div>
            <Button onClick={() => onToggleNode(node)}>Включить</Button>
          </li>
        ))}
      </ul>
    </details>
  );
}

function NodeRow({ group, now, onToggle }: { group: NetworkDoctorNode[]; now: number; onToggle: Props["onToggleNode"] }) {
  const primary = group[0].node;
  const statuses = group.map((entry) => nodeStatus(entry, now));
  const status = groupStatus(statuses);
  const lastSeen = group.map(({ node }) => lastSeenTime(node.last_seen)).filter((time) => time !== null);
  const latest = lastSeen.length ? new Date(Math.max(...lastSeen)).toISOString() : null;
  const paired = group.length > 1;
  const notes = group.map((entry, index) => {
    const agent = index === 0 ? "основного агента" : "агента с правами root";
    const note = nodeNotes(entry, paired ? agent : "агента");
    if (!paired || statuses[index] === "online" || statuses.every((value) => value === statuses[0])) return note;
    const seen = lastSeenTime(entry.node.last_seen);
    const connection = seen === null
      ? `Нет данных об отклике ${agent}.`
      : `Последний отклик ${agent} — ${lastSeenLabel(seen, now)}.`;
    return [connection, note].filter(Boolean).join(" ");
  }).filter(Boolean);

  return (
    <li className="network-node">
      <strong className="network-node__name">{primary.name || primary.id}</strong>
      <span className="network-node__status" data-status={status}>
        <span className="network-node__dot" aria-hidden="true" />
        {statusLabels[status]}
      </span>
      <LastSeen value={latest} now={now} />
      <Dropdown trigger={["click"]} menu={{ items: group.map(({ node }, index) => ({
        key: node.id,
        label: paired ? (index === 0 ? "Отключить основной агент" : "Отключить агент с правами root") : "Отключить узел",
        danger: true,
        onClick: () => onToggle(node),
      })) }}>
        <Button className="network-node__menu" type="text" aria-label={`Управление узлом ${primary.name || primary.id}`} icon={<EllipsisOutlined />} />
      </Dropdown>
      {notes.length > 0 && <p className="network-node__note">{notes.join(" ")}</p>}
    </li>
  );
}

export default function NetworkNodes({ entries, checkedAt, receivedAt, loading, error, onRetry, onEnroll, onToggleNode }: Props) {
  const [search, setSearch] = useState("");
  const [clock, setClock] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, []);
  const now = checkedAt + Math.max(0, clock - receivedAt);
  const query = search.trim().toLowerCase();
  const active = nodeGroups(entries);
  const matches = active.filter((group) => !query || group.some(({ node }) =>
    [node.name, node.id, node.hostname, ...Object.values(node.labels ?? {})].some((value) => value?.toLowerCase().includes(query)),
  ));

  return (
    <AppPanel className="network-panel network-nodes-panel">
      <div className="network-section-heading">
        <h2>Узлы</h2>
        <Button data-testid="network-enroll" aria-label="Подключить узел" icon={<PlusOutlined />} onClick={onEnroll}>Подключить узел</Button>
      </div>
      {(active.length > 1 || search) && (
        <Input className="network-node-search" aria-label="Поиск узлов" placeholder="Найти узел" prefix={<SearchOutlined />} value={search} allowClear onChange={(event) => setSearch(event.target.value)} />
      )}
      {error && <Alert type="warning" showIcon message={error} action={<Button size="small" onClick={onRetry}>Повторить</Button>} />}
      {loading && !active.length ? <div className="network-panel-loading" role="status" aria-label="Загружаем узлы"><Spin /></div> : matches.length ? (
        <ul className="network-node-list" aria-label="Состояние узлов">
          {matches.map((group) => <NodeRow key={group[0].node.id} group={group} now={now} onToggle={onToggleNode} />)}
        </ul>
      ) : receivedAt ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={active.length ? "Узлы не найдены" : entries.length ? "Все узлы отключены" : "Узлы ещё не зарегистрированы"} />
      ) : null}
    </AppPanel>
  );
}
