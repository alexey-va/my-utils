import { Fragment, useId, useState } from "react";
import { ArrowRightOutlined, BankOutlined, DownOutlined, ExclamationCircleOutlined, RightOutlined } from "@ant-design/icons";
import { Button, Empty } from "antd";
import { CounterpartyActivity } from "./CounterpartyActivity";
import { CounterpartyHistory } from "./CounterpartyHistory";
import PaymentPushControl from "./PaymentPushControl";
import { formatDate, formatMoney, formatPeriod, invoiceStatusLabels, monthBounds } from "./format";
import type { PayerRow, TenantGroupRow } from "./payerRows";
import type { BusinessBank, BusinessCounterpartyView, BusinessInvoiceView, BusinessSummary, InvoiceStatus } from "./types";

export function InvoiceStatusLabel({ status }: { status: InvoiceStatus }) {
  return <span className={`business-status business-status--${status}`}><span aria-hidden="true" />{invoiceStatusLabels[status]}</span>;
}

function statementRange({ coverageStart, coverageEnd }: BusinessBank) {
  if (coverageStart && coverageEnd) return `${formatDate(coverageStart)} — ${formatDate(coverageEnd)}`;
  if (coverageStart) return `С ${formatDate(coverageStart)}, конец периода неизвестен`;
  if (coverageEnd) return `По ${formatDate(coverageEnd)}, начало периода неизвестно`;
  return "Период выписки неизвестен";
}

function statementGap(period: string, { coverageStart, coverageEnd }: BusinessBank) {
  if (period === "all" || !coverageStart || !coverageEnd) return "";
  const { from, to } = monthBounds(period);
  if (to < coverageStart || from > coverageEnd) return "За выбранный месяц выписки нет.";
  if (from < coverageStart || to > coverageEnd) return "Выписка охватывает часть выбранного месяца.";
  return "";
}

export function BusinessOverview({ summary, bank, period, archiveOnly, onBank }: { summary: BusinessSummary; bank: BusinessBank; period: string; archiveOnly: boolean; onBank: () => void }) {
  const noPaymentEvidence = summary.unreviewedInvoiceCount > 0 && summary.paidMinor === 0;
  const reconciliationPending = summary.invoiceCount > 0 && !summary.reconciliationComplete;
  const hasStatements = !!(bank.lastSyncedAt || bank.coverageStart || bank.coverageEnd);
  const gap = statementGap(period, bank);
  const balanceNotes = [
    !summary.invoiceCount && (archiveOnly ? "В этом месяце только архивные документы." : "Текущих счетов нет."),
    reconciliationPending && (summary.unreviewedInvoiceCount ? `Не сверено счетов: ${summary.unreviewedInvoiceCount}` : "Сверка не завершена"),
    summary.partialInvoiceCount > 0 && `Частично оплачено: ${summary.partialInvoiceCount}`,
  ].filter(Boolean).join(" · ");

  return <div className="business-overview">
    <section className="business-summary" aria-label="Финансовая сводка">
      <h2>{reconciliationPending ? "Остаток без подтверждения оплаты" : "Остаток к оплате"}</h2>
      <div className="business-balance-line">
        <strong className="business-balance">{formatMoney(summary.outstandingMinor)}</strong>
        {balanceNotes && <p className="business-balance-note">{balanceNotes}</p>}
      </div>
      <dl className="business-totals">
        <div><dt>Выставлено</dt><dd>{formatMoney(summary.invoicedMinor)}<small>Счетов: {summary.invoiceCount}</small></dd></div>
        <div><dt>Оплачено</dt><dd>{noPaymentEvidence ? "Нет данных" : formatMoney(summary.paidMinor)}<small>{noPaymentEvidence ? "Нужна сверка" : `Полностью: ${summary.paidInvoiceCount}`}</small></dd></div>
        <div><dt>Аванс</dt><dd>{noPaymentEvidence && !summary.advanceMinor ? "Нет данных" : formatMoney(summary.advanceMinor)}<small>За все периоды</small></dd></div>
      </dl>
    </section>
    <section className="business-statement" aria-label="Выписка Точки">
      <h2><BankOutlined aria-hidden="true" />Выписка Точки</h2>
      <strong className="business-statement__range">{statementRange(bank)}</strong>
      <p className="business-bank-status">
        <span>{bank.connected ? "Точка подключена" : hasStatements ? "Выписки Точки загружены" : "Сверка с Точкой не подключена"}</span>
        {bank.lastSyncedAt && <span>Обновлено {formatDate(bank.lastSyncedAt)}</span>}
      </p>
      {gap && <p className="business-statement__warning">{gap}</p>}
      {bank.error && <p className="business-statement__warning" role="status">Последняя синхронизация не завершилась. Проверьте подключение.</p>}
      <div className="business-bank-actions">
        <Button onClick={onBank}>{bank.connected ? "Сверить оплаты" : hasStatements ? "Подключить для обновления" : "Подключить банк"}</Button>
        <PaymentPushControl />
      </div>
    </section>
  </div>;
}

function missingPreviousDocuments(row: BusinessCounterpartyView, previousPeriod?: string): string {
  if (row.inactive || !previousPeriod || !row.previousPeriodDocuments) return "";
  const { invoice, act } = row.previousPeriodDocuments;
  if (invoice && act) return "";
  return `${formatPeriod(previousPeriod)}: нет ${!invoice && !act ? "счёта и акта" : !invoice ? "счёта" : "акта"}`;
}

