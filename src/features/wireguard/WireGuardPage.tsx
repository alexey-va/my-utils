import {
  EllipsisOutlined,
  ExpandAltOutlined,
  PlusOutlined,
} from "@ant-design/icons";
import { Button, Dropdown, Empty, Form, Grid, Input, Modal, Segmented, Select, Typography, message } from "antd";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ApiError } from "../../api/errors";
import PageLayout from "../../shared/components/PageLayout";
import {
  createWireGuardPeer,
  createWireGuardPeerCategory,
  createWireGuardRelay,
  deleteWireGuardPeerCategory,
  deleteWireGuardPeer,
  deleteWireGuardRelay,
  fetchWireGuardPeerCredentials,
  fetchWireGuardRelays,
  fetchWireGuardSnapshot,
  reorderWireGuardPeers,
  reorderWireGuardPeerCategories,
  rotateWireGuardAgentToken,
  setWireGuardExitPreference,
  setWireGuardPeerEnabled,
  updateWireGuardPeer,
  updateWireGuardPeerCategory,
} from "./api";
import type {
  CreateWireGuardRelay,
  WireGuardPeer,
  WireGuardPeerCategory,
  WireGuardPeerCredentials,
  WireGuardExitHealthHistory,
  WireGuardExitPreference,
  WireGuardPeerMetrics,
  WireGuardPeerMetricsRange,
  WireGuardRelay,
} from "./types";
import WireGuardCredentialsModal from "./WireGuardCredentialsModal";
import WireGuardDisclosure from "./WireGuardDisclosure";
import WireGuardExitHealthChart from "./WireGuardExitHealthChart";
import WireGuardPeerMetricsDrawer from "./WireGuardPeerMetricsDrawer";
import WireGuardPeerOrganizer from "./WireGuardPeerOrganizer";
import WireGuardRoutingOverview from "./WireGuardRoutingOverview";
import "./wireguard.css";

const POLL_INTERVAL_MS = 3_000;
const ONLINE_WINDOW_MS = 3 * 60_000;
const PREVIEW_WIDTH = 180;
const PREVIEW_HEIGHT = 34;
const DEFAULT_PEER_CATEGORY = "Пользовательские";

const previewBucketCounts: Record<WireGuardPeerMetricsRange, number> = {
  HOUR: 60,
  DAY: 96,
  WEEK: 168,
  MONTH: 120,
};

const trafficRangeOptions: Array<{ label: string; value: WireGuardPeerMetricsRange }> = [
  { label: "1ч", value: "HOUR" },
  { label: "24ч", value: "DAY" },
  { label: "7д", value: "WEEK" },
  { label: "30д", value: "MONTH" },
];

function trafficRangeLabel(range: WireGuardPeerMetricsRange): string {
  return trafficRangeOptions.find((option) => option.value === range)?.label ?? range;
}

const errorMessage = (error: unknown, fallback: string) =>
  error instanceof ApiError ? error.message : fallback;

function bytes(value: number): string {
  if (value < 1024) return `${Math.round(value)} B`;
  const units = ["KiB", "MiB", "GiB", "TiB"];
  let amount = value / 1024;
  let unit = units[0];
  for (let index = 1; index < units.length && amount >= 1024; index += 1) {
    amount /= 1024;
    unit = units[index];
  }
  return `${amount.toFixed(amount >= 10 ? 1 : 2)} ${unit}`;
}

function speed(value: number): string {
  return `${bytes(value)}/s`;
}

