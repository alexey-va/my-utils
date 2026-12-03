import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import NetworkPage from "./NetworkPage";
import { groupStatus, nodeGroups, nodeStatus } from "./utils";
import type { NetworkAuditEvent, NetworkDoctorNode, NetworkDoctorReport, NetworkJob, NetworkNode, NetworkJobProgress } from "./types";

const api = vi.hoisted(() => ({
  cancelJob: vi.fn(),
  createCredential: vi.fn(),
  enrollNode: vi.fn(),
  fetchAudit: vi.fn(),
  fetchCredentials: vi.fn(),
  fetchDoctor: vi.fn(),
  fetchJob: vi.fn(),
  fetchNodes: vi.fn(),
  revokeCredential: vi.fn(),
  setNodeDisabled: vi.fn(),
  submitJob: vi.fn(),
}));

vi.mock("./api", () => ({
  cancelNetworkJob: api.cancelJob,
  createNetworkCredential: api.createCredential,
  enrollNetworkNode: api.enrollNode,
  fetchNetworkAudit: api.fetchAudit,
  fetchNetworkCredentials: api.fetchCredentials,
  fetchNetworkDoctor: api.fetchDoctor,
  fetchNetworkJob: api.fetchJob,
  fetchNetworkNodes: api.fetchNodes,
  revokeNetworkCredential: api.revokeCredential,
  setNetworkNodeDisabled: api.setNodeDisabled,
  submitNetworkJob: api.submitJob,
}));

const node: NetworkNode = {
  id: "node-1",
  name: "velocity-prod",
  os: "linux",
  arch: "amd64",
  hostname: "velocity.example",
  version: "1.4.0",
  last_seen: "2026-09-11T09:59:30.000Z",
  roots: ["/srv/velocity"],
  runtimes: ["java-21"],
  actions: ["health.check", "service.restart"],
  labels: { env: "prod" },
  disabled: false,
};

const workflowReconcileAction = "workflow.reconcile";

const job: NetworkJob = {
  id: "job-1",
  request: {
    node_id: node.id,
    action: "health.check",
    args: {},
    idempotency_key: "old-key",
    timeout_seconds: 60,
  },
  principal: "admin",
  state: "queued",
  created_at: "2026-09-11T09:59:00.000Z",
  cancel_requested: false,
};

const doctorReport: NetworkDoctorReport = {
  checked_at: "2026-09-11T10:00:00.000Z",
  protocol: "1.4.0",
  gateway: { revision: "abc123", go_version: "go1.24.0", executable_sha256: "a".repeat(64), workflow_sha256: "b".repeat(64) },
  nodes: [{ node, issues: [] }],
  issues: [],
};

beforeEach(() => {
  vi.resetAllMocks();
  api.fetchNodes.mockResolvedValue({ nodes: [node] });
  api.fetchAudit.mockResolvedValue({ events: [] });
  api.fetchCredentials.mockResolvedValue({ credentials: [] });
  api.fetchDoctor.mockResolvedValue(doctorReport);
  api.fetchJob.mockResolvedValue(job);
  api.submitJob.mockResolvedValue(job);
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  vi.restoreAllMocks();
});

async function waitForLoadedPage() {
  await screen.findByText(node.name, { selector: ".network-node__name" });
}

