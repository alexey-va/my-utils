import { useEffect, useState } from "react";
import { DownloadOutlined } from "@ant-design/icons";
import { Alert, Button, Drawer, Form, Input, Select } from "antd";
import { ApiError } from "../../api/errors";
import { downloadBusinessReconciliation } from "./api";
import { localToday, monthBounds } from "./format";
import type { PayerRow } from "./payerRows";

type Props = { open: boolean; payer: PayerRow; period: string; onClose: () => void };

export default function ReconciliationDrawer({ open, payer, period, onClose }: Props) {
  const group = "members" in payer ? payer : undefined;
  const [selectedId, setSelectedId] = useState(payer.id);
  const [dates, setDates] = useState({ from: "", to: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const invalidRange = dates.from && dates.to && dates.from > dates.to;
  useEffect(() => {
    if (open) {
      const today = localToday();
      setSelectedId(payer.id);
      setDates(period === "all" ? { from: `${today.slice(0, 4)}-01-01`, to: today } : monthBounds(period));
      setError("");
    }
  }, [open, payer.id, period]);

  async function download() {
    const selected = selectedId === payer.id ? payer : group?.members.find(member => member.id === selectedId);
    if (!selected || !dates.from || !dates.to || invalidRange || busy) return;
    setBusy(true);
    setError("");
    try {
      await downloadBusinessReconciliation(selected, dates.from, dates.to);
      onClose();
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : "Не удалось скачать акт сверки. Попробуйте ещё раз.");
    } finally {
      setBusy(false);
    }
  }

  return <Drawer open={open} title="Акт сверки" width="min(480px, 100vw)" rootClassName="business-drawer" onClose={busy ? undefined : onClose} closable={!busy} maskClosable={!busy} keyboard={!busy} destroyOnHidden>
    <p className="business-intro">{payer.name}</p>
    <Form layout="vertical" onFinish={download} disabled={busy} requiredMark={false}>
      {group && <Form.Item label="Договор" htmlFor="reconciliation-contract">
        <Select id="reconciliation-contract" value={selectedId} onChange={setSelectedId} options={[
          { value: group.id, label: "Все договоры" },
          ...group.members.map(member => ({ value: member.id, label: member.name })),
        ]} />
      </Form.Item>}
      <div className="business-form-grid">
        <Form.Item label="С даты" htmlFor="reconciliation-from">
          <Input id="reconciliation-from" type="date" value={dates.from} required max={dates.to || undefined} onChange={event => setDates({ ...dates, from: event.target.value })} />
        </Form.Item>
        <Form.Item label="По дату" htmlFor="reconciliation-to">
          <Input id="reconciliation-to" type="date" value={dates.to} required min={dates.from || undefined} onChange={event => setDates({ ...dates, to: event.target.value })} />
        </Form.Item>
      </div>
      {invalidRange && <Alert showIcon type="warning" message="Дата начала должна быть раньше даты окончания или совпадать с ней." className="business-form-alert" />}
      {error && <Alert showIcon type="error" message={error} className="business-form-alert" />}
      <Button htmlType="submit" type="primary" icon={<DownloadOutlined aria-hidden="true" />} loading={busy} disabled={!dates.from || !dates.to || !!invalidRange}>Скачать PDF</Button>
    </Form>
  </Drawer>;
}
