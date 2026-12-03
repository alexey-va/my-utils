import { useEffect, useId, useState } from "react";
import { Switch } from "antd";
import { enablePaymentPush, preparePaymentPush, removePaymentPushEndpoint, type PaymentPushDevice } from "./paymentPush";

const label = "Уведомления о поступлениях";
const visibleLabel = <span>Уведомления<span className="business-push__purpose"> о поступлениях</span></span>;

export default function PaymentPushControl() {
  const [device, setDevice] = useState<PaymentPushDevice | "install" | "failed" | null>(null);
  const [revision, setRevision] = useState(0);
  const [denied, setDenied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [pendingRemoval, setPendingRemoval] = useState("");
  const id = useId();

  useEffect(() => {
    const controller = new AbortController();
    const refreshPermission = () => setDenied("Notification" in window && Notification.permission === "denied");
    refreshPermission();
    window.addEventListener("focus", refreshPermission);
    document.addEventListener("visibilitychange", refreshPermission);
    preparePaymentPush(controller.signal).then(result => {
      if (!controller.signal.aborted) setDevice(result);
    }).catch(() => {
      if (!controller.signal.aborted) setDevice("failed");
    });
    return () => {
      controller.abort();
      window.removeEventListener("focus", refreshPermission);
      document.removeEventListener("visibilitychange", refreshPermission);
    };
  }, [revision]);

  async function removeEndpoint(endpoint: string) {
    try {
      await removePaymentPushEndpoint(endpoint);
      setPendingRemoval("");
    } catch {
      setPendingRemoval(endpoint);
    }
  }

  async function toggle(checked: boolean) {
    if (!device || typeof device === "string" || busy) return;
    setBusy(true);
    setError("");
    try {
      if (checked) {
        const subscription = await enablePaymentPush(device);
        setDevice({ ...device, subscription });
        setPendingRemoval("");
      } else if (device.subscription) {
        // Stop delivery on this device even if the server is temporarily unreachable.
        await device.subscription.unsubscribe();
        setDevice({ ...device, subscription: null });
        await removeEndpoint(device.subscription.endpoint);
      }
    } catch {
      setDenied(Notification.permission === "denied");
      setError(checked ? "Не удалось включить уведомления. Попробуйте ещё раз." : "Не удалось выключить уведомления. Попробуйте ещё раз.");
    } finally {
      setBusy(false);
    }
  }

  if (!device) return null;
  if (device === "install") return <details className="business-push business-push--install">
    <summary aria-label={label}>{visibleLabel}</summary>
    <p className="business-push__hint">Добавьте My Utils на экран «Домой» через меню «Поделиться» и откройте с иконки.</p>
  </details>;
  if (device === "failed") return <span className="business-push business-push__hint" role="status">Не удалось загрузить настройки уведомлений. <button className="business-push__retry" onClick={() => { setDevice(null); setRevision(value => value + 1); }}>Повторить</button></span>;

  const blocked = denied && !device.subscription;
  const hint = denied ? "Разрешите уведомления My Utils в настройках сайта или устройства." : error;
  return <span className="business-push">
    <label htmlFor={id} className="business-push__switch" title="Показывать на этом устройстве сумму поступления и баланс счёта">
      <Switch id={id} size="small" aria-label={label} aria-describedby={hint || pendingRemoval ? `${id}-hint` : undefined}
        checked={!!device.subscription} loading={busy} disabled={busy || blocked} onChange={toggle} />
      {visibleLabel}
    </label>
    {(hint || pendingRemoval) && <span id={`${id}-hint`} className="business-push__hint" role="status">{hint || <>Уведомления выключены на устройстве. Сервер не подтвердил отключение. <button className="business-push__retry" disabled={busy} onClick={async () => {
      setBusy(true);
      try { await removeEndpoint(pendingRemoval); } finally { setBusy(false); }
    }}>Повторить</button></>}</span>}
  </span>;
}