export function GroupContracts({ group, previousPeriod, onOpen }: { group: TenantGroupRow; previousPeriod?: string; onOpen: (id: string) => void }) {
  return <section className="business-contracts" aria-label="Договоры">
    <h2>Договоры</h2>
    <ul>{group.members.map(member => {
      const missing = missingPreviousDocuments(member, previousPeriod);
      return <li key={member.id}>
        <button type="button" className="business-text-button business-contract-link" onClick={() => onOpen(member.id)}>{member.name}<RightOutlined aria-hidden="true" /></button>
        {member.templates.map(template => <span className="business-cell-note" key={template.id}>{template.label}</span>)}
        {member.inactive && <span className="business-cell-note">Неактивен</span>}
        {missing && <span className="business-period-warning"><ExclamationCircleOutlined aria-hidden="true" />{missing}</span>}
      </li>;
    })}</ul>
  </section>;
}

const payerAmountLabels = { invoiced: "Выставлено", paid: "Оплачено", outstanding: "К оплате", advance: "Аванс" };

function PayerAmount({ kind, amount, pending }: { kind: keyof typeof payerAmountLabels; amount: number | null; pending?: boolean }) {
  const valueClass = amount && !pending ? `business-payer-value business-payer-value--${kind}` : "business-muted";
  return <div className="business-money-cell" role="cell">
    <span className="business-payer-label" aria-hidden="true">{pending ? "Остаток" : payerAmountLabels[kind]}</span>
    <span className={valueClass}>{amount === null ? "Не сверено" : formatMoney(amount)}</span>
    {pending && <span className="business-cell-note">Без подтверждения оплаты</span>}
  </div>;
}

export function CounterpartyLedger({ rows, onOpen, onOpenInvoice, previousPeriod, refreshKey = 0, refreshing = false, onChanged = () => undefined }: { rows: PayerRow[]; onOpen: (id: string) => void; onOpenInvoice?: (invoice: BusinessInvoiceView) => void; previousPeriod?: string; refreshKey?: number; refreshing?: boolean; onChanged?: () => void }) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const historyId = useId();
  if (!rows.length) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Плательщики не найдены. Измените поиск или выберите другой период." />;
  return <div className="business-ledger" role="table" aria-label="Плательщики">
    <div className="business-sr-only" role="row">
      <span role="columnheader">Плательщик</span><span role="columnheader">Выставлено</span><span role="columnheader">Оплачено по счетам</span><span role="columnheader">Остаток</span><span role="columnheader">Аванс</span><span role="columnheader">Открыть</span>
    </div>
    {rows.map(row => {
      const group = "members" in row;
      const noPaymentEvidence = row.unreviewedCount > 0 && row.paidMinor === 0;
      const missingDocuments = group
        ? previousPeriod && row.members.some(member => missingPreviousDocuments(member, previousPeriod)) && `Не хватает документов за ${formatPeriod(previousPeriod).toLocaleLowerCase("ru")}`
        : missingPreviousDocuments(row, previousPeriod);
      const description = group ? `Договоров: ${row.members.length}` : row.inn ? `ИНН ${row.inn}` : "Физическое лицо";
      return <Fragment key={row.id}><div className={`business-payer-grid business-ledger__row${expandedId === row.id ? " business-ledger__row--expanded" : ""}${missingDocuments ? " business-ledger__row--missing-documents" : ""}`} role="row">
      <div className="business-payer-name" role="cell">
        <span className="business-payer-monogram" aria-hidden="true">{row.name.replace(/^(ООО|ИП|АО)\s*[«"]?/i, "").slice(0, 2).toUpperCase()}</span>
        <div><button className="business-text-button business-payer-title" onClick={() => onOpen(row.id)}>{row.name}</button><span className="business-cell-note">{description} · счетов: {row.invoiceCount}</span>{!group && row.inactive && <span className="business-cell-note business-inactive-label">Неактивен</span>}{missingDocuments && <span className="business-period-warning"><ExclamationCircleOutlined aria-hidden="true" />{missingDocuments}</span>}<button type="button" className="business-history-toggle" aria-label={`Краткая история ${row.name}`} aria-expanded={expandedId === row.id} aria-controls={`${historyId}-${row.id}`} onClick={() => setExpandedId(value => value === row.id ? null : row.id)}><DownOutlined aria-hidden="true" />Краткая история</button></div>
      </div>
      <PayerAmount kind="invoiced" amount={row.invoicedMinor} />
      <PayerAmount kind="paid" amount={noPaymentEvidence ? null : row.paidMinor} />
      <PayerAmount kind="outstanding" amount={row.outstandingMinor} pending={row.unreviewedCount > 0} />
      <PayerAmount kind="advance" amount={noPaymentEvidence && row.advanceMinor === 0 ? null : row.advanceMinor} />
      <div className="business-row-arrow" role="cell"><Button type="text" icon={<ArrowRightOutlined />} aria-label={`Открыть ${row.name}`} onClick={() => onOpen(row.id)} /></div>
    </div>{expandedId === row.id && <div className="business-inline-history" role="row" id={`${historyId}-${row.id}`}><div role="cell" aria-colspan={6}><CounterpartyHistory counterpartyId={row.id} refreshKey={refreshKey} onOpenInvoice={onOpenInvoice} />{!group && typeof row.inactive === "boolean" && <CounterpartyActivity counterparty={row} refreshing={refreshing} onChanged={onChanged} />}</div></div>}</Fragment>;
    })}
  </div>;
}