function PeerTrafficPreview({
  peerName,
  metrics,
  range,
  maximum,
  onOpen,
}: {
  peerName: string;
  metrics?: WireGuardPeerMetrics;
  range: WireGuardPeerMetricsRange;
  maximum: number;
  onOpen: () => void;
}) {
  const from = metrics ? new Date(metrics.from).getTime() : Number.NaN;
  const to = metrics ? new Date(metrics.to).getTime() : Number.NaN;
  const duration = to - from;
  const barWidth = Math.max(1, Math.min(4, (PREVIEW_WIDTH / previewBucketCounts[range]) * 0.8));
  const buckets = duration > 0 ? metrics?.points ?? [] : [];
  return (
    <button
      type="button"
      className="wireguard-peer__preview-wrap"
      onClick={onOpen}
      aria-label={`Открыть график ${peerName}`}
      title="Открыть подробный график"
    >
      <ExpandAltOutlined className="wireguard-peer__preview-expand" aria-hidden="true" />
      <svg
        className="wireguard-peer__preview"
        viewBox={`0 0 ${PREVIEW_WIDTH} ${PREVIEW_HEIGHT}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={`Превью трафика ${peerName}`}
      >
        <line className="wireguard-peer__preview-baseline" x1="0" y1={PREVIEW_HEIGHT - 1} x2={PREVIEW_WIDTH} y2={PREVIEW_HEIGHT - 1} />
        <line className="wireguard-peer__preview-edge" x1="0" y1={PREVIEW_HEIGHT - 5} x2="0" y2={PREVIEW_HEIGHT} />
        <line className="wireguard-peer__preview-edge" x1={PREVIEW_WIDTH} y1={PREVIEW_HEIGHT - 5} x2={PREVIEW_WIDTH} y2={PREVIEW_HEIGHT} />
        {buckets.map((point) => {
          const downloadHeight = (point.downloadBytes / maximum) * PREVIEW_HEIGHT;
          const uploadHeight = (point.uploadBytes / maximum) * PREVIEW_HEIGHT;
          const position = (new Date(point.bucketStart).getTime() - from) / duration;
          const x = Math.max(0, Math.min(PREVIEW_WIDTH - barWidth, position * PREVIEW_WIDTH));
          return (
            <g key={point.bucketStart}>
              <rect
                className="wireguard-peer__preview-download"
                x={x}
                y={PREVIEW_HEIGHT - downloadHeight}
                width={barWidth}
                height={downloadHeight}
                rx="1"
              />
              <rect
                className="wireguard-peer__preview-upload"
                x={x}
                y={Math.max(0, PREVIEW_HEIGHT - downloadHeight - uploadHeight)}
                width={barWidth}
                height={uploadHeight}
                rx="1"
              />
            </g>
          );
        })}
      </svg>
      <div className="wireguard-peer__preview-axis" aria-label={`Период превью: ${trafficRangeLabel(range)} назад — сейчас`}>
        <span>{trafficRangeLabel(range)} назад</span>
        <span>сейчас</span>
      </div>
    </button>
  );
}

function date(value: string | null): string {
  return value ? new Date(value).toLocaleString("ru-RU") : "—";
}

function relativeTime(value: string | null, now = Date.now()): string {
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

function normalizePeerOrder(items: WireGuardPeer[]): WireGuardPeer[] {
  return items.map((peer, sortOrder) => ({ ...peer, sortOrder }));
}

function peerPresence(peer: WireGuardPeer, now: number): { label: string; tone: string } {
  if (!peer.enabled) return { label: "Отключён", tone: "disabled" };
  if (!peer.latestHandshakeAt) return { label: "Не подключался", tone: "idle" };
  if (now - new Date(peer.latestHandshakeAt).getTime() <= ONLINE_WINDOW_MS) {
    return { label: "Онлайн", tone: "online" };
  }
  return { label: relativeTime(peer.latestHandshakeAt, now), tone: "idle" };
}

function relayHealth(relay: WireGuardRelay): { label: string; tone: string } {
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

function routingHealth(relay: WireGuardRelay, now = Date.now()): { label: string; tone: string } {
  if (relay.status === "STALE") return { label: "Маршрутизация недоступна", tone: "error" };
  if (relay.routingHealthy === false) return { label: "Маршрутизация не работает", tone: "error" };
  if (!relay.routingCheckedAt || now - new Date(relay.routingCheckedAt).getTime() > 45_000) {
    return { label: "Маршрутизация недоступна", tone: "error" };
  }
  if (relay.routingHealthy !== true) return { label: "Маршрутизация настраивается", tone: "syncing" };
  if (relay.routingMode === "RU_DIRECT_AWG_DEFAULT") {
    return { label: "Маршрутизация работает", tone: "online" };
  }
  return { label: "Маршрутизация по странам выключена", tone: "idle" };
}

function compactNumber(value: number): string {
  return Number(value.toFixed(1)).toString();
}

function routeQualityLabel(name: string, loss: number, rtt: number | null): string {
  const lossLabel = compactNumber(loss);
  const rttLabel = rtt === null ? "задержка недоступна" : `задержка ${compactNumber(rtt)} мс`;
  return `${name}: потери ${lossLabel}%, ${rttLabel}`;
}

function routeQualityTone(loss: number): string {
  if (loss >= 10) return "error";
  if (loss > 0) return "warning";
  return "healthy";
}

function snapshotErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401 || error.status === 403) {
      return "Сессия администратора истекла. Войдите заново.";
    }
    if (error.status >= 500) {
      return `VPN API временно недоступен (код ${error.status}).`;
    }
    return error.displayMessage();
  }
  return "Не удалось получить состояние VPN.";
}

function protocolName(relay: WireGuardRelay) {
  return relay.protocol === "AMNEZIAWG" ? "AmneziaWG" : "WireGuard";
}

function RelaySelector({ relays, value, onChange }: {
  relays: WireGuardRelay[];
  value: string;
  onChange: (id: string) => void;
}) {
  const options = relays.map((relay) => ({ value: relay.id, label: protocolName(relay) }));
  if (options.length === 2 && options[0].label !== options[1].label) {
    return <Segmented aria-label="Протокол VPN" value={value} onChange={onChange} options={options} />;
  }
  return (
    <Select
      className="wireguard-relay-select"
      aria-label="Протокол VPN"
      value={value}
      onChange={onChange}
      options={relays.map((relay) => ({ value: relay.id, label: `${protocolName(relay)} · ${relay.name}` }))}
    />
  );
}

function VpnLoading() {
  return (
    <div className="wireguard-loading-shell" aria-busy="true" aria-label="Загрузка VPN">
      <span className="wireguard-loading-line wireguard-loading-line--status" />
      <span className="wireguard-loading-line wireguard-loading-line--peer" />
    </div>
  );
}

function VpnLoadError({ reason, onRetry }: { reason: string; onRetry: () => void }) {
  return (
    <div className="wireguard-empty wireguard-load-error" role="alert">
      <strong>VPN API временно недоступен</strong>
      <span>{reason}</span>
      <Button onClick={onRetry}>Повторить</Button>
    </div>
  );
}

export default function WireGuardPage() {
  const [relays, setRelays] = useState<WireGuardRelay[] | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loadFailure, setLoadFailure] = useState<string | null>(null);
  const [createRelayOpen, setCreateRelayOpen] = useState(false);
  const [agentToken, setAgentToken] = useState<{ relayId: string; token: string } | null>(null);
  const [relayForm] = Form.useForm<CreateWireGuardRelay>();
  const selected = relays?.find((relay) => relay.id === selectedId) ?? relays?.[0];

  const loadRelays = useCallback(async () => {
    setLoadFailure(null);
    try {
      const next = await fetchWireGuardRelays();
      setRelays([...next].sort((a, b) => Number(a.protocol === "AMNEZIAWG") - Number(b.protocol === "AMNEZIAWG")));
    } catch (error) {
      setLoadFailure(snapshotErrorMessage(error));
    }
  }, []);

  useEffect(() => { void loadRelays(); }, [loadRelays]);

  const createRelay = async (values: CreateWireGuardRelay) => {
    try {
      const { agentToken: token, ...relay } = await createWireGuardRelay(values);
      setRelays((items) => [...(items ?? []), relay]);
      setSelectedId(relay.id);
      setAgentToken({ relayId: relay.id, token });
      setCreateRelayOpen(false);
      relayForm.resetFields();
    } catch (error) {
      message.error(errorMessage(error, "Не удалось создать relay"));
    }
  };

  return (
    <PageLayout title="VPN" actions={selected && relays && relays.length > 1 ? (
      <RelaySelector relays={relays} value={selected.id} onChange={(id) => {
        setSelectedId(id);
        setAgentToken(null);
      }} />
    ) : null}>
      {selected ? (
        <RelayDashboard
          key={selected.id}
          relay={selected}
          onDelete={() => setRelays((items) => items?.filter((item) => item.id !== selected.id) ?? null)}
          onAgentToken={(token) => setAgentToken({ relayId: selected.id, token })}
        />
      ) : (
        <section className="wireguard-page" aria-label="Состояние VPN">
          {loadFailure ? (
            <VpnLoadError reason={loadFailure} onRetry={() => void loadRelays()} />
          ) : relays === null ? <VpnLoading /> : (
            <div className="wireguard-empty">
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="VPN ещё не настроен" />
              <Button type="primary" onClick={() => setCreateRelayOpen(true)}>Настроить relay</Button>
            </div>
          )}
        </section>
      )}
      <Modal open={createRelayOpen} title="Настроить WireGuard relay" footer={null} onCancel={() => setCreateRelayOpen(false)}>
        <Form
          form={relayForm}
          layout="vertical"
          onFinish={(values) => void createRelay(values)}
          initialValues={{ name: "utils → veesp", publicEndpoint: "utils.alexeyav.ru:51820", clientCidr: "10.89.0.0/24", clientDns: "1.1.1.1" }}
        >
          <Form.Item name="name" label="Название" rules={[{ required: true }]}><Input /></Form.Item>
          <Form.Item name="publicEndpoint" label="Публичный адрес VPN" rules={[{ required: true }]}><Input /></Form.Item>
          <Form.Item name="clientCidr" label="Адресная сеть устройств (CIDR)" rules={[{ required: true }]}><Input /></Form.Item>
          <Form.Item name="clientDns" label="DNS" rules={[{ required: true }]}><Input /></Form.Item>
          <Button type="primary" htmlType="submit">Создать</Button>
        </Form>
      </Modal>
      <Modal open={agentToken !== null && agentToken.relayId === selected?.id} title="Одноразовый agent token" onCancel={() => setAgentToken(null)} onOk={() => setAgentToken(null)} destroyOnHidden>
        <Typography.Paragraph type="warning">Сохраните в root-only файл: после закрытия API его больше не покажет.</Typography.Paragraph>
        <Input.TextArea readOnly rows={3} value={agentToken?.token ?? ""} />
      </Modal>
    </PageLayout>
  );
}

function RelayDashboard({ relay, onDelete, onAgentToken }: {
  relay: WireGuardRelay;
  onDelete: () => void;
  onAgentToken: (token: string) => void;
}) {
  const compact = Grid.useBreakpoint().xs === true;
  const [selected, setSelected] = useState<WireGuardRelay | null>(null);
  const [categories, setCategories] = useState<WireGuardPeerCategory[]>([]);
  const [peers, setPeers] = useState<WireGuardPeer[]>([]);
  const [trafficRange, setTrafficRange] = useState<WireGuardPeerMetricsRange>("DAY");
  const [metricPreviews, setMetricPreviews] = useState<Record<string, WireGuardPeerMetrics>>({});
  const [exitHealthHistory, setExitHealthHistory] = useState<WireGuardExitHealthHistory | null>(null);
  const [exitPreferencePending, setExitPreferencePending] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [loadFailure, setLoadFailure] = useState<string | null>(null);
  const [createPeerOpen, setCreatePeerOpen] = useState(false);
  const [creatingPeer, setCreatingPeer] = useState(false);
  const [peerName, setPeerName] = useState("");
  const [peerCategory, setPeerCategory] = useState(DEFAULT_PEER_CATEGORY);
  const [editingPeer, setEditingPeer] = useState<WireGuardPeer | null>(null);
  const [openPeerActions, setOpenPeerActions] = useState<string | null>(null);
  const [peerOrderPending, setPeerOrderPending] = useState(false);
  const [categoryOrderPending, setCategoryOrderPending] = useState(false);
  const [categoryEditor, setCategoryEditor] = useState<{
    mode: "create" | "rename";
    category?: WireGuardPeerCategory;
  } | null>(null);
  const [categoryName, setCategoryName] = useState("");
  const [categoryMutationPending, setCategoryMutationPending] = useState(false);
  const [credentials, setCredentials] = useState<WireGuardPeerCredentials | null>(null);
  const [metricsPeer, setMetricsPeer] = useState<WireGuardPeer | null>(null);
  const [peerEditForm] = Form.useForm<{ name: string; category: string }>();
  const [modal, modalContext] = Modal.useModal();
  const [notifications, messageContext] = message.useMessage();
  const activeRange = useRef<WireGuardPeerMetricsRange | null>(null);
  const snapshotInFlight = useRef<number | null>(null);
  const snapshotGeneration = useRef(0);
  const client = protocolName(relay);
  const previewMaximum = useMemo(
    () => Math.max(1, ...Object.values(metricPreviews).flatMap((metrics) => (
      metrics.points.map((point) => point.downloadBytes + point.uploadBytes)
    ))),
    [metricPreviews],
  );
  const totals = useMemo(
    () => peers.reduce(
      (sum, peer) => ({
        downloadSpeed: sum.downloadSpeed + peer.currentDownloadBytesPerSecond,
        uploadSpeed: sum.uploadSpeed + peer.currentUploadBytesPerSecond,
        downloadBytes: sum.downloadBytes + peer.traffic.downloadBytes,
        uploadBytes: sum.uploadBytes + peer.traffic.uploadBytes,
      }),
      { downloadSpeed: 0, uploadSpeed: 0, downloadBytes: 0, uploadBytes: 0 },
    ),
    [peers],
  );
  const peerCategories = useMemo(() => categories.map((category) => category.name), [categories]);

  useEffect(() => {
    if (peerCategories.length > 0 && !peerCategories.includes(peerCategory)) {
      setPeerCategory(peerCategories[0]);
    }
  }, [peerCategories, peerCategory]);

  const loadSnapshot = useCallback(async (force = false) => {
    if (activeRange.current !== trafficRange || (!force && snapshotInFlight.current !== null)) return;
    const generation = ++snapshotGeneration.current;
    snapshotInFlight.current = generation;
    try {
      const snapshot = await fetchWireGuardSnapshot(relay.id, trafficRange);
      if (generation !== snapshotGeneration.current) return;
      setSelected(snapshot.relay);
      setCategories(snapshot.categories);
      setPeers(snapshot.peers);
      setMetricPreviews(snapshot.peerMetrics);
      setExitHealthHistory(snapshot.exitHealthHistory);
      setLoadFailure(null);
    } catch (error) {
      if (generation !== snapshotGeneration.current) return;
      const failure = snapshotErrorMessage(error);
      setLoadFailure(failure);
      void notifications.error({ key: "snapshot-error", content: failure });
    } finally {
      if (snapshotInFlight.current === generation) snapshotInFlight.current = null;
    }
  }, [relay.id, trafficRange, notifications]);

  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    activeRange.current = trafficRange;
    const poll = () => {
      if (document.visibilityState === "visible") void loadSnapshot();
    };
    poll();
    const interval = window.setInterval(poll, POLL_INTERVAL_MS);
    document.addEventListener("visibilitychange", poll);
    return () => {
      activeRange.current = null;
      snapshotGeneration.current += 1;
      snapshotInFlight.current = null;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [loadSnapshot, trafficRange]);

  const createPeer = async () => {
    if (!peerName.trim() || creatingPeer) return;
    setCreatingPeer(true);
    try {
      const created = await createWireGuardPeer(relay.id, {
        name: peerName.trim(),
        category: peerCategory.trim() || DEFAULT_PEER_CATEGORY,
      });
      setPeerName("");
      setPeerCategory(DEFAULT_PEER_CATEGORY);
      setCreatePeerOpen(false);
      setCredentials(created);
      await loadSnapshot(true);
    } catch (error) {
      notifications.error(errorMessage(error, "Не удалось добавить устройство"));
    } finally {
      setCreatingPeer(false);
    }
  };

  const openCreatePeer = () => {
    setPeerCategory(peerCategories[0] ?? DEFAULT_PEER_CATEGORY);
    setCreatePeerOpen(true);
  };

  const showCredentials = async (peer: WireGuardPeer) => {
    try {
      setCredentials(await fetchWireGuardPeerCredentials(relay.id, peer.id));
    } catch (error) {
      notifications.error(errorMessage(error, "Не удалось получить конфиг"));
    }
  };

  const setPeerEnabled = async (peer: WireGuardPeer, enabled: boolean) => {
    try {
      const updated = await setWireGuardPeerEnabled(relay.id, peer.id, enabled);
      setPeers((items) => items.map((item) => item.id === updated.id ? { ...item, ...updated, traffic: item.traffic } : item));
      void loadSnapshot(true);
    } catch (error) {
      notifications.error(errorMessage(error, "Не удалось изменить устройство"));
    }
  };

  const openPeerEditor = (peer: WireGuardPeer) => {
    setEditingPeer(peer);
    peerEditForm.setFieldsValue({ name: peer.name, category: peer.category });
  };

  const savePeerEditor = async () => {
    if (!editingPeer) return;
    try {
      const values = await peerEditForm.validateFields();
      const updated = await updateWireGuardPeer(relay.id, editingPeer.id, {
        name: values.name.trim(),
        category: values.category.trim(),
      });
      snapshotGeneration.current += 1;
      setPeers((items) => items.map((item) => item.id === updated.id ? { ...item, ...updated, traffic: item.traffic } : item));
      setMetricsPeer((current) => current?.id === updated.id ? { ...current, ...updated, traffic: current.traffic } : current);
      setEditingPeer(null);
      notifications.success("Устройство обновлено");
      void loadSnapshot(true);
    } catch (error) {
      if (typeof error === "object" && error !== null && "errorFields" in error) return;
      notifications.error(errorMessage(error, "Не удалось обновить устройство"));
    }
  };

  const persistPeerOrder = async (next: WireGuardPeer[]) => {
    if (peerOrderPending) return;
    const previous = peers;
    const normalized = normalizePeerOrder(next);
    snapshotGeneration.current += 1;
    setPeers(normalized);
    setPeerOrderPending(true);
    try {
      await reorderWireGuardPeers(relay.id, normalized.map((peer) => ({
        peerId: peer.id,
        category: peer.category,
      })));
      void loadSnapshot(true);
    } catch (error) {
      setPeers(previous);
      notifications.error(errorMessage(error, "Не удалось сохранить порядок устройств"));
    } finally {
      setPeerOrderPending(false);
    }
  };

  const persistCategoryOrder = async (next: WireGuardPeerCategory[]) => {
    if (categoryOrderPending) return;
    const previous = categories;
    const normalized = next.map((category, sortOrder) => ({ ...category, sortOrder }));
    snapshotGeneration.current += 1;
    setCategories(normalized);
    setCategoryOrderPending(true);
    try {
      await reorderWireGuardPeerCategories(relay.id, normalized.map((category) => ({
        categoryId: category.id,
      })));
      void loadSnapshot(true);
    } catch (error) {
      setCategories(previous);
      notifications.error(errorMessage(error, "Не удалось сохранить порядок категорий"));
    } finally {
      setCategoryOrderPending(false);
    }
  };

  const openCreateCategory = () => {
    setCategoryName("");
    setCategoryEditor({ mode: "create" });
  };

  const openRenameCategory = (category: WireGuardPeerCategory) => {
    setCategoryName(category.name);
    setCategoryEditor({ mode: "rename", category });
  };

  const saveCategory = async () => {
    if (!categoryEditor || !categoryName.trim()) return;
    setCategoryMutationPending(true);
    try {
      if (categoryEditor.mode === "create") {
        const created = await createWireGuardPeerCategory(relay.id, categoryName.trim());
        snapshotGeneration.current += 1;
        setCategories((current) => [...current, created].sort((a, b) => a.sortOrder - b.sortOrder));
        notifications.success(`Категория «${created.name}» создана`);
      } else if (categoryEditor.category) {
        const previousName = categoryEditor.category.name;
        const updated = await updateWireGuardPeerCategory(
          relay.id,
          categoryEditor.category.id,
          categoryName.trim(),
        );
        snapshotGeneration.current += 1;
        setCategories((current) => current.map((category) => category.id === updated.id ? updated : category));
        setPeers((current) => current.map((peer) => (
          peer.category === previousName ? { ...peer, category: updated.name } : peer
        )));
        notifications.success("Категория переименована");
      }
      setCategoryEditor(null);
      void loadSnapshot(true);
    } catch (error) {
      notifications.error(errorMessage(error, "Не удалось сохранить категорию"));
    } finally {
      setCategoryMutationPending(false);
    }
  };

  const confirmDeleteCategory = (category: WireGuardPeerCategory) => {
    modal.confirm({
      title: `Удалить категорию «${category.name}»?`,
      content: "Пустая категория исчезнет из этого списка.",
      okText: "Удалить",
      okButtonProps: { danger: true },
      cancelText: "Отмена",
      onOk: async () => {
        try {
          await deleteWireGuardPeerCategory(relay.id, category.id);
          snapshotGeneration.current += 1;
          setCategories((current) => current.filter((item) => item.id !== category.id));
          notifications.success("Категория удалена");
          void loadSnapshot(true);
        } catch (error) {
          notifications.error(errorMessage(error, "Не удалось удалить категорию"));
          throw error;
        }
      },
    });
  };

  const changeExitPreference = async (preference: WireGuardExitPreference) => {
    if (!selected || selected.exitPreference === preference) return;
    setExitPreferencePending(true);
    try {
      const updated = await setWireGuardExitPreference(relay.id, preference);
      setSelected(updated);
      // A regular poll may already be in flight with the previous preference.
      // Force a newer generation so that stale polling data cannot roll the
      // optimistic state back after this mutation has succeeded.
      void loadSnapshot(true);
    } catch (error) {
      notifications.error(errorMessage(error, "Не удалось переключить главный сервер"));
    } finally {
      setExitPreferencePending(false);
    }
  };

  const confirmDeletePeer = (peer: WireGuardPeer) => {
    modal.confirm({
      title: `Удалить ${peer.name}?`,
      content: "Устройство потеряет доступ, а его адрес освободится.",
      okText: "Удалить",
      okButtonProps: { danger: true },
      cancelText: "Отмена",
      onOk: async () => {
        try {
          await deleteWireGuardPeer(relay.id, peer.id);
          snapshotGeneration.current += 1;
          setPeers((items) => items.filter((item) => item.id !== peer.id));
          setMetricPreviews((items) => {
            const next = { ...items };
            delete next[peer.id];
            return next;
          });
          if (metricsPeer?.id === peer.id) setMetricsPeer(null);
          notifications.success(`${peer.name} удалён`);
          void loadSnapshot(true);
        } catch (error) {
          notifications.error(errorMessage(error, "Не удалось удалить устройство"));
          throw error;
        }
      },
    });
  };

  const renderPeer = (peer: WireGuardPeer, dragHandle: ReactNode) => {
    const presence = peerPresence(peer, now);
    const download = bytes(peer.traffic.downloadBytes);
    const upload = bytes(peer.traffic.uploadBytes);
    const fields = (
      <>
        {dragHandle}
        <div className="wireguard-peer__identity">
          {!compact && <strong>{peer.name}</strong>}
          <code>{peer.assignedIp}</code>
          {compact && peer.latestHandshakeAt && <small>Последняя связь {relativeTime(peer.latestHandshakeAt, now)}</small>}
        </div>
        {!compact && <span className={`wireguard-status wireguard-status--${presence.tone}`}>
          <i aria-hidden="true" /> {presence.label}
        </span>}
        <div className="wireguard-peer__traffic">
          <span className="wireguard-peer__traffic-value">
            <span
              className="wireguard-traffic wireguard-traffic--download"
              aria-label={`Текущая скорость скачивания ${speed(peer.currentDownloadBytesPerSecond)}`}
            >
              <b aria-hidden="true">↓</b> {speed(peer.currentDownloadBytesPerSecond)}
            </span>
            <small aria-label={`Скачано за ${trafficRangeLabel(trafficRange)} ${download}`}>
              {download} за {trafficRangeLabel(trafficRange)}
            </small>
          </span>
          <span className="wireguard-peer__traffic-value">
            <span
              className="wireguard-traffic wireguard-traffic--upload"
              aria-label={`Текущая скорость отдачи ${speed(peer.currentUploadBytesPerSecond)}`}
            >
              <b aria-hidden="true">↑</b> {speed(peer.currentUploadBytesPerSecond)}
            </span>
            <small aria-label={`Отдано за ${trafficRangeLabel(trafficRange)} ${upload}`}>
              {upload} за {trafficRangeLabel(trafficRange)}
            </small>
          </span>
        </div>
        <PeerTrafficPreview
          peerName={peer.name}
          metrics={metricPreviews[peer.id]}
          range={trafficRange}
          maximum={previewMaximum}
          onOpen={() => setMetricsPeer(peer)}
        />
        <div className="wireguard-peer__actions">
          <Dropdown
            trigger={["click"]}
            open={openPeerActions === peer.id}
            onOpenChange={(open) => setOpenPeerActions(open ? peer.id : null)}
            overlayClassName="wireguard-peer-menu"
            menu={{
              items: [
                { key: "config", label: "Показать конфиг" },
                { key: "edit", label: "Изменить" },
                { key: "enabled", label: peer.enabled ? "Отключить" : "Включить" },
                { type: "divider" },
                { key: "delete", label: "Удалить", danger: true },
              ],
              onClick: ({ key }) => {
                setOpenPeerActions(null);
                if (key === "config") void showCredentials(peer);
                if (key === "edit") openPeerEditor(peer);
                if (key === "enabled") void setPeerEnabled(peer, !peer.enabled);
                if (key === "delete") confirmDeletePeer(peer);
              },
            }}
          >
            <Button type="text" icon={<EllipsisOutlined />} aria-label={`Действия ${peer.name}`} />
          </Dropdown>
        </div>
      </>
    );
    if (!compact) return fields;
    return (
      <WireGuardDisclosure
        name={peer.name}
        status={presence.tone === "idle" && peer.latestHandshakeAt ? "Без активности" : presence.label}
        tone={presence.tone}
      >
        {fields}
      </WireGuardDisclosure>
    );
  };

  return (
    <>
      {modalContext}
      {messageContext}
      <section className="wireguard-page" aria-label="Состояние VPN">
        {selected ? (
          <>
            <header className="wireguard-status-strip">
              {(() => {
                const health = relayHealth(selected);
                return (
                  <span className={`wireguard-status wireguard-status--${health.tone}`}>
                    <i aria-hidden="true" /> {health.label}
                  </span>
                );
              })()}
              {(() => {
                const health = routingHealth(selected, now);
                return (
                  <span className={`wireguard-status wireguard-status--${health.tone}`}>
                    <i aria-hidden="true" /> {health.label}
                  </span>
                );
              })()}
              <span className="wireguard-updated">Обновлено {relativeTime(selected.lastSeenAt, now)}</span>
            </header>

            {selected.routeQuality ? (
              <div className="wireguard-quality-strip" aria-label="Качество маршрутов">
                {([
                  ["Internal", selected.routeQuality.direct],
                  ["External", selected.routeQuality.veesp],
                ] as const).map(([name, probe]) => {
                  const label = routeQualityLabel(name, probe.packetLossPercent, probe.averageRttMs);
                  return (
                    <span
                      key={name}
                      className={`wireguard-quality wireguard-quality--${routeQualityTone(probe.packetLossPercent)}`}
                      aria-label={label}
                      title={`Проверка ${probe.target} · ${relativeTime(selected.routeQuality?.measuredAt ?? null, now)}`}
                    >
                      <i aria-hidden="true" />
                      <b>{name}</b>
                      <span>{compactNumber(probe.packetLossPercent)}% потерь</span>
                      <span>{probe.averageRttMs === null ? "RTT —" : `${compactNumber(probe.averageRttMs)} мс`}</span>
                    </span>
                  );
                })}
              </div>
            ) : (
              <div className="wireguard-quality-pending">Проверка качества маршрутов накапливается</div>
            )}

            <WireGuardRoutingOverview
              health={selected.exitHealth}
              compact={compact}
              now={now}
              preference={selected.exitPreference}
              pending={exitPreferencePending}
              applying={selected.appliedRevision !== selected.desiredRevision}
              onPreferenceChange={client === "WireGuard" ? changeExitPreference : undefined}
            />
            <WireGuardExitHealthChart history={exitHealthHistory} />

            <section className="wireguard-traffic-overview" aria-label="Суммарный трафик VPN">
              <div className="wireguard-traffic-overview__values">
                <span className="wireguard-peer__traffic-value">
                  <span
                    className="wireguard-traffic wireguard-traffic--download"
                    aria-label={`Суммарная скорость скачивания ${speed(totals.downloadSpeed)}`}
                  >
                    <b aria-hidden="true">↓</b> {speed(totals.downloadSpeed)}
                  </span>
                  <small aria-label={`Скачано всеми устройствами за ${trafficRangeLabel(trafficRange)} ${bytes(totals.downloadBytes)}`}>
                    {bytes(totals.downloadBytes)} за {trafficRangeLabel(trafficRange)}
                  </small>
                </span>
                <span className="wireguard-peer__traffic-value">
                  <span
                    className="wireguard-traffic wireguard-traffic--upload"
                    aria-label={`Суммарная скорость отдачи ${speed(totals.uploadSpeed)}`}
                  >
                    <b aria-hidden="true">↑</b> {speed(totals.uploadSpeed)}
                  </span>
                  <small aria-label={`Отдано всеми устройствами за ${trafficRangeLabel(trafficRange)} ${bytes(totals.uploadBytes)}`}>
                    {bytes(totals.uploadBytes)} за {trafficRangeLabel(trafficRange)}
                  </small>
                </span>
              </div>
              <Segmented<WireGuardPeerMetricsRange>
                value={trafficRange}
                options={trafficRangeOptions}
                onChange={setTrafficRange}
                aria-label="Период трафика на главном экране"
              />
            </section>

            <WireGuardPeerOrganizer
              categories={categories}
              peers={peers}
              peerOrderPending={peerOrderPending}
              categoryOrderPending={categoryOrderPending}
              onPeerOrderChange={(next) => void persistPeerOrder(next)}
              onCategoryOrderChange={(next) => void persistCategoryOrder(next)}
              onAddCategory={openCreateCategory}
              onRenameCategory={openRenameCategory}
              onDeleteCategory={confirmDeleteCategory}
              renderPeer={renderPeer}
              addDevice={(
                <article className="wireguard-peer-add">
                  <button
                    type="button"
                    disabled={selected.status === "WAITING_FOR_AGENT"}
                    onClick={openCreatePeer}
                    aria-label="Добавить устройство"
                  >
                    <span className="wireguard-peer-add__icon" aria-hidden="true"><PlusOutlined /></span>
                    <span>
                      <strong>Добавить устройство</strong>
                      <small>Создать новый {client}-профиль</small>
                    </span>
                  </button>
                </article>
              )}
            />

            <details className="wireguard-infrastructure">
              <summary>Инфраструктура</summary>
              <dl>
                <div><dt>Публичный адрес VPN</dt><dd><code>{selected.publicEndpoint}</code></dd></div>
                <div><dt>Адресная сеть устройств (CIDR)</dt><dd><code>{selected.clientCidr}</code></dd></div>
                <div><dt>DNS устройств</dt><dd><code>{selected.clientDns}</code></dd></div>
                <div><dt>Ревизия агента</dt><dd>{selected.appliedRevision ?? "—"} / {selected.desiredRevision}</dd></div>
                <div><dt>Heartbeat</dt><dd>{date(selected.lastSeenAt)}</dd></div>
                <div><dt>RU-префиксов</dt><dd>{selected.ruPrefixCount.toLocaleString("ru-RU")}</dd></div>
                <div className="wireguard-infrastructure__wide"><dt>Server key</dt><dd>{selected.serverPublicKey ? (
                  <Typography.Text
                    className="wireguard-server-key"
                    copyable={{ text: selected.serverPublicKey }}
                    ellipsis={{ tooltip: selected.serverPublicKey }}
                  >
                    {selected.serverPublicKey}
                  </Typography.Text>
                ) : "—"}</dd></div>
              </dl>
              <div className="wireguard-infrastructure__actions">
                <Button onClick={async () => {
                  try {
                    const { agentToken } = await rotateWireGuardAgentToken(relay.id);
                    if (activeRange.current !== null) onAgentToken(agentToken);
                  } catch (error) { notifications.error(errorMessage(error, "Не удалось сменить токен")); }
                }}>Сменить agent token</Button>
                <Button danger onClick={() => modal.confirm({
                  title: "Удалить relay?",
                  content: "Это возможно только после удаления всех устройств.",
                  okText: "Удалить",
                  okButtonProps: { danger: true },
                  cancelText: "Отмена",
                  onOk: async () => {
                    await deleteWireGuardRelay(relay.id);
                    onDelete();
                  },
                })}>Удалить relay</Button>
              </div>
            </details>
          </>
        ) : loadFailure ? (
          <VpnLoadError reason={loadFailure} onRetry={() => void loadSnapshot(true)} />
        ) : <VpnLoading />}
      </section>

      <Modal
        open={createPeerOpen}
        title="Добавить устройство"
        okText="Создать и показать конфиг"
        cancelText="Отмена"
        confirmLoading={creatingPeer}
        okButtonProps={{ disabled: !peerName.trim() }}
        onOk={() => void createPeer()}
        onCancel={() => { setCreatePeerOpen(false); setPeerName(""); setPeerCategory(peerCategories[0] ?? DEFAULT_PEER_CATEGORY); }}
        destroyOnHidden
      >
        <div className="wireguard-peer-form">
          <label>
            <span>Название</span>
            <Input
              autoFocus
              aria-label="Название устройства"
              value={peerName}
              maxLength={120}
              placeholder="Например, телефон"
              onChange={(event) => setPeerName(event.target.value)}
              onPressEnter={() => void createPeer()}
            />
          </label>
          <label>
            <span>Категория</span>
            <Select
              aria-label="Категория устройства"
              value={peerCategory}
              options={peerCategories.map((category) => ({ value: category, label: category }))}
              onChange={setPeerCategory}
              placeholder="Выберите категорию"
            />
          </label>
        </div>
      </Modal>
      <Modal
        open={editingPeer !== null}
        title="Изменить устройство"
        okText="Сохранить"
        cancelText="Отмена"
        onOk={() => void savePeerEditor()}
        onCancel={() => setEditingPeer(null)}
        destroyOnHidden
      >
        <Form form={peerEditForm} layout="vertical" requiredMark={false}>
          <Form.Item name="name" label="Название" rules={[
            { required: true, whitespace: true, message: "Введите название" },
            { max: 120, message: "Не больше 120 символов" },
          ]}>
            <Input autoFocus onPressEnter={() => void savePeerEditor()} />
          </Form.Item>
          <Form.Item name="category" label="Категория" rules={[
            { required: true, message: "Выберите категорию" },
          ]}>
            <Select options={peerCategories.map((category) => ({ value: category, label: category }))} />
          </Form.Item>
        </Form>
      </Modal>
      <Modal
        open={categoryEditor !== null}
        title={categoryEditor?.mode === "rename" ? "Переименовать категорию" : "Новая категория"}
        okText={categoryEditor?.mode === "rename" ? "Сохранить" : "Создать"}
        cancelText="Отмена"
        confirmLoading={categoryMutationPending}
        okButtonProps={{ disabled: !categoryName.trim() }}
        onOk={() => void saveCategory()}
        onCancel={() => setCategoryEditor(null)}
        destroyOnHidden
      >
        <label className="wireguard-category-form">
          <span>Название</span>
          <Input
            autoFocus
            aria-label="Название категории"
            value={categoryName}
            maxLength={80}
            placeholder="Например, Рабочие"
            onChange={(event) => setCategoryName(event.target.value)}
            onPressEnter={() => void saveCategory()}
          />
        </label>
      </Modal>
      <WireGuardCredentialsModal open={credentials !== null} credentials={credentials} client={client} onClose={() => setCredentials(null)} />
      <WireGuardPeerMetricsDrawer relayId={relay.id} peer={metricsPeer} onClose={() => setMetricsPeer(null)} />
    </>
  );
}
