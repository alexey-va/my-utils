import { useId, useState } from "react";
import { Alert, Button, Form, Input, Select } from "antd";
import { ApiError } from "../../api/errors";
import { clearInvoiceNotification, setInvoiceNotification } from "./api";
import { notificationChannelLabels } from "./format";
import type { BusinessInvoiceView, InvoiceNotification } from "./types";

type Channel = InvoiceNotification["channel"];
type Props = { invoice: BusinessInvoiceView; defaultEmail: string; refreshing: boolean; onChanged: () => void };

export default function InvoiceNotificationSection({ invoice, defaultEmail, refreshing, onChanged }: Props) {
  const id = useId();
  const [editing, setEditing] = useState(false);
  const [channel, setChannel] = useState<Channel>("email");
  const [recipient, setRecipient] = useState("");
  const [sentAt, setSentAt] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const mark = invoice.notification;
  const disabled = saving || refreshing;

  function edit() {
    setChannel("email"); setRecipient(defaultEmail); setSentAt("");
    setError(""); setEditing(true);
  }

  async function save() {
    if (disabled || (channel === "email" && !recipient.trim())) return;
    setSaving(true); setError("");
    try {
      await setInvoiceNotification(invoice.id, { channel, recipient: recipient.trim(), sentAt: sentAt ? new Date(sentAt).toISOString() : undefined });
      setEditing(false); onChanged();
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : "Не удалось сохранить отметку. Попробуйте ещё раз.");
    } finally { setSaving(false); }
  }

  async function clear() {
    setSaving(true); setError("");
    try { await clearInvoiceNotification(invoice.id); onChanged(); }
    catch (cause) { setError(cause instanceof ApiError ? cause.message : "Не удалось снять отметку. Попробуйте ещё раз."); }
    finally { setSaving(false); }
  }

  return <section className="business-notification" aria-labelledby={id}>
    <div className="business-notification__header">
      <div><h3 id={id}>Отправка счёта</h3>
        {mark ? <><p>Отправлен {new Date(mark.sentAt).toLocaleString("ru-RU", { dateStyle: "short", timeStyle: "short" })} · {notificationChannelLabels[mark.channel]}</p>{mark.recipient && <p>Получатель · {mark.recipient}</p>}</> : <p>Нет отметки об отправке</p>}
      </div>
      {invoice.isCurrent && !editing && (mark
        ? <Button size="small" loading={saving} disabled={disabled} onClick={clear}>Снять отметку</Button>
        : <Button size="small" disabled={disabled} onClick={edit}>Отметить отправку</Button>)}
    </div>
    {error && <Alert showIcon type="error" message={error} />}
    {editing && !mark && <Form layout="vertical" disabled={disabled} requiredMark={false} onFinish={save}>
      <div className="business-form-grid">
        <Form.Item label="Канал отправки" htmlFor={`${id}-channel`}>
          <Select<Channel> id={`${id}-channel`} autoFocus value={channel} options={Object.entries(notificationChannelLabels).map(([value, label]) => ({ value: value as Channel, label }))} onChange={value => { setChannel(value); setRecipient(value === "email" ? defaultEmail : ""); }} />
        </Form.Item>
        <Form.Item label={channel === "email" ? "Email получателя" : "Получатель (необязательно)"} htmlFor={`${id}-recipient`}>
          <Input id={`${id}-recipient`} type={channel === "email" ? "email" : "text"} required={channel === "email"} value={recipient} onChange={event => setRecipient(event.target.value)} />
        </Form.Item>
      </div>
      <Form.Item label="Дата и время отправки" htmlFor={`${id}-time`} extra="Если оставить пустым, будет записано текущее время.">
        <Input id={`${id}-time`} type="datetime-local" value={sentAt} onChange={event => setSentAt(event.target.value)} />
      </Form.Item>
      <div className="business-notification__actions">
        <Button htmlType="submit" type="primary" loading={saving} disabled={disabled || (channel === "email" && !recipient.trim())}>Сохранить отметку</Button>
        <Button disabled={saving} onClick={() => { setEditing(false); setError(""); }}>Отмена</Button>
      </div>
    </Form>}
  </section>;
}
