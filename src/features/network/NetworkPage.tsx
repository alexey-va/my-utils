import {
  ApartmentOutlined,
  ClusterOutlined,
  DeleteOutlined,
  RightOutlined,
  KeyOutlined,
  ReloadOutlined,
  StopOutlined,
  SyncOutlined,
} from "@ant-design/icons";
import {
  Alert,
  Button,
  Checkbox,
  Drawer,
  Empty,
  Input,
  List,
  Modal,
  Popconfirm,
  Segmented,
  Select,
  Space,
  Spin,
  Tag,
  Typography,
  message,
} from "antd";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import PageLayout from "../../shared/components/PageLayout";
import AppPanel from "../../shared/components/AppPanel";
import CopyButton from "../../shared/components/CopyButton";
import { ApiError } from "../../api/errors";
import {
  cancelNetworkJob,
  createNetworkCredential,
  enrollNetworkNode,
  fetchNetworkAudit,
  fetchNetworkCredentials,
  fetchNetworkDoctor,
  fetchNetworkJob,
  fetchNetworkNodes,
  revokeNetworkCredential,
  setNetworkNodeDisabled,
  submitNetworkJob,
} from "./api";
import type {
  CreateCredentialRequest,
  EnrollmentToken,
  NetworkAuditEvent,
  NetworkAuditQuery,
  NetworkDoctorNode,
  NetworkJob,
  NetworkJobProgress,
  NetworkNode,
  NetworkPrincipal,
  NetworkWorkflowFileEvidence,
  NetworkWorkflowResultData,
} from "./types";
import NetworkNodes, { DisabledNodes } from "./NetworkNodes";
import NetworkMap from "./NetworkMap";
import "./network.css";

const JOB_POLL_MS = 5_000;
const NODE_POLL_MS = 30_000;
const DEFAULT_TIMEOUT = 60;
const AUDIT_LIMIT = 50;
const MAX_JOB_TIMELINE_EVENTS = 50;
const WORKFLOW_OPERATION_ACTIONS = new Set(["workflow.plan", "workflow.deploy", "workflow.restart"]);
const WORKFLOW_RECONCILE_ACTION = "workflow.reconcile";
const SCOPES = ["read", "exec", "write", "control", "admin"];
const NODE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const SCOPE_LABELS: Record<string, string> = {
  read: "read — диагностика",
  exec: "exec — выполнение команд",
  write: "write — запись файлов",
  control: "control — управление сервисами",
  admin: "admin — управление доступами",
};

const stateLabels: Record<NetworkJob["state"], string> = {
  queued: "В очереди",
  dispatched: "Отправлена",
  running: "Выполняется",
  succeeded: "Успешно",
  failed: "Ошибка",
  cancelled: "Отменена",
  unknown: "Неизвестно",
};

const auditKindLabels: Record<string, string> = {
  "job.queued": "Задание в очереди",
  "job.dispatched": "Задание отправлено",
  "job.running": "Задание запущено",
  "job.progress": "Ход задания",
  "job.succeeded": "Задание выполнено",
  "job.failed": "Ошибка задания",
  "job.cancel_requested": "Запрошена отмена задания",
  "job.cancelled": "Задание отменено",
  "job.unknown": "Результат задания неизвестен",
  "job.rejected": "Задание отклонено",
  "credential.created": "Выдан доступ",
  "credential.revoked": "Отозван доступ",
  "enrollment.created": "Выпущен токен подключения",
  "enrollment.replacement": "Начата замена узла",
  "node.replaced": "Узел перенесён на другую машину",
  "node.enrolled": "Подключён узел",
  "node.enabled": "Узел включён",
  "node.disabled": "Узел отключён",
};
const AUDIT_PARAMETER_KEYS = new Set([
  "root",
  "path",
  "runtime",
  "name",
  "executable",
  "cwd",
  "scopes",
  "nodes",
  "phase",
  "status",
  "target",
]);

type AuditFilters = {
  node: string;
  action: string;
  kind: string;
  actor: string;
};

const EMPTY_AUDIT_FILTERS: AuditFilters = { node: "", action: "", kind: "", actor: "" };

function auditQuery(filters: AuditFilters, before?: string): NetworkAuditQuery {
  const query: NetworkAuditQuery = { limit: AUDIT_LIMIT };
  if (filters.node.trim()) query.node = filters.node.trim();
  if (filters.action.trim()) query.action = filters.action.trim();
  if (filters.kind.trim()) query.kind = filters.kind.trim();
  if (filters.actor.trim()) query.actor = filters.actor.trim();
  if (before) query.before = before;
  return query;
}

function auditActorLabel(event: NetworkAuditEvent): string {
  return event.actor?.name?.trim() || "Неизвестный автор";
}

