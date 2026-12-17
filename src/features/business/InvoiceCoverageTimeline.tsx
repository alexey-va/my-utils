import { useId, useState } from "react";
import { DownOutlined } from "@ant-design/icons";
import { formatDate, formatInvoicePeriod, formatMoney, invoiceStatusLabels } from "./format";
import { coverageRows, coverageYears, invoiceIssued, serviceDates, type CoverageRow, type CoverageSegment } from "./invoiceCoverage";
import type { BusinessInvoiceView, BusinessPaymentView } from "./types";
import "./invoiceCoverage.css";

type Props = {
  invoices: BusinessInvoiceView[];
  payments: BusinessPaymentView[];
  names?: ReadonlyMap<string, string>;
  onOpen: (invoice: BusinessInvoiceView) => void;
  initialYear?: number;
};

const months = ["янв", "фев", "мар", "апр", "май", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
const legend: [CoverageSegment["state"], string][] = [
  ["paid", "Оплачено"],
  ["unpaid", "Оплата не найдена"],
  ["partial", "Нет разбивки по месяцам"],
  ["unknown", "Не сверено"],
  ["archived", "Архив"],
];

function CoverageLegend({ rows }: { rows: CoverageRow[] }) {
  const states = new Set(rows.flatMap(row => row.segments.map(segment => segment.state)));
  if (!states.size) return null;
  return <div className="business-coverage__legend" role="group" aria-label="Обозначения на диаграмме">
    {legend.filter(([state]) => states.has(state)).map(([state, label]) => <span key={state}>
      <span className={`business-coverage__swatch business-coverage__swatch--${state}`} aria-hidden="true" />{label}
    </span>)}
  </div>;
}

function invoicePayment({ invoice, archived, issued }: CoverageRow) {
  if (!issued) return {
    status: invoice.providerState === "rejected" ? "Банк отклонил запрос" : "Выставление не подтверждено",
    className: "business-coverage__request",
  };
  if (archived) return { status: `Архив · версия ${invoice.revision}`, amount: formatMoney(invoice.amountMinor) };
  return {
    status: invoiceStatusLabels[invoice.status],
    amount: formatMoney(invoice.amountMinor),
    remainder: invoice.status === "partial" ? `Остаток ${formatMoney(invoice.outstandingMinor)}` : undefined,
    className: `business-status--${invoice.status}`,
  };
}

function CoverageChart({ rows, names, onOpen }: Pick<Props, "names" | "onOpen"> & { rows: CoverageRow[] }) {
  return <div className="business-coverage__chart">
    <div className="business-coverage__axis" aria-hidden="true">
      <span>Счёт и период услуг</span>
      <span className="business-coverage__months">
        {months.map((label, index) => <span key={label} data-number={String(index + 1).padStart(2, "0")}><span>{label}</span></span>)}
      </span>
      <span>{rows[0].archived ? "Сумма и версия" : "Сумма и статус"}</span>
    </div>
    {rows.map(row => {
      const { invoice, issued, archived, segments, paymentNote } = row;
      const name = names?.get(invoice.counterpartyId);
      const period = formatInvoicePeriod(invoice);
      const payment = invoicePayment(row);
      const sent = issued && !archived && invoice.notification?.sentAt ? formatDate(invoice.notification.sentAt) : "";
      const showSplit = segments.some(segment => segment.state === "partial") && invoice.paidMinor > 0 && invoice.outstandingMinor > 0;
      const kind = !issued ? "запрос" : archived ? "архивный счёт" : "счёт";
      const label = [`Открыть ${kind} № ${invoice.number}`, name, period, sent && `Отправлен ${sent}`,
        payment.amount, payment.status, showSplit && `Оплачено ${formatMoney(invoice.paidMinor)}`, payment.remainder, paymentNote].filter(Boolean).join(", ");
      return <button type="button" className="business-coverage__row" key={invoice.id} onClick={() => onOpen(invoice)} aria-label={label}>
        <span className="business-coverage__invoice">
          <strong>{!issued && "Запрос "}№ {invoice.number}</strong>
          {sent && <span className="business-coverage__sent">Отправлен {sent.slice(0, 5)}</span>}
          {name && <span className="business-coverage__payer">{name}</span>}
          <span className="business-coverage__period">{period}</span>
          {paymentNote && <span className="business-coverage__payment-note">{paymentNote}</span>}
        </span>
        <span className="business-coverage__track" aria-hidden="true">
          {months.map(month => <span key={month} />)}
          {segments.map(({ start, end, state }) => <span key={start} className={`business-coverage__bar business-coverage__bar--${state}`}
            style={{ left: `${start / 12 * 100}%`, width: `${(end - start) / 12 * 100}%` }} />)}
        </span>
        <span className="business-coverage__payment">
          {payment.amount && <strong>{payment.amount}</strong>}
          <span className={payment.className}>{payment.status}</span>
          {payment.remainder && <span className="business-coverage__remainder">{payment.remainder}</span>}
          {showSplit && <span className="business-coverage__split" aria-hidden="true">
            <span style={{ flexGrow: invoice.paidMinor }} />
            <span style={{ flexGrow: invoice.outstandingMinor }} />
          </span>}
        </span>
      </button>;
    })}
  </div>;
}

export function InvoiceCoverageTimeline({ invoices, payments, names, onOpen, initialYear }: Props) {
  const id = useId();
  const [selectedYear, setSelectedYear] = useState(initialYear);
  const [showArchive, setShowArchive] = useState(false);
  const years = coverageYears(invoices);
  const year = selectedYear && years.includes(selectedYear) ? selectedYear :
    coverageYears(invoices.filter(invoice => invoice.isCurrent && invoice.status !== "archived" && invoiceIssued(invoice)))[0] ?? years[0];
  const rows = year ? coverageRows(invoices, year, payments) : [];
  const current = rows.filter(row => !row.archived);
  const archive = rows.filter(row => row.archived);
  const missingPeriod = invoices.filter(invoice => !serviceDates(invoice)).length;

  return <section className="business-coverage" aria-labelledby={id}>
    <header className="business-coverage__header">
      <h2 id={id}>Периоды счетов</h2>
      {years.length > 1 ? <label className="business-period-control">
        <select aria-label="Год на диаграмме" value={year} onChange={event => {
          setSelectedYear(Number(event.target.value));
          setShowArchive(false);
        }}>
          {years.map(value => <option key={value} value={value}>{value}</option>)}
        </select>
        <DownOutlined aria-hidden="true" />
      </label> : year && <span>{year}</span>}
      <CoverageLegend rows={showArchive ? rows : current} />
    </header>
    {current.length ? <CoverageChart key={year} rows={current} names={names} onOpen={onOpen} /> :
      <p className="business-coverage__note">{archive.length ? `За ${year} год есть только архивные счета.` :
        invoices.length ? "Не удалось определить периоды услуг по счетам." : "Счетов пока нет."}</p>}
    {archive.length > 0 && <>
      <div className="business-coverage__disclosure">
        <button type="button" aria-expanded={showArchive} aria-controls={`${id}-archive`} onClick={() => setShowArchive(value => !value)}>
          <DownOutlined aria-hidden="true" />{showArchive ? "Скрыть" : "Показать"} архив ({archive.length})
        </button>
        <span>Суммы из архива не входят в баланс.</span>
      </div>
      <div id={`${id}-archive`} className="business-coverage__archive" hidden={!showArchive}>
        {showArchive && <CoverageChart rows={archive} names={names} onOpen={onOpen} />}
      </div>
    </>}
    {rows.length > 0 && missingPeriod > 0 &&
      <p className="business-coverage__note">Счета без точного периода услуг пропущены ({missingPeriod}).</p>}
  </section>;
}