describe("NetworkPage", () => {
  it("uses the gateway heartbeat boundaries, including missing and disabled nodes", () => {
    const now = Date.parse("2026-09-11T10:00:00Z");
    const entry = (age: number) => ({ node: { ...node, last_seen: new Date(now - age).toISOString() }, issues: [] });
    expect(nodeStatus(entry(45_000), now)).toBe("online");
    expect(nodeStatus(entry(45_001), now)).toBe("stale");
    expect(nodeStatus(entry(120_000), now)).toBe("stale");
    expect(nodeStatus(entry(120_001), now)).toBe("offline");
    expect(nodeStatus({ ...entry(0), issues: [{ code: "stale", severity: "warning", message: "" }] }, now)).toBe("stale");
    for (const last_seen of [null, "0001-01-01T00:00:00Z", "invalid"]) {
      expect(nodeStatus({ node: { ...node, last_seen }, issues: [] }, now)).toBe("unknown");
    }
    expect(nodeStatus({ node: { ...node, last_seen: null }, issues: [{ code: "offline", severity: "error", message: "" }] }, now)).toBe("offline");
    expect(nodeStatus({ node: { ...node, disabled: true }, issues: [] }, now)).toBe("disabled");
  });

  it("pairs only the matching root identity on the same host", () => {
    const entry = (id: string, hostname: string): NetworkDoctorNode => ({ node: { ...node, id, hostname }, issues: [] });
    const main = entry("gercena", "grocer");
    const root = entry("gercena-root", "Grocer.");
    const other = entry("velocity", "grocer");
    expect(nodeGroups([root, other, main])).toEqual([[other], [main, root]]);
    expect(nodeGroups([main, entry("gercena-root", "other")])).toHaveLength(2);
    expect(nodeGroups([main, entry("other-root", "grocer")])).toHaveLength(2);
    for (const host of ["", "localhost", "localhost.localdomain", "127.0.0.1", "::1"]) {
      expect(nodeGroups([entry("node", host), entry("node-root", host)])).toHaveLength(2);
    }
    expect(groupStatus(["online", "offline"])).toBe("partial");
  });

  it("shows a physical node once and reports a late root agent without exposing fingerprints or raw codes", async () => {
    const rootNode = { ...node, id: node.id + "-root", name: "root account", last_seen: "2026-09-11T09:52:30Z" };
    api.fetchDoctor.mockResolvedValue({
      ...doctorReport,
      nodes: [
        { node: { ...node, diagnostics: { build: { revision: "a".repeat(40) }, config_sha256: "b".repeat(64) } }, issues: [{ code: "revision_mismatch", severity: "warning" }, { code: "helpers_mismatch", severity: "warning" }] },
        { node: rootNode, issues: [{ code: "offline", severity: "error" }] },
        { node: { ...node, id: "disabled", name: "Старый узел", disabled: true }, issues: [] },
      ],
    });
    render(<NetworkPage />);
    const list = await screen.findByRole("list", { name: "Состояние узлов" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
    expect(within(list).getByText(node.name)).toBeVisible();
    expect(within(list).getByText("Частично на связи")).toBeVisible();
    expect(list).toHaveTextContent("Последний отклик агента с правами root — 7 минут назад");
    expect(list).toHaveTextContent("Обновите сборку и служебные модули основного агента до версии шлюза");
    for (const value of ["root account", "Старый узел", node.hostname, "revision_mismatch", "b".repeat(64), "устаревшая версия"]) {
      expect(list).not.toHaveTextContent(value);
    }
    expect(screen.getByText("Отключённые узлы")).toBeVisible();
    expect(screen.getByRole("button", { name: "История" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Выполнить действие")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Обновить/ })).not.toBeInTheDocument();
    expect(api.fetchAudit).not.toHaveBeenCalled();
  });

  it("ages the last response while a refresh is pending and does not overlap requests", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(doctorReport.checked_at));
    const pending = deferred<NetworkDoctorReport>();
    api.fetchDoctor.mockResolvedValueOnce(doctorReport).mockReturnValue(pending.promise);
    render(<NetworkPage />);
    await act(async () => {});
    expect(screen.getByText("На связи")).toBeVisible();
    await act(async () => { await vi.advanceTimersByTimeAsync(31_000); });
    expect(screen.getByText("Отклик задерживается")).toBeVisible();
    await act(async () => { await vi.advanceTimersByTimeAsync(61_000); });
    expect(screen.getByText("Нет связи")).toBeVisible();
    expect(api.fetchDoctor).toHaveBeenCalledTimes(2);
    await act(async () => {
      pending.resolve({ ...doctorReport, checked_at: new Date().toISOString(), nodes: [{ node: { ...node, last_seen: new Date().toISOString() }, issues: [] }] });
      await pending.promise;
    });
    expect(screen.getByText("На связи")).toBeVisible();
    expect(screen.getByText("только что")).toBeVisible();
    expect(api.fetchAudit).not.toHaveBeenCalled();
  }, 15000);

  it("falls back to node heartbeats and explains missing information", async () => {
    api.fetchDoctor.mockRejectedValue(new Error("Unavailable"));
    api.fetchNodes.mockResolvedValue({ nodes: [{ ...node, last_seen: null }] });
    render(<NetworkPage />);
    await waitForLoadedPage();
    expect(screen.getByText("Связь неизвестна")).toBeVisible();
    expect(screen.getByText("Нет данных о последнем отклике")).toBeVisible();
    expect(screen.getByText("Сведения о сборках сейчас недоступны.")).toBeVisible();
  });

  it("keeps retired nodes available for explicit reactivation", async () => {
    api.fetchDoctor.mockResolvedValue({ ...doctorReport, nodes: [{ node: { ...node, disabled: true }, issues: [] }] });
    api.setNodeDisabled.mockResolvedValue(node);
    render(<NetworkPage />);
    expect(await screen.findByText("Все узлы отключены")).toBeVisible();
    fireEvent.click(screen.getByText("Отключённые узлы"));
    fireEvent.click(screen.getByRole("button", { name: "Включить" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Включить" }));
    await waitFor(() => expect(api.setNodeDisabled).toHaveBeenCalledWith(node.id, false));
    expect(await screen.findByRole("list", { name: "Состояние узлов" })).toHaveTextContent(node.name);
  });

  it("enrolls a new node id even when the gateway has no registered nodes", async () => {
    const token = "one-time-enrollment-token";
    api.fetchDoctor.mockResolvedValue({ ...doctorReport, nodes: [] });
    api.enrollNode.mockResolvedValue({ name: "velocity-prod", node_id: "velocity-prod-01", token, expires_at: "2026-09-11T10:10:00Z" });

    render(<NetworkPage />);

    await waitFor(() => expect(screen.getByRole("button", { name: "Подключить узел" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Подключить узел" }));
    fireEvent.change(await screen.findByPlaceholderText("например, velocity-prod"), { target: { value: "velocity-prod" } });
    fireEvent.change(screen.getByPlaceholderText("например, velocity-prod-01"), { target: { value: "velocity-prod-01" } });
    fireEvent.click(screen.getByTestId("network-enrollment-submit"));

    await waitFor(() => expect(api.enrollNode).toHaveBeenCalledWith({ name: "velocity-prod", node_id: "velocity-prod-01" }));
    expect(screen.getByText(token)).toBeInTheDocument();
    const secretModal = screen.getByText("Секрет показывается один раз").closest(".ant-modal");
    expect(secretModal).not.toBeNull();
    expect(within(secretModal as HTMLElement).getByText(/rcnet enroll --config/)).not.toHaveTextContent(token);
  }, 15000);

  it("refreshes an open running job independently of the collapsed or paged history", async () => {
    mockJobEvents(job);
    api.fetchJob.mockResolvedValueOnce(job).mockResolvedValueOnce({
      ...job,
      state: "succeeded",
      result: { ok: true, stdout: "gateway ok", exit_code: 0 },
    });
    render(<NetworkPage />);
    await openHistory();
    vi.useFakeTimers();
    fireEvent.click(screen.getByRole("button", { name: "Открыть задание" }));
    await act(async () => {});
    expect(screen.getByText("В очереди")).toBeVisible();
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(screen.getByText("gateway ok")).toBeVisible();
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(api.fetchJob).toHaveBeenCalledTimes(2);
  }, 15000);

  it("keeps the newest job drawer when detail responses finish out of order", async () => {
    const firstJob = { ...job, id: "job-first" };
    const secondJob = { ...job, id: "job-second", request: { ...job.request, idempotency_key: "second-key" } };
    const firstDetail = deferred<NetworkJob>();
    const secondDetail = deferred<NetworkJob>();
    mockJobEvents(firstJob, secondJob);
    api.fetchJob.mockImplementation((jobID: string) => jobID === firstJob.id ? firstDetail.promise : secondDetail.promise);

    render(<NetworkPage />);

    await openHistory();
    const openButtons = await screen.findAllByRole("button", { name: "Открыть задание" });
    fireEvent.click(openButtons[0]);
    await waitFor(() => expect(api.fetchJob).toHaveBeenCalledWith(firstJob.id));
    fireEvent.click(openButtons[1]);
    await waitFor(() => expect(api.fetchJob).toHaveBeenCalledWith(secondJob.id));

    await act(async () => {
      secondDetail.resolve({ ...secondJob, result: { ok: true, stdout: "newest detail" } });
      await secondDetail.promise;
    });
    expect(screen.getByText("newest detail")).toBeInTheDocument();

    await act(async () => {
      firstDetail.resolve({ ...firstJob, result: { ok: true, stdout: "stale detail" } });
      await firstDetail.promise;
    });
    expect(screen.getByText("newest detail")).toBeInTheDocument();
    expect(screen.queryByText(firstJob.id)).not.toBeInTheDocument();
    expect(screen.queryByText("stale detail")).not.toBeInTheDocument();
  }, 15000);

  it("does not treat a successful workflow job as delivery or activation proof", async () => {
    const operationID = "a".repeat(64);
    const operationJob: NetworkJob = {
      ...job,
      id: operationID,
      state: "succeeded",
      request: { ...job.request, action: "workflow.deploy", args: { runtimes: ["velocity"] }, timeout_seconds: 1_800 },
      result: {
        ok: true,
        data: {
          operation_id: operationID,
          delivery: "unknown",
          activation: "unknown",
          files: [{ runtime: "velocity", path: "plugins/example.jar", expected_sha256: "a".repeat(64), actual_sha256: "b".repeat(64), status: "changed" }],
          next_steps: ["inspect_operation_evidence"],
        },
      },
    };
    mockJobEvents(operationJob);
    api.fetchJob.mockResolvedValue(operationJob);

    render(<NetworkPage />);

    await waitForLoadedPage();
    await openHistory();
    fireEvent.click(await screen.findByRole("button", { name: "Открыть задание" }));
    expect(await screen.findByTestId("network-workflow-evidence")).toBeInTheDocument();
    expect(screen.getByTestId("network-workflow-evidence")).not.toHaveTextContent(operationID);
    expect(screen.getByTestId("network-workflow-unconfirmed")).toHaveTextContent("не подтверждает доставку или активацию");
    expect(screen.getByText("Изменён")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Сверить результат/ })).toBeInTheDocument();
  }, 15000);

  it("keeps another drawer selected while a workflow reconciliation is queued", async () => {
    const operationID = "c".repeat(64);
    const operationJob: NetworkJob = {
      ...job,
      id: operationID,
      state: "failed",
      request: { ...job.request, action: "workflow.restart", args: { runtimes: ["velocity"] }, timeout_seconds: 1_800 },
      result: { ok: false, error: "operation interrupted", data: { operation_id: operationID, delivery: "unknown", activation: "unknown" } },
    };
    const secondJob: NetworkJob = { ...job, id: "job-second", request: { ...job.request, idempotency_key: "second-key" }, state: "succeeded", result: { ok: true, stdout: "second detail" } };
    const reconcileJob: NetworkJob = {
      ...job,
      id: "d".repeat(64),
      state: "queued",
      request: { ...job.request, action: workflowReconcileAction, args: { operation_id: operationID } },
    };
    const reconcile = deferred<NetworkJob>();
    mockJobEvents(operationJob, secondJob);
    api.fetchJob.mockImplementation((jobID: string) => Promise.resolve(jobID === operationID ? operationJob : secondJob));
    api.submitJob.mockReturnValue(reconcile.promise);

    render(<NetworkPage />);

    await waitForLoadedPage();
    await openHistory();
    const openButtons = await screen.findAllByRole("button", { name: "Открыть задание" });
    fireEvent.click(openButtons[0]);
    await waitFor(() => expect(api.fetchJob).toHaveBeenCalledWith(operationID));
    await screen.findByTestId("network-workflow-evidence");
    await screen.findByRole("button", { name: /Сверить результат/ });
    fireEvent.click(screen.getByRole("button", { name: /Сверить результат/ }));
    await waitFor(() => expect(api.submitJob).toHaveBeenCalledTimes(1));
    expect(api.submitJob.mock.calls[0][0]).toMatchObject({
      node_id: node.id,
      action: workflowReconcileAction,
      args: { operation_id: operationID },
      timeout_seconds: 60,
    });
    expect(api.submitJob.mock.calls[0][0].idempotency_key).toMatch(/^[0-9a-f-]{36}$/);

    fireEvent.click(openButtons[1]);
    await waitFor(() => expect(screen.getByText("second detail")).toBeInTheDocument());
    await act(async () => {
      reconcile.resolve(reconcileJob);
      await reconcile.promise;
    });
    expect(screen.getByText("second detail")).toBeInTheDocument();
    expect(screen.queryByText(reconcileJob.id)).not.toBeInTheDocument();
  }, 15000);

  it("does not reopen the job drawer when a closed detail request resolves", async () => {
    const detail = deferred<NetworkJob>();
    mockJobEvents(job);
    api.fetchJob.mockReturnValue(detail.promise);

    render(<NetworkPage />);

    await waitForLoadedPage();
    await openHistory();
    fireEvent.click(await screen.findByRole("button", { name: "Открыть задание" }));
    await waitFor(() => expect(api.fetchJob).toHaveBeenCalledWith(job.id));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByText(job.id)).not.toBeInTheDocument();

    await act(async () => {
      detail.resolve({ ...job, result: { ok: true, stdout: "closed detail" } });
      await detail.promise;
    });
    expect(screen.queryByText(job.id)).not.toBeInTheDocument();
    expect(screen.queryByText("closed detail")).not.toBeInTheDocument();
  }, 30000);

  it("shows current workflow progress and caps a long detail timeline", async () => {
    const events: NetworkJobProgress[] = Array.from({ length: 53 }, (_, index) => ({
      sequence: index + 1,
      at: `2026-09-11T10:00:${String(index).padStart(2, "0")}.000Z`,
      phase: `phase-${index + 1}`,
      status: index === 52 ? "waiting" : ["ok", "ready", "planned", "delivered", "joined"][index % 5],
      target: index === 52 ? "proxyarc" : undefined,
      message: index === 52 ? "Ожидается heartbeat агента" : undefined,
    }));
    const detail: NetworkJob = {
      ...job,
      state: "running",
      progress: events[52],
      events: [null, "malformed", ...events] as unknown as NetworkJobProgress[],
    };
    mockJobEvents({ ...job, state: "running", progress: events[52] });
    api.fetchJob.mockResolvedValue(detail);

    render(<NetworkPage />);

    await openHistory();
    fireEvent.click(await screen.findByRole("button", { name: "Открыть задание" }, { timeout: 15_000 }));
    const progress = await screen.findByTestId("network-job-progress");

    expect(progress.querySelector(".network-job-progress__current")).toHaveTextContent("phase-53");
    expect(progress.querySelector(".network-job-progress__current")).toHaveTextContent("Ожидается heartbeat агента");
    expect(within(progress).getByText("Этапы")).toBeInTheDocument();
    expect(within(progress).getByText("Показаны последние 50 из 53")).toBeInTheDocument();
    expect(progress.querySelector(".network-job-progress__current")).toHaveTextContent("Сервер: proxyarc");
    expect(within(progress).getAllByText("ok", { selector: ".ant-tag" })[0]).toHaveClass("ant-tag-success");
    expect(within(progress).getAllByText("waiting", { selector: ".ant-tag" })[0]).toHaveClass("ant-tag-processing");
    expect(within(progress).getAllByRole("listitem")).toHaveLength(50);
    expect(within(progress).queryByText("phase-1")).not.toBeInTheDocument();
    expect(within(progress).getAllByText("phase-53")).toHaveLength(2);
  }, 15000);

  it("keeps the old gateway detail layout when progress fields are absent", async () => {
    mockJobEvents({ ...job, state: "succeeded" });
    api.fetchJob.mockResolvedValue({ ...job, state: "succeeded", result: { ok: true, stdout: "legacy gateway" } });

    render(<NetworkPage />);

    await openHistory();
    fireEvent.click(await screen.findByRole("button", { name: "Открыть задание" }));
    expect(await screen.findByText("legacy gateway")).toBeInTheDocument();
    expect(screen.queryByTestId("network-job-progress")).not.toBeInTheDocument();
  }, 15000);

  it("keeps a credential token out of listings and storage", async () => {
    const token = "credential-secret-token";
    api.createCredential.mockResolvedValue({ credential: { id: "cred-1", name: "deploy-bot", nodes: [node.id], scopes: ["read"], disabled: false, created_at: "2026-09-11T10:00:00Z" }, token });
    render(<NetworkPage />);

    await waitForLoadedPage();
    fireEvent.click(screen.getByTestId("network-create-credential"));
    fireEvent.change(await screen.findByPlaceholderText("например, deploy-bot"), { target: { value: "deploy-bot" } });
    fireEvent.click(screen.getByTestId("network-credential-submit"));

    await waitFor(() => expect(api.createCredential).toHaveBeenCalledTimes(1));
    expect(screen.getByText(token)).toBeInTheDocument();
    expect(screen.queryByText(token, { selector: ".network-credential *" })).not.toBeInTheDocument();
    expect(localStorage.getItem(token)).toBeNull();
    expect(localStorage.getItem("RCNet_GATEWAY_TOKEN")).toBeNull();

    const secretModal = screen.getByText("Секрет показывается один раз").closest(".ant-modal");
    expect(secretModal).not.toBeNull();
    expect(within(secretModal as HTMLElement).getByText(token)).toBeInTheDocument();
    expect(within(secretModal as HTMLElement).getByText(/RCNET_URL=https:\/\/utils\.alexeyav\.ru\/api\/network/)).not.toHaveTextContent(token);
  }, 15000);

  it("shows a filtered audit event with safe parameters and opens its job detail", async () => {
    api.fetchAudit.mockResolvedValue({
      events: [{
        id: "audit-1",
        timestamp: "2026-09-11T10:00:03.000Z",
        kind: "job.succeeded",
        actor: { id: "web:user-17", name: "Alexey", source: "web" },
        node_id: node.id,
        action: "exec.run",
        job_id: job.id,
        state: "succeeded",
        parameters: { root: "/srv/velocity", executable: "uptime", cwd: "/srv/velocity", job_id: "job-1", phase: "restart", status: "waiting", target: "proxyarc", argv: "must-not-render" },
        message: "Команда завершена",
        exit_code: 0,
      }],
      next_cursor: "audit-cursor-2",
    });
    api.fetchJob.mockResolvedValue({ ...job, state: "succeeded", result: { ok: true, stdout: "up 1 day", exit_code: 0 } });

    render(<NetworkPage />);
    await waitForLoadedPage();
    fireEvent.click(screen.getByRole("button", { name: "История" }));
    const auditPanel = await screen.findByTestId("network-audit");

    await waitFor(() => expect(within(auditPanel).getByText("Команда завершена")).toBeInTheDocument());
    expect(api.fetchAudit).toHaveBeenCalledWith({ limit: 50 });
    expect(within(auditPanel).getByText("Фильтры").closest("details")).not.toHaveAttribute("open");
    expect(within(auditPanel).queryByText("Активность заданий")).not.toBeInTheDocument();
    expect(within(auditPanel).getByText("Alexey")).toBeInTheDocument();
    expect(within(auditPanel).getByText(/root=\/srv\/velocity/)).toBeInTheDocument();
    expect(within(auditPanel).getByText(/executable=uptime/)).toBeInTheDocument();
    expect(within(auditPanel).getByText(/cwd=\/srv\/velocity/)).toBeInTheDocument();
    expect(within(auditPanel).queryByText(/job_id=job-1/)).not.toBeInTheDocument();
    expect(within(auditPanel).getByText(/phase=restart/)).toBeInTheDocument();
    expect(within(auditPanel).getByText(/status=waiting/)).toBeInTheDocument();
    expect(within(auditPanel).getByText(/target=proxyarc/)).toBeInTheDocument();
    expect(within(auditPanel).queryByText("must-not-render")).not.toBeInTheDocument();

    fireEvent.click(within(auditPanel).getByRole("button", { name: "Открыть задание" }));
    await waitFor(() => expect(api.fetchJob).toHaveBeenCalledWith(job.id));
    expect(screen.getByText("up 1 day")).toBeInTheDocument();
    const drawer = screen.getByRole("dialog");
    expect(within(drawer).getByText("stdout")).toBeVisible();
    expect(within(drawer).queryByText("stderr")).not.toBeInTheDocument();
    expect(within(drawer).queryByText("Нет данных")).not.toBeInTheDocument();
  }, 15000);

  it("stops refreshing when history is collapsed and reloads it when reopened", async () => {
    render(<NetworkPage />);
    await openHistory();
    expect(api.fetchAudit).toHaveBeenCalledTimes(1);
    const toggle = screen.getByRole("button", { name: "История" });
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("network-audit")).not.toBeInTheDocument();
    vi.useFakeTimers();
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    expect(api.fetchAudit).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
    await openHistory();
    expect(api.fetchAudit).toHaveBeenCalledTimes(2);
  }, 15000);

  it("applies audit filters and walks to the next cursor page", async () => {
    api.fetchAudit.mockResolvedValue({ events: [], next_cursor: "cursor-2" });
    render(<NetworkPage />);
    await waitForLoadedPage();
    fireEvent.click(screen.getByRole("button", { name: "История" }));
    const auditPanel = await screen.findByTestId("network-audit");
    await waitFor(() => expect(api.fetchAudit).toHaveBeenCalledTimes(1));

    fireEvent.click(within(auditPanel).getByText("Фильтры"));
    fireEvent.change(within(auditPanel).getByPlaceholderText("ID узла"), { target: { value: node.id } });
    fireEvent.change(within(auditPanel).getByPlaceholderText("ID автора"), { target: { value: "web:user-17" } });
    fireEvent.click(within(auditPanel).getByRole("button", { name: "Применить" }));
    await waitFor(() => expect(api.fetchAudit).toHaveBeenCalledTimes(2));
    expect(api.fetchAudit.mock.calls[1][0]).toMatchObject({ node: node.id, actor: "web:user-17", limit: 50 });

    fireEvent.click(within(auditPanel).getByRole("button", { name: "Следующая" }));
    await waitFor(() => expect(api.fetchAudit).toHaveBeenCalledTimes(3));
    expect(api.fetchAudit.mock.calls[2][0]).toMatchObject({ node: node.id, actor: "web:user-17", before: "cursor-2", limit: 50 });
  }, 15000);

  it("keeps the latest audit response when requests finish out of order", async () => {
    const initial = deferred<{ events: NetworkAuditEvent[]; next_cursor?: string }>();
    const filtered = deferred<{ events: NetworkAuditEvent[]; next_cursor?: string }>();
    const poll = deferred<{ events: NetworkAuditEvent[]; next_cursor?: string }>();
    api.fetchAudit.mockReset();
    api.fetchAudit
      .mockImplementationOnce(() => initial.promise)
      .mockImplementationOnce(() => filtered.promise)
      .mockImplementation(() => poll.promise);

    render(<NetworkPage />);
    await waitForLoadedPage();
    fireEvent.click(screen.getByRole("button", { name: "История" }));
    const auditPanel = await screen.findByTestId("network-audit");
    await waitFor(() => expect(api.fetchAudit).toHaveBeenCalledTimes(1));

    fireEvent.click(within(auditPanel).getByText("Фильтры"));
    fireEvent.change(within(auditPanel).getByPlaceholderText("ID автора"), { target: { value: "web:latest" } });
    fireEvent.click(within(auditPanel).getByRole("button", { name: "Применить" }));
    await waitFor(() => expect(api.fetchAudit).toHaveBeenCalledTimes(2));

    vi.useFakeTimers();
    await act(async () => {
      filtered.resolve({ events: [auditEvent("latest", "Новый фильтр")], next_cursor: "latest-cursor" });
      await filtered.promise;
    });
    expect(within(auditPanel).getByText("Новый фильтр")).toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(api.fetchAudit).toHaveBeenCalledTimes(3);
    await act(async () => {
      poll.resolve({ events: [auditEvent("latest", "Новый фильтр")], next_cursor: "latest-cursor" });
      await poll.promise;
    });
    vi.useRealTimers();

    await act(async () => {
      initial.resolve({ events: [auditEvent("stale", "Старый ответ")], next_cursor: "stale-cursor" });
    });
    expect(within(auditPanel).queryByText("Старый ответ")).not.toBeInTheDocument();
    expect(within(auditPanel).getByText("Новый фильтр")).toBeInTheDocument();
    expect(within(auditPanel).getByRole("button", { name: "Следующая" })).toBeEnabled();
  }, 15000);

  it("does not present an empty journal when the audit request fails", async () => {
    api.fetchAudit.mockRejectedValue(new Error("503 Service Unavailable"));
    render(<NetworkPage />);
    await waitForLoadedPage();
    fireEvent.click(screen.getByRole("button", { name: "История" }));
    const auditPanel = await screen.findByTestId("network-audit");

    await waitFor(() => expect(within(auditPanel).getByText("Не удалось загрузить историю.")).toBeInTheDocument());
    expect(within(auditPanel).queryByText("В истории пока нет событий")).not.toBeInTheDocument();
  }, 15000);
});

function auditEvent(id: string, message: string): NetworkAuditEvent {
  return {
    id,
    timestamp: "2026-09-11T10:00:03.000Z",
    kind: "job.succeeded",
    actor: { id: "web:latest", name: "Alexey", source: "web" },
    node_id: node.id,
    action: "exec.run",
    state: "succeeded",
    message,
  };
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function mockJobEvents(...jobs: NetworkJob[]) {
  api.fetchAudit.mockResolvedValue({ events: jobs.map((item) => ({
    ...auditEvent("event-" + item.id, ""),
    action: item.request.action,
    job_id: item.id,
  })) });
}

async function openHistory() {
  fireEvent.click(screen.getByRole("button", { name: "История" }));
  await screen.findByTestId("network-audit");
  await act(async () => {});
}