function safeAuditParameters(event: NetworkAuditEvent): Array<[string, string]> {
  return Object.entries(event.parameters ?? {}).filter(([key]) => AUDIT_PARAMETER_KEYS.has(key));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function createIdempotencyKey(): string {
  if (typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0"));
  return `${hex.slice(0, 4).join("")}-${hex.slice(4, 6).join("")}-${hex.slice(6, 8).join("")}-${hex.slice(8, 10).join("")}-${hex.slice(10).join("")}`;
}

function formatTime(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString("ru-RU", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function errorMessage(error: unknown, fallback: string): string {
  if (!(error instanceof ApiError)) return fallback;
  if (error.status === 503) return "RCNet временно недоступен. Попробуйте ещё раз.";
  if (error.status === 401 || error.status === 403) return "Требуется действующая сессия администратора RCNet.";
  if (error.body) {
    try {
      const payload = JSON.parse(error.body) as { error?: unknown; message?: unknown };
      if (typeof payload.error === "string" && payload.error.trim()) return payload.error.trim();
      if (typeof payload.message === "string" && payload.message.trim()) return payload.message.trim();
    } catch {
      // Keep ApiError's normal display fallback for non-JSON bodies.
    }
  }
  return error.displayMessage() || fallback;
}

function isValidNodeId(value: string): boolean {
  return NODE_ID_PATTERN.test(value.trim());
}

function jsonText(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return "{}";
  }
}

function isWorkflowOperationAction(action?: string): boolean {
  return Boolean(action && WORKFLOW_OPERATION_ACTIONS.has(action));
}

function workflowOperationID(job: NetworkJob): string | null {
  if (isWorkflowOperationAction(job.request.action)) return job.id;
  if (job.request.action !== WORKFLOW_RECONCILE_ACTION) return null;
  const operationID = job.request.args?.operation_id;
  return typeof operationID === "string" && operationID.trim() ? operationID : null;
}

function workflowResultData(value: unknown): NetworkWorkflowResultData | null {
  if (!isRecord(value)) return null;
  const files = Array.isArray(value.files) ? value.files.filter(isRecord) as NetworkWorkflowFileEvidence[] : undefined;
  const nextSteps = Array.isArray(value.next_steps) ? value.next_steps.filter((step): step is string => typeof step === "string") : undefined;
  return {
    operation_id: typeof value.operation_id === "string" ? value.operation_id : undefined,
    checked_at: typeof value.checked_at === "string" ? value.checked_at : undefined,
    delivery: typeof value.delivery === "string" ? value.delivery : undefined,
    activation: typeof value.activation === "string" ? value.activation : undefined,
    files,
    runtime: value.runtime,
    record: isRecord(value.record) ? value.record : undefined,
    next_steps: nextSteps,
    cancellation_boundary: typeof value.cancellation_boundary === "string" ? value.cancellation_boundary : undefined,
  };
}

const WORKFLOW_DELIVERY_LABELS: Record<string, string> = {
  delivered: "Доставлено",
  planned: "Запланировано",
  not_applicable: "Не применимо",
  unknown: "Неизвестно",
};

const WORKFLOW_ACTIVATION_LABELS: Record<string, string> = {
  activated: "Активировано",
  not_requested: "Не запрашивалось",
  unknown: "Неизвестно",
};

const WORKFLOW_FILE_STATUS_LABELS: Record<string, string> = {
  matches: "Совпадает",
  missing: "Файл отсутствует",
  changed: "Изменён",
  unreadable: "Не удалось прочитать",
  unknown: "Неизвестно",
};

function workflowStatusLabel(value: unknown, labels: Record<string, string>): string {
  if (typeof value !== "string" || !value.trim()) return "Неизвестно";
  return labels[value] ?? value;
}

function workflowStatusColor(value: unknown): string {
  if (value === "delivered" || value === "activated") return "success";
  if (value === "planned") return "processing";
  if (value === "unknown") return "warning";
  return "default";
}

function workflowFileMismatch(file: NetworkWorkflowFileEvidence): boolean {
  const expected = file.expected_sha256?.trim();
  const actual = file.actual_sha256?.trim();
  return file.status === "changed" || file.status === "missing" || file.status === "unreadable"
    || Boolean(expected && actual && expected.toLowerCase() !== actual.toLowerCase());
}

function progressText(value: unknown, fallback: string): string {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function progressSequence(value: unknown): string {
  return typeof value === "number" && Number.isFinite(value) ? `#${value}` : "#—";
}

function progressTagColor(status: unknown): string {
  const normalized = progressText(status, "").toLowerCase();
  if (["succeeded", "success", "completed", "complete", "done", "ok", "ready", "planned", "delivered"].includes(normalized)) return "success";
  if (["failed", "failure", "error"].includes(normalized)) return "error";
  if (["cancelled", "canceled"].includes(normalized)) return "default";
  if (["running", "started", "in_progress", "in-progress", "pending", "waiting", "joined", "scheduled", "downloading", "staged"].includes(normalized)) return "processing";
  return "default";
}

function isJobProgressEvent(value: unknown): value is NetworkJobProgress {
  return isRecord(value);
}

function JobProgressPanel({ job }: { job: NetworkJob }) {
  const timeline = Array.isArray(job.events) ? job.events.filter(isJobProgressEvent) : [];
  const latest = job.progress ?? timeline[timeline.length - 1] ?? null;
  if (!latest && timeline.length === 0) return null;

  const visibleEvents = timeline.length > MAX_JOB_TIMELINE_EVENTS
    ? timeline.slice(-MAX_JOB_TIMELINE_EVENTS)
    : timeline;
  const hiddenEvents = timeline.length - visibleEvents.length;

  return (
    <section className="network-job-progress" data-testid="network-job-progress">
      {latest ? (
        <div className="network-job-progress__current">
          <span className="network-eyebrow">Текущий прогресс</span>
          <div className="network-job-progress__headline">
            <strong>{progressText(latest.phase, "Безымянный этап")}</strong>
            <Tag color={progressTagColor(latest.status)}>{progressText(latest.status, "Статус неизвестен")}</Tag>
          </div>
          <div className="network-job-progress__meta">
            <span>{progressSequence(latest.sequence)} · {formatTime(latest.at)}</span>
            {progressText(latest.target, "") ? <span>Сервер: <code>{progressText(latest.target, "")}</code></span> : null}
          </div>
          {progressText(latest.message, "") ? <p>{progressText(latest.message, "")}</p> : null}
        </div>
      ) : null}
      {visibleEvents.length ? (
        <div className="network-job-progress__timeline">
          <div className="network-job-progress__timeline-heading">
            <strong>Этапы</strong>
            <span>{hiddenEvents ? `Показаны последние ${visibleEvents.length} из ${timeline.length}` : `${timeline.length} событий`}</span>
          </div>
          <ol>
            {visibleEvents.map((event, index) => (
              <li key={`${progressSequence(event.sequence)}-${event.at}-${index}`}>
                <span className="network-job-progress__dot" data-status={progressTagColor(event.status)} />
                <div className="network-job-progress__event">
                  <div className="network-job-progress__event-head">
                    <strong>{progressText(event.phase, "Безымянный этап")}</strong>
                    <Tag color={progressTagColor(event.status)}>{progressText(event.status, "Статус неизвестен")}</Tag>
                  </div>
                  <div className="network-job-progress__meta">
                    <span>{progressSequence(event.sequence)} · {formatTime(event.at)}</span>
                    {progressText(event.target, "") ? <span>Сервер: <code>{progressText(event.target, "")}</code></span> : null}
                  </div>
                  {progressText(event.message, "") ? <p>{progressText(event.message, "")}</p> : null}
                </div>
              </li>
            ))}
          </ol>
        </div>
      ) : null}
    </section>
  );
}

function JobStateTag({ state, workflowAction = false }: { state: NetworkJob["state"]; workflowAction?: boolean }) {
  const color = state === "succeeded" && workflowAction ? "default" : state === "succeeded" ? "success" : state === "failed" ? "error" : state === "cancelled" ? "default" : state === "running" ? "processing" : "warning";
  const label = state === "succeeded" && workflowAction ? "Задание завершено" : stateLabels[state];
  return <Tag color={color}>{label}</Tag>;
}

function SecretTokenModal({
  token,
  title,
  command,
  instructions,
  onClose,
}: {
  token: string | null;
  title: string;
  command: string;
  instructions: string;
  onClose: () => void;
}) {
  return (
    <Modal open={Boolean(token)} title={title} footer={null} onCancel={onClose} destroyOnHidden>
      {token ? (
        <div className="network-secret">
          <Alert
            type="warning"
            showIcon
            message="Секрет показывается один раз"
            description="Скопируйте его сейчас. После закрытия окна восстановить токен через панель нельзя."
          />
          <div className="network-secret__value">
            <code>{token}</code>
            <CopyButton value={token} />
          </div>
          <Typography.Text type="secondary">Команда для подключения агента</Typography.Text>
          <Typography.Paragraph type="secondary">{instructions}</Typography.Paragraph>
          <div className="network-secret__command">
            <code>{command}</code>
            <CopyButton value={command} />
          </div>
        </div>
      ) : null}
    </Modal>
  );
}

function workflowCollectionSummary(value: unknown, fallback = "нет данных"): string {
  if (Array.isArray(value)) return `${value.length} ${value.length === 1 ? "элемент" : "элементов"}`;
  if (isRecord(value)) return `${Object.keys(value).length} ${Object.keys(value).length === 1 ? "запись" : "записей"}`;
  if (typeof value === "boolean") return value ? "да" : "нет";
  if (typeof value === "string" && value.trim()) return value;
  return fallback;
}

function WorkflowFileEvidence({ file }: { file: NetworkWorkflowFileEvidence }) {
  const mismatch = workflowFileMismatch(file);
  const status = file.status?.trim() || "unknown";
  return (
    <li className={mismatch ? "network-workflow-evidence__file network-workflow-evidence__file--mismatch" : "network-workflow-evidence__file"}>
      <div className="network-workflow-evidence__file-heading">
        <span><strong>{file.runtime || "runtime"}</strong> · <code>{file.path || "путь неизвестен"}</code></span>
        <Tag color={mismatch ? "error" : status === "matches" ? "success" : "warning"}>{mismatch && (status === "matches" || status === "unknown") ? "Содержимое отличается" : workflowStatusLabel(status, WORKFLOW_FILE_STATUS_LABELS)}</Tag>
      </div>
    </li>
  );
}

function WorkflowEvidencePanel({
  job,
  onReconcile,
  reconciling,
}: {
  job: NetworkJob;
  onReconcile: () => void;
  reconciling: boolean;
}) {
  const operation = isWorkflowOperationAction(job.request.action) || job.request.action === WORKFLOW_RECONCILE_ACTION;
  const operationID = workflowOperationID(job);
  if (!operation || !operationID) return null;

  const data = workflowResultData(job.result?.data);
  const files = data?.files ?? [];
  const delivery = data?.delivery;
  const activation = data?.activation;
  const confirmed = (delivery === "delivered" || delivery === "not_applicable")
    && (activation === "activated" || activation === "not_requested");
  const terminal = ["succeeded", "failed", "cancelled", "unknown"].includes(job.state);
  const record = data?.record;
  const hasMismatch = files.some(workflowFileMismatch);
  const canReconcile = isWorkflowOperationAction(job.request.action);

  return (
    <section className="network-workflow-evidence" data-testid="network-workflow-evidence">
      <div className="network-workflow-evidence__heading">
        <strong>Результат операции</strong>
        {canReconcile ? <Button icon={<SyncOutlined />} onClick={onReconcile} loading={reconciling} disabled={reconciling}>
          Сверить результат
        </Button> : null}
      </div>
      {isWorkflowOperationAction(job.request.action) ? (
        <Alert
          type="warning"
          showIcon
          message="Граница отмены"
          description="Отмена останавливает ожидание или выполнение, где это возможно; доставленные файлы и общий countdown могут остаться. Отмена не является откатом."
        />
      ) : null}
      <div className="network-workflow-evidence__statuses">
        <span>Доставка <Tag color={workflowStatusColor(delivery)}>{workflowStatusLabel(delivery, WORKFLOW_DELIVERY_LABELS)}</Tag></span>
        <span>Активация <Tag color={workflowStatusColor(activation)}>{workflowStatusLabel(activation, WORKFLOW_ACTIVATION_LABELS)}</Tag></span>
      </div>
      {terminal && !confirmed ? (
        <Alert
          type="warning"
          showIcon
          message="Задание завершено, но это не подтверждает доставку или активацию"
          description={data ? "Проверьте статусы доставки, активации и файлов." : "Данные о доставке и активации отсутствуют."}
          data-testid="network-workflow-unconfirmed"
        />
      ) : null}
      {hasMismatch ? <Alert type="error" showIcon message="Содержимое части файлов не удалось подтвердить" /> : null}
      {files.length ? (
        <div className="network-workflow-evidence__section">
          <div className="network-workflow-evidence__section-heading"><strong>Файлы</strong><span>{files.length}</span></div>
          <ul>{files.map((file, index) => <WorkflowFileEvidence key={`${file.runtime}-${file.path}-${index}`} file={file} />)}</ul>
        </div>
      ) : null}
      {data?.runtime !== undefined || record ? (
        <div className="network-workflow-evidence__section">
          <div className="network-workflow-evidence__section-heading"><strong>Readback</strong><span>{data?.checked_at ? `проверено ${formatTime(data.checked_at)}` : "текущая сверка"}</span></div>
          <div className="network-workflow-evidence__record">
            {data?.runtime !== undefined ? <span>Runtime: <strong>{workflowCollectionSummary(data.runtime)}</strong></span> : null}
            {record ? <>
              <span>События: <strong>{workflowCollectionSummary(record.events, "0 событий")}</strong></span>
              <span>До: <strong>{workflowCollectionSummary(record.before)}</strong></span>
              <span>После: <strong>{workflowCollectionSummary(record.after)}</strong></span>
              <span>Артефакты: <strong>{workflowCollectionSummary(record.artifacts)}</strong></span>
              <span>Цели: <strong>{workflowCollectionSummary(record.targets)}</strong></span>
              <span>Общий countdown: <strong>{workflowCollectionSummary(record.shared_countdown)}</strong></span>
            </> : null}
          </div>
        </div>
      ) : null}
      {data?.next_steps?.length ? (
        <div className="network-workflow-evidence__section">
          <div className="network-workflow-evidence__section-heading"><strong>Следующие шаги</strong><span>{data.next_steps.length}</span></div>
          <ul className="network-workflow-evidence__steps">{data.next_steps.map((step, index) => <li key={`${step}-${index}`}>{step}</li>)}</ul>
        </div>
      ) : null}
      {data?.cancellation_boundary ? <Typography.Text type="secondary">{data.cancellation_boundary}</Typography.Text> : null}
    </section>
  );
}

function JobResultDrawer({
  open,
  error,
  job,
  loading,
  onClose,
  onRefresh,
  onCancel,
  onReconcile,
  reconciling,
}: {
  open: boolean;
  error: string | null;
  job: NetworkJob | null;
  loading: boolean;
  onClose: () => void;
  onRefresh: () => void;
  onCancel: () => void;
  onReconcile: () => void;
  reconciling: boolean;
}) {
  const result = job?.result;
  return (
    <Drawer
      open={open}
      title={job ? `Результат · ${job.request.action}` : "Результат задания"}
      onClose={onClose}
      width={760}
      className="network-result-drawer"
    >
      {loading && !job ? <Spin aria-label="Загружаем задание" /> : null}
      {error && <Alert type="warning" showIcon message={error} action={<Button onClick={onRefresh}>Повторить</Button>} />}
      {job ? (
        <div className="network-result">
          <div className="network-result__meta">
            <JobStateTag state={job.state} workflowAction={isWorkflowOperationAction(job.request.action) || job.request.action === WORKFLOW_RECONCILE_ACTION} />
            <span>создана {formatTime(job.created_at)}</span>
            <Button type="text" icon={<ReloadOutlined />} onClick={onRefresh}>Обновить</Button>
          </div>
          <div className="network-result__request">
            <span>Узел: <strong>{job.request.node_id}</strong></span>
            <span>Timeout: {job.request.timeout_seconds} сек.</span>
            {job.cancel_requested ? <Tag color="warning">Отмена запрошена</Tag> : null}
          </div>
          <WorkflowEvidencePanel job={job} onReconcile={onReconcile} reconciling={reconciling} />
          <JobProgressPanel job={job} />
          {job.archived ? <Alert type="info" showIcon message="Сохранены только сведения о задании; полный результат вышел за лимит истории." /> : <>
            {result?.error ? <Alert type="error" showIcon message={result.error} /> : null}
            {result?.stdout?.trim() && <ResultBlock title="stdout" value={result.stdout} />}
            {result?.stderr?.trim() && <ResultBlock title="stderr" value={result.stderr} error />}
            {(result?.exit_code != null || result?.truncated) && <div className="network-result__exit">
              {result.exit_code != null && <span>Код выхода <code>{result.exit_code}</code></span>}
              {result.truncated && <Tag color="warning">Вывод обрезан</Tag>}
            </div>}
            {result?.data !== undefined && <details className="network-result__data"><summary>Исходные данные задания</summary><ResultBlock title="JSON" value={jsonText(result.data)} /></details>}
          </>}
          {job.state === "queued" || job.state === "dispatched" || job.state === "running" ? (
            <Button danger icon={<StopOutlined />} onClick={onCancel} loading={job.cancel_requested}>
              Отменить задание
            </Button>
          ) : null}
        </div>
      ) : null}
    </Drawer>
  );
}

function ResultBlock({ title, value, error = false }: { title: string; value: string; error?: boolean }) {
  return (
    <section className={error ? "network-result__block network-result__block--error" : "network-result__block"}>
      <header><span>{title}</span><CopyButton value={value} /></header>
      <pre>{value}</pre>
    </section>
  );
}

function AuditPanel({
  events,
  filters,
  loading,
  error,
  hasPrevious,
  hasNext,
  autoRefresh,
  onFilterChange,
  onApply,
  onReset,
  onRefresh,
  onPrevious,
  onNext,
  onAutoRefreshChange,
  onOpenJob,
}: {
  events: NetworkAuditEvent[];
  filters: AuditFilters;
  loading: boolean;
  error: string | null;
  hasPrevious: boolean;
  hasNext: boolean;
  autoRefresh: boolean;
  onFilterChange: (field: keyof AuditFilters, value: string) => void;
  onApply: () => void;
  onReset: () => void;
  onRefresh: () => void;
  onPrevious: () => void;
  onNext: () => void;
  onAutoRefreshChange: (value: boolean) => void;
  onOpenJob: (jobID: string) => void;
}) {
  return (
    <div className="network-audit" data-testid="network-audit">
      <details className="network-audit-filters">
        <summary>Фильтры</summary>
        <div className="network-audit__toolbar">
          <Input placeholder="ID узла" value={filters.node} onChange={(event) => onFilterChange("node", event.target.value)} />
          <Input placeholder="Действие" value={filters.action} onChange={(event) => onFilterChange("action", event.target.value)} />
          <Select
            allowClear
            placeholder="Все типы событий"
            value={filters.kind || undefined}
            options={Object.entries(auditKindLabels).map(([value, label]) => ({ value, label }))}
            onChange={(value) => onFilterChange("kind", value ?? "")}
          />
          <Input placeholder="ID автора" value={filters.actor} onChange={(event) => onFilterChange("actor", event.target.value)} />
          <Space wrap>
            <Button type="primary" onClick={onApply}>Применить</Button>
            <Button onClick={onReset}>Сбросить</Button>
          </Space>
        </div>
      </details>
      {error ? <Alert className="network-inline-alert" type="warning" showIcon message={error} /> : null}
      {loading && events.length === 0 ? <div className="network-panel-loading"><Spin /></div> : events.length === 0 ? error ? null : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="В истории пока нет событий" /> : (
        <List
          className="network-audit-list"
          dataSource={events}
          renderItem={(event) => {
            const parameters = safeAuditParameters(event);
            return (
              <List.Item actions={event.job_id ? [<Button key="job" type="link" onClick={() => onOpenJob(event.job_id as string)}>Открыть задание</Button>] : undefined}>
                <List.Item.Meta
                  title={<span className="network-audit-event__title">{auditKindLabels[event.kind] ?? "Событие RCNet"}</span>}
                  description={<span>{formatTime(event.timestamp)} · <strong>{auditActorLabel(event)}</strong></span>}
                />
                <div className="network-audit-event__body">
                  <div className="network-audit-event__route">
                    {event.node_id ? <span>узел <code>{event.node_id}</code></span> : null}
                    {event.action ? <span>действие <code>{event.action}</code></span> : null}
                    {event.exit_code !== undefined ? <span>exit code <code>{event.exit_code}</code></span> : null}
                  </div>
                  {event.message ? <div className="network-audit-event__message">{event.message}</div> : null}
                  {event.actor?.credential_name ? <div className="network-audit-event__meta">credential: {event.actor.credential_name}</div> : null}
                  {parameters.length ? <div className="network-audit-event__parameters"><span>Параметры</span>{parameters.map(([key, value]) => <code key={key}>{key}={value}</code>)}</div> : null}
                </div>
              </List.Item>
            );
          }}
        />
      )}
      <div className="network-audit__footer">
        {(hasPrevious || hasNext) && <Space>
          <Button onClick={onPrevious} disabled={!hasPrevious || loading}>Предыдущая</Button>
          <Button onClick={onNext} disabled={!hasNext || loading}>Следующая</Button>
        </Space>}
        <Space>
          <Checkbox checked={autoRefresh} onChange={(event) => onAutoRefreshChange(event.target.checked)}>Автообновление · 5 сек.</Checkbox>
          <Button icon={<ReloadOutlined />} onClick={onRefresh} loading={loading}>Обновить</Button>
        </Space>
      </div>
    </div>
  );
}

export default function NetworkPage() {
  const [params, setParams] = useSearchParams();
  const topology = params.get("view") === "topology";

  function changeView(view: string) {
    const next = new URLSearchParams(params);
    if (view === "topology") next.set("view", view);
    else {
      next.delete("view");
      next.delete("route");
      next.delete("link");
    }
    setParams(next);
  }

  return (
    <PageLayout title="RCNet" actions={
      <Segmented
        className="network-views"
        aria-label="Раздел RCNet"
        value={topology ? "topology" : "nodes"}
        onChange={changeView}
        options={[
          { value: "nodes", icon: <ClusterOutlined aria-hidden />, label: "Узлы" },
          { value: "topology", icon: <ApartmentOutlined aria-hidden />, label: "Карта сети" },
        ]}
      />
    }>
      {topology ? <NetworkMap /> : <NetworkAdministration />}
    </PageLayout>
  );
}

function NetworkAdministration() {
  const [modal, modalContext] = Modal.useModal();
  const [notices, noticeContext] = message.useMessage();
  const [nodeSnapshot, setNodeSnapshot] = useState<{ entries: NetworkDoctorNode[]; receivedAt: number; checkedAt: number } | null>(null);
  const nodes = nodeSnapshot?.entries.map((entry) => entry.node) ?? [];
  const [auditEvents, setAuditEvents] = useState<NetworkAuditEvent[]>([]);
  const [auditFilters, setAuditFilters] = useState<AuditFilters>(EMPTY_AUDIT_FILTERS);
  const [auditDraftFilters, setAuditDraftFilters] = useState<AuditFilters>(EMPTY_AUDIT_FILTERS);
  const [auditBefore, setAuditBefore] = useState<string | undefined>();
  const [auditBeforeHistory, setAuditBeforeHistory] = useState<Array<string | undefined>>([]);
  const [auditNextCursor, setAuditNextCursor] = useState<string | undefined>();
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditLoaded, setAuditLoaded] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [auditAutoRefresh, setAuditAutoRefresh] = useState(true);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [credentials, setCredentials] = useState<NetworkPrincipal[]>([]);
  const [loading, setLoading] = useState(true);
  const [credentialsLoading, setCredentialsLoading] = useState(true);
  const [nodesError, setNodesError] = useState<string | null>(null);
  const [credentialsError, setCredentialsError] = useState<string | null>(null);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [jobError, setJobError] = useState<string | null>(null);
  const [selectedJob, setSelectedJob] = useState<NetworkJob | null>(null);
  const [jobLoading, setJobLoading] = useState(false);
  const [reconciling, setReconciling] = useState(false);
  const [enrollmentOpen, setEnrollmentOpen] = useState(false);
  const [enrollmentName, setEnrollmentName] = useState("");
  const [enrollmentNodeId, setEnrollmentNodeId] = useState("");
  const [enrollmentLoading, setEnrollmentLoading] = useState(false);
  const [enrollmentToken, setEnrollmentToken] = useState<EnrollmentToken | null>(null);
  const [credentialOpen, setCredentialOpen] = useState(false);
  const [credentialName, setCredentialName] = useState("");
  const [credentialNodes, setCredentialNodes] = useState<string[]>([]);
  const [credentialScopes, setCredentialScopes] = useState<string[]>(["read"]);
  const [credentialLoading, setCredentialLoading] = useState(false);
  const [credentialToken, setCredentialToken] = useState<string | null>(null);
  const auditRequestRef = useRef(0);
  const auditLoadingRef = useRef(false);
  const jobRequestRef = useRef(0);
  const nodeUpdateRef = useRef(0);
  const nodesRefreshPendingRef = useRef(false);
  const refreshNodes = useCallback(async () => {
    if (nodesRefreshPendingRef.current) return;
    nodesRefreshPendingRef.current = true;
    const generation = nodeUpdateRef.current;
    try {
      let entries: NetworkDoctorNode[];
      let checkedAt: number | null = null;
      let warning: string | null = null;
      try {
        const report = await fetchNetworkDoctor();
        entries = (report.nodes ?? []).map(({ node, issues }) => ({ node, issues: issues ?? [] }));
        const timestamp = Date.parse(report.checked_at);
        if (Number.isFinite(timestamp)) checkedAt = timestamp;
      } catch (error) {
        if (error instanceof ApiError && (error.status === 401 || error.status === 403)) throw error;
        const response = await fetchNetworkNodes();
        entries = (response.nodes ?? []).map((node) => ({ node, issues: [] }));
        warning = "Сведения о сборках сейчас недоступны.";
      }
      if (generation === nodeUpdateRef.current) {
        const receivedAt = Date.now();
        const snapshotTime = checkedAt ?? receivedAt;
        setNodeSnapshot((current) => ({
          entries,
          checkedAt: snapshotTime,
          receivedAt: current?.checkedAt === snapshotTime ? current.receivedAt : receivedAt,
        }));
        setNodesError(warning);
      }
    } catch (error) {
      if (generation === nodeUpdateRef.current) setNodesError(errorMessage(error, "Не удалось обновить состояние узлов."));
    } finally {
      nodesRefreshPendingRef.current = false;
      setLoading(false);
    }
  }, []);

  const loadAudit = useCallback(async (filters: AuditFilters, before?: string): Promise<number | null> => {
    const requestID = auditRequestRef.current + 1;
    auditRequestRef.current = requestID;
    auditLoadingRef.current = true;
    setAuditLoading(true);
    setAuditError(null);
    try {
      const response = await fetchNetworkAudit(auditQuery(filters, before));
      if (requestID !== auditRequestRef.current) return null;
      setAuditEvents(response.events ?? []);
      setAuditNextCursor(response.next_cursor || undefined);
      setAuditLoaded(true);
      return requestID;
    } catch (error) {
      if (requestID !== auditRequestRef.current) return null;
      setAuditError(errorMessage(error, "Не удалось загрузить историю."));
      return null;
    } finally {
      if (requestID === auditRequestRef.current) {
        auditLoadingRef.current = false;
        setAuditLoading(false);
      }
    }
  }, []);

  const refreshAudit = useCallback(() => loadAudit(auditFilters, auditBefore), [auditBefore, auditFilters, loadAudit]);

  const applyAuditFilters = async () => {
    const filters = {
      node: auditDraftFilters.node.trim(),
      action: auditDraftFilters.action.trim(),
      kind: auditDraftFilters.kind.trim(),
      actor: auditDraftFilters.actor.trim(),
    };
    setAuditFilters(filters);
    setAuditBefore(undefined);
    setAuditBeforeHistory([]);
    await loadAudit(filters);
  };

  const resetAuditFilters = async () => {
    setAuditDraftFilters(EMPTY_AUDIT_FILTERS);
    setAuditFilters(EMPTY_AUDIT_FILTERS);
    setAuditBefore(undefined);
    setAuditBeforeHistory([]);
    await loadAudit(EMPTY_AUDIT_FILTERS);
  };

  const loadNextAuditPage = async () => {
    if (!auditNextCursor || auditLoading) return;
    const requestID = await loadAudit(auditFilters, auditNextCursor);
    if (requestID === null || requestID !== auditRequestRef.current) return;
    setAuditBeforeHistory((current) => [...current, auditBefore]);
    setAuditBefore(auditNextCursor);
  };

  const loadPreviousAuditPage = async () => {
    if (auditBeforeHistory.length === 0 || auditLoading) return;
    const previous = auditBeforeHistory[auditBeforeHistory.length - 1];
    const requestID = await loadAudit(auditFilters, previous);
    if (requestID === null || requestID !== auditRequestRef.current) return;
    setAuditBeforeHistory((current) => current.slice(0, -1));
    setAuditBefore(previous);
  };

  const loadCredentials = useCallback(async () => {
    setCredentialsLoading(true);
    setCredentialsError(null);
    try {
      const response = await fetchNetworkCredentials();
      setCredentials(response.credentials ?? []);
    } catch (error) {
      setCredentialsError(errorMessage(error, "Не удалось загрузить credentials."));
    } finally {
      setCredentialsLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshNodes();
    void loadCredentials();
    const timer = window.setInterval(() => void refreshNodes(), NODE_POLL_MS);
    return () => window.clearInterval(timer);
  }, [loadCredentials, refreshNodes]);

  const loadJob = useCallback(async (id: string) => {
    const requestID = ++jobRequestRef.current;
    setJobLoading(true);
    setJobError(null);
    try {
      const detail = await fetchNetworkJob(id);
      if (requestID === jobRequestRef.current) setSelectedJob(detail);
    } catch (error) {
      if (requestID === jobRequestRef.current) setJobError(errorMessage(error, "Не удалось загрузить задание."));
    } finally {
      if (requestID === jobRequestRef.current) setJobLoading(false);
    }
  }, []);

  const openJobById = (id: string) => {
    setSelectedJob(null);
    setSelectedJobId(id);
    setReconciling(false);
    void loadJob(id);
  };

  useEffect(() => {
    if (!selectedJob || jobLoading || reconciling || !["queued", "dispatched", "running"].includes(selectedJob.state)) return;
    const timer = window.setTimeout(() => void loadJob(selectedJob.id), JOB_POLL_MS);
    return () => window.clearTimeout(timer);
  }, [selectedJob, jobLoading, reconciling, loadJob]);

  useEffect(() => {
    if (!historyOpen || !auditLoaded || !auditAutoRefresh || auditLoading) return;
    const poll = window.setInterval(() => {
      if (!auditLoadingRef.current) void refreshAudit();
    }, JOB_POLL_MS);
    return () => window.clearInterval(poll);
  }, [auditAutoRefresh, auditLoaded, auditLoading, historyOpen, refreshAudit]);

  const cancelSelectedJob = async () => {
    if (!selectedJob || selectedJob.cancel_requested || jobLoading) return;
    setJobLoading(true);
    const requestID = ++jobRequestRef.current;
    const jobID = selectedJob.id;
    setReconciling(false);
    try {
      const updated = await cancelNetworkJob(jobID);
      if (requestID !== jobRequestRef.current) return;
      ++jobRequestRef.current;
      setSelectedJob(updated);
      setJobLoading(false);
      notices.success("Запрос на отмену отправлен");
    } catch (error) {
      if (requestID !== jobRequestRef.current) return;
      setJobLoading(false);
      notices.error(errorMessage(error, "Не удалось отменить job."));
    }
  };

  const reconcileSelectedJob = async () => {
    if (!selectedJob || !isWorkflowOperationAction(selectedJob.request.action) || reconciling) return;
    const operationID = selectedJob.id;
    const requestID = ++jobRequestRef.current;
    setReconciling(true);
    setJobLoading(false);
    try {
      const job = await submitNetworkJob({
        node_id: selectedJob.request.node_id,
        action: WORKFLOW_RECONCILE_ACTION,
        args: { operation_id: operationID },
        idempotency_key: createIdempotencyKey(),
        timeout_seconds: DEFAULT_TIMEOUT,
      });
      if (requestID !== jobRequestRef.current) return;
      setSelectedJobId(job.id);
      setSelectedJob(job);
      setReconciling(false);
      setJobLoading(false);
      notices.success("Сверка запущена");
    } catch (error) {
      if (requestID !== jobRequestRef.current) return;
      setReconciling(false);
      setJobLoading(false);
      notices.error(errorMessage(error, "Не удалось запустить сверку результата."));
    }
  };

  const disableNode = (node: NetworkNode) => {
    modal.confirm({
      title: node.disabled ? `Включить ${node.name}?` : `Отключить ${node.name}?`,
      content: node.disabled ? "Агент снова сможет принимать задания." : "Новые задания для узла будут заблокированы.",
      okText: node.disabled ? "Включить" : "Отключить",
      okType: node.disabled ? "primary" : "danger",
      cancelText: "Отмена",
      onOk: async () => {
        try {
          const updated = await setNetworkNodeDisabled(node.id, !node.disabled);
          ++nodeUpdateRef.current;
          setNodeSnapshot((current) => current && ({
            ...current,
            entries: current.entries.map((entry) => entry.node.id === updated.id ? { ...entry, node: updated } : entry),
          }));
          notices.success(updated.disabled ? "Узел отключён" : "Узел включён");
        } catch (error) {
          notices.error(errorMessage(error, "Не удалось изменить состояние узла."));
        }
      },
    });
  };

  const openEnrollment = () => {
    setEnrollmentName("");
    setEnrollmentNodeId("");
    setEnrollmentOpen(true);
  };

  const enroll = async () => {
    const nodeId = enrollmentNodeId.trim();
    if (!enrollmentName.trim() || !isValidNodeId(nodeId) || enrollmentLoading) {
      if (nodeId && !isValidNodeId(nodeId)) notices.error("node_id: 1–64 символа, только латиница, цифры, _, ., -; первый символ — буква или цифра.");
      return;
    }
    setEnrollmentLoading(true);
    try {
      const token = await enrollNetworkNode({ name: enrollmentName.trim(), node_id: nodeId });
      setEnrollmentOpen(false);
      setEnrollmentToken(token);
      notices.success("Одноразовый токен выпущен");
    } catch (error) {
      notices.error(errorMessage(error, "Не удалось выпустить токен enrollment."));
    } finally {
      setEnrollmentLoading(false);
    }
  };

  const openCredential = () => {
    setCredentialName("");
    setCredentialNodes(nodes.length === 1 ? [nodes[0].id] : []);
    setCredentialScopes(["read"]);
    setCredentialOpen(true);
  };

  const createCredential = async () => {
    const body: CreateCredentialRequest = {
      name: credentialName.trim(),
      nodes: credentialNodes,
      scopes: Array.from(new Set(["read", ...credentialScopes])),
    };
    if (!body.name || body.nodes.length === 0 || body.scopes.length === 0 || credentialLoading) return;
    setCredentialLoading(true);
    try {
      const created = await createNetworkCredential(body);
      setCredentials((current) => [created.credential, ...current]);
      setCredentialOpen(false);
      setCredentialToken(created.token);
      notices.success("Credential создана");
    } catch (error) {
      notices.error(errorMessage(error, "Не удалось создать credential."));
    } finally {
      setCredentialLoading(false);
    }
  };

  const revokeCredential = async (credential: NetworkPrincipal) => {
    try {
      await revokeNetworkCredential(credential.id);
      setCredentials((current) => current.filter((item) => item.id !== credential.id));
      notices.success("Credential отозвана");
    } catch (error) {
      notices.error(errorMessage(error, "Не удалось отозвать credential."));
    }
  };

  const changeAuditDraftFilter = (field: keyof AuditFilters, value: string) => {
    setAuditDraftFilters((current) => ({ ...current, [field]: value }));
  };

  const toggleHistory = () => {
    if (!historyOpen) void refreshAudit();
    setHistoryOpen(!historyOpen);
  };

  return (
    <>
      {modalContext}
      {noticeContext}
      <NetworkNodes
        entries={nodeSnapshot?.entries ?? []}
        checkedAt={nodeSnapshot?.checkedAt ?? 0}
        receivedAt={nodeSnapshot?.receivedAt ?? 0}
        loading={loading}
        error={nodesError}
        onRetry={() => void refreshNodes()}
        onEnroll={openEnrollment}
        onToggleNode={disableNode}
      />
      <AppPanel className="network-panel network-history">
        <h2 className="network-history__heading">
          <button type="button" onClick={toggleHistory} aria-expanded={historyOpen} aria-controls="network-history-content">
            История <RightOutlined aria-hidden="true" />
          </button>
        </h2>
        <div id="network-history-content" hidden={!historyOpen}>
          {historyOpen && <AuditPanel
            events={auditEvents}
            filters={auditDraftFilters}
            loading={auditLoading}
            error={auditError}
            hasPrevious={auditBeforeHistory.length > 0}
            hasNext={Boolean(auditNextCursor)}
            autoRefresh={auditAutoRefresh}
            onFilterChange={changeAuditDraftFilter}
            onApply={() => void applyAuditFilters()}
            onReset={() => void resetAuditFilters()}
            onRefresh={() => void refreshAudit()}
            onPrevious={() => void loadPreviousAuditPage()}
            onNext={() => void loadNextAuditPage()}
            onAutoRefreshChange={setAuditAutoRefresh}
            onOpenJob={openJobById}
          />}
        </div>
      </AppPanel>

      <AppPanel className="network-panel network-credentials-panel">
        <div className="network-section-heading"><h2>Доступы агентов</h2><Button data-testid="network-create-credential" icon={<KeyOutlined />} onClick={openCredential}>Создать доступ</Button></div>
        {credentialsError ? <Alert type="warning" showIcon message={credentialsError} action={<Button size="small" onClick={() => void loadCredentials()}>Повторить</Button>} /> : null}
        {credentialsLoading ? <div className="network-panel-loading"><Spin /></div> : credentials.length === 0 ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Scoped credentials ещё не созданы" /> : <div className="network-credentials-list">{credentials.map((credential) => <div className="network-credential" key={credential.id}><div><strong>{credential.name}</strong><small>{credential.nodes.join(", ")} · создана {formatTime(credential.created_at)}</small></div><div className="network-credential__scopes">{credential.scopes.map((scope) => <Tag key={scope}>{scope}</Tag>)}</div><Popconfirm title="Отозвать credential?" description="Агент потеряет доступ сразу после ответа gateway." okText="Отозвать" cancelText="Отмена" onConfirm={() => void revokeCredential(credential)}><Button danger type="text" icon={<DeleteOutlined />} aria-label={`Отозвать ${credential.name}`} /></Popconfirm></div>)}</div>}
        {nodeSnapshot && <DisabledNodes entries={nodeSnapshot.entries} checkedAt={nodeSnapshot.checkedAt} receivedAt={nodeSnapshot.receivedAt} onToggleNode={disableNode} />}
      </AppPanel>

      <Modal open={enrollmentOpen} title="Подключить узел" onCancel={() => setEnrollmentOpen(false)} onOk={() => void enroll()} okText="Выпустить одноразовый токен" cancelText="Отмена" confirmLoading={enrollmentLoading} okButtonProps={{ disabled: !enrollmentName.trim() || !isValidNodeId(enrollmentNodeId.trim()), "data-testid": "network-enrollment-submit" }} destroyOnHidden>
        <div className="network-modal-form"><Alert type="info" showIcon message="Укажите новый node_id. Он должен быть ещё не зарегистрирован в gateway; токен enrollment действует один раз и не хранится в браузере." /><label>Имя агента<Input value={enrollmentName} onChange={(event) => setEnrollmentName(event.target.value)} placeholder="например, velocity-prod" autoFocus /></label><label>Новый node_id<Input value={enrollmentNodeId} onChange={(event) => setEnrollmentNodeId(event.target.value)} placeholder="например, velocity-prod-01" maxLength={64} status={enrollmentNodeId && !isValidNodeId(enrollmentNodeId) ? "error" : undefined} /><Typography.Text type="secondary">1–64 символа: A–Z, a–z, 0–9, _, ., -. Первый символ — буква или цифра.</Typography.Text></label></div>
      </Modal>

      <Modal open={credentialOpen} title="Создать scoped credential" onCancel={() => setCredentialOpen(false)} onOk={() => void createCredential()} okText="Создать и показать токен" cancelText="Отмена" confirmLoading={credentialLoading} okButtonProps={{ disabled: !credentialName.trim() || credentialNodes.length === 0 || credentialScopes.length === 0, "data-testid": "network-credential-submit" }} destroyOnHidden>
        <div className="network-modal-form"><label>Название credential<Input value={credentialName} onChange={(event) => setCredentialName(event.target.value)} placeholder="например, deploy-bot" autoFocus /></label><label>Узлы<Select mode="multiple" value={credentialNodes} onChange={setCredentialNodes} options={[{ value: "*", label: "Все узлы (*) — явно" }, ...nodes.map((node) => ({ value: node.id, label: node.name || node.id }))]} placeholder="Выберите точные id или *" /></label><label>Scopes<Checkbox.Group value={credentialScopes} onChange={(value) => setCredentialScopes(Array.from(new Set(["read", ...value.map(String)])))} options={SCOPES.map((scope) => ({ label: SCOPE_LABELS[scope], value: scope, disabled: scope === "read" }))} /></label><Typography.Paragraph type="secondary">read обязателен для диагностики и остаётся включённым. Добавьте exec для команд, write для файлов, control для сервисов; admin выдаёт управление доступами и требует отдельного решения.</Typography.Paragraph></div>
      </Modal>

      <SecretTokenModal token={enrollmentToken?.token ?? null} title="Токен enrollment" command="rcnet enroll --config /private/path/node.json --enrollment-token-file /private/path/enrollment.token" instructions="Скопируйте токен в /private/path/enrollment.token, выставьте права 0600 и передайте этот файл команде rcnet enroll." onClose={() => setEnrollmentToken(null)} />
      <SecretTokenModal token={credentialToken} title="Токен credential" command="RCNET_URL=https://utils.alexeyav.ru/api/network RCNET_TOKEN_FILE=/private/path/agent.token" instructions="Скопируйте токен в /private/path/agent.token с правами 0600. Передавайте путь через RCNET_TOKEN_FILE; не вставляйте значение токена в команду." onClose={() => setCredentialToken(null)} />
      <JobResultDrawer
        open={selectedJobId !== null}
        job={selectedJob}
        error={jobError}
        loading={jobLoading}
        reconciling={reconciling}
        onClose={() => { ++jobRequestRef.current; setSelectedJobId(null); setSelectedJob(null); setJobError(null); setJobLoading(false); setReconciling(false); }}
        onRefresh={() => { if (selectedJobId) void loadJob(selectedJobId); }}
        onCancel={() => void cancelSelectedJob()}
        onReconcile={() => void reconcileSelectedJob()}
      />
    </>
  );
}
