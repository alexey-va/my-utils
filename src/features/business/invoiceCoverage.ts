import { formatPeriod, monthBounds } from "./format";
import type { BusinessInvoiceView, BusinessPaymentView } from "./types";

export type CoverageSegment = {
  start: number;
  end: number;
  state: "paid" | "unpaid" | "partial" | "unknown" | "archived";
};

export type CoverageRow = {
  segments: CoverageSegment[];
  paymentNote?: string;
  invoice: BusinessInvoiceView;
  start: number;
  end: number;
  from: string;
  to: string;
  issued: boolean;
  archived: boolean;
};

export function invoiceIssued(invoice: BusinessInvoiceView) {
  return invoice.provider === "local" ? ["created", "imported"].includes(invoice.providerState) :
    invoice.providerState === "created" && !!invoice.bankDocumentId;
}

function validDate(value: string) {
  return /^[1-9]\d{3}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(value) &&
    value <= monthBounds(value.slice(0, 7)).to;
}

export function serviceDates(invoice: BusinessInvoiceView) {
  const { periodStart: from, periodEnd: to, period } = invoice;
  if (!from && !to && /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(period)) return monthBounds(period);
  if (!validDate(from) || !validDate(to) || from > to) return null;
  return { from, to };
}

export function coverageYears(invoices: BusinessInvoiceView[]) {
  const years = new Set<number>();
  for (const invoice of invoices) {
    const dates = serviceDates(invoice);
    if (!dates) continue;
    const last = Number(dates.to.slice(0, 4));
    for (let year = Number(dates.from.slice(0, 4)); year <= last; year++) years.add(year);
  }
  return [...years].sort((a, b) => b - a);
}

// Equal-width months. The end includes the last day of service, even in February.
function monthPosition(date: string, inclusiveEnd: boolean) {
  const days = Number(monthBounds(date.slice(0, 7)).to.slice(-2));
  return Number(date.slice(5, 7)) - 1 + (Number(date.slice(-2)) - (inclusiveEnd ? 0 : 1)) / days;
}

// A cumulative invoice can replace an earlier bill plus an invoice with the
// same number for a shorter period. Never assign payments oldest-first.
function reconciledGap(invoice: BusinessInvoiceView, invoices: BusinessInvoiceView[], payments: BusinessPaymentView[]) {
  const { periodStart, periodEnd, issueDate, items, allocations } = invoice;
  if (!allocations?.length || !invoice.templateId || !validDate(issueDate) || !validDate(periodStart) || !validDate(periodEnd) ||
      periodStart.slice(0, 4) !== periodEnd.slice(0, 4) || !periodStart.endsWith("-01") ||
      periodEnd !== monthBounds(periodEnd.slice(0, 7)).to || !/^\d+$/.test(invoice.number)) return;
  const start = monthPosition(periodStart, false), end = monthPosition(periodEnd, true);
  if (items.length !== end - start || items.reduce((sum, item) => sum + item.amountMinor, 0) !== invoice.amountMinor ||
      items.some((item, index) => {
        const month = `${periodStart.slice(0, 4)}-${String(start + index + 1).padStart(2, "0")}`;
        return item.amountMinor <= 0 || !item.description.toLocaleLowerCase("ru").includes(`за ${formatPeriod(month).toLocaleLowerCase("ru")}`);
      })) return;

  const credited = new Set<string>();
  const earlyDescriptions: string[] = [];
  const lateDescriptions: string[] = [];
  let before = 0, after = 0, earliest = issueDate;
  for (const allocation of allocations) {
    const payment = payments.find(p => p.id === allocation.paymentId);
    if (!payment || credited.has(payment.id) || allocation.invoiceId !== invoice.id ||
        payment.counterpartyId !== invoice.counterpartyId || !validDate(payment.date) ||
        payment.currency !== invoice.currency || payment.amountMinor !== allocation.amountMinor || allocation.amountMinor <= 0) return;
    credited.add(payment.id);
    if (payment.date < issueDate) {
      if (/сч(?:[её]т[ау]?)?\.?\s*[№#]?\s*\d/i.test(payment.description)) return;
      earlyDescriptions.push(payment.description);
      if (payment.date < earliest) earliest = payment.date;
      before += allocation.amountMinor;
    } else {
      if ((payment.description.match(/сч(?:[её]т[ау]?)?\.?\s*[№#]?\s*\d/gi) ?? []).length !== 1 ||
          (payment.description.match(/[№#]/g) ?? []).length > 1) return;
      lateDescriptions.push(payment.description);
      const match = payment.description.match(/сч(?:[её]т[ау]?)?\.?\s*№?\s*(\d+)\s+от\s+(\d\d)\.(\d\d)\.(\d{4})/i);
      if (!match || match[1] !== invoice.number || `${match[4]}-${match[3]}-${match[2]}` !== issueDate) return;
      after += allocation.amountMinor;
    }
  }
  if (!before || !after || before + after !== invoice.paidMinor || invoice.amountMinor - invoice.paidMinor !== invoice.outstandingMinor) return;

  // Require exact item/amount matches to both archived service ranges. Two
  // revisions with identical ranges are fine. Competing ranges are ambiguous.
  const ranges = invoices.filter(old => !old.isCurrent && invoiceIssued(old) &&
    old.counterpartyId === invoice.counterpartyId && old.templateId === invoice.templateId &&
    old.currency === invoice.currency && validDate(old.issueDate) && validDate(old.periodStart) && validDate(old.periodEnd) &&
    old.periodStart <= old.periodEnd &&
    old.periodStart.endsWith("-01") && old.periodEnd === monthBounds(old.periodEnd.slice(0, 7)).to);
  const prefix = ranges.filter(old => old.issueDate <= earliest && old.amountMinor === before);
  const suffix = ranges.filter(old => old.issueDate === issueDate && old.number === invoice.number);
  if (!prefix.length || !suffix.length || prefix[0].periodStart !== periodStart || prefix[0].periodEnd >= suffix[0].periodStart || suffix[0].periodEnd !== periodEnd || suffix[0].amountMinor !== after) return;
  for (const group of [prefix, suffix]) {
    const old = group[0];
    const offset = monthPosition(old.periodStart, false) - start;
    const length = monthPosition(old.periodEnd, true) - monthPosition(old.periodStart, false);
    if (group.some(version => version.periodStart !== old.periodStart || version.periodEnd !== old.periodEnd ||
        version.amountMinor !== old.amountMinor || version.items.length !== length ||
        version.items.some((item, i) => item.description !== items[offset + i]?.description || item.amountMinor !== items[offset + i]?.amountMinor)) ||
        old.items.reduce((sum, item) => sum + item.amountMinor, 0) !== old.amountMinor) return;
  }
  const left = monthPosition(prefix[0].periodEnd, true), right = monthPosition(suffix[0].periodStart, false);
  if (left >= right) return;
  // Named months in a transfer can rule out a reconciliation, but never
  // establish it on their own. Keep dates and money separate if they conflict.
  const monthWords = ["январ", "феврал", "март", "апрел", "ма[йяе]", "июн", "июл", "август", "сентябр", "октябр", "ноябр", "декабр"];
  function conflictingMonth(descriptions: string[], from: number, to: number) {
    return monthWords.some((word, index) => (index < from || index >= to) &&
      descriptions.some(text => new RegExp(`(?:^|[^а-яё])${word}`, "i").test(text)));
  }
  if (conflictingMonth(earlyDescriptions, start, left) || conflictingMonth(lateDescriptions, right, end)) return;
  const monthLabel = (index: number) => formatPeriod(`${periodStart.slice(0, 4)}-${String(index + 1).padStart(2, "0")}`).split(" ")[0];
  const label = right === left + 1 ? monthLabel(left) : `${monthLabel(left)}–${monthLabel(right - 1).toLocaleLowerCase("ru")}`;
  return { left, right, label };
}

function paymentParts(invoice: BusinessInvoiceView, start: number, end: number, invoices: BusinessInvoiceView[], payments: BusinessPaymentView[]): Pick<CoverageRow, "segments" | "paymentNote"> {
  if (!invoiceIssued(invoice)) return { segments: [] };
  if (!invoice.isCurrent || invoice.status === "archived") return { segments: [{ start, end, state: "archived" }] };
  if (invoice.status === "partial") {
    const gap = reconciledGap(invoice, invoices, payments);
    if (gap) return {
      segments: [
        { start, end: gap.left, state: "paid" },
        { start: gap.left, end: gap.right, state: "unpaid" },
        { start: gap.right, end, state: "paid" },
      ],
      paymentNote: `${gap.label} без оплаты · оценка по архиву`,
    };
    return { segments: [{ start, end, state: "partial" }], paymentNote: "Оплата не разбита по месяцам" };
  }
  const state = invoice.status === "unmatched" ? "unpaid" : invoice.status === "paid" ? "paid" : "unknown";
  return { segments: [{ start, end, state }] };
}

export function coverageRows(invoices: BusinessInvoiceView[], year: number, payments: BusinessPaymentView[] = []): CoverageRow[] {
  const first = `${year}-01-01`, last = `${year}-12-31`;
  const rows: CoverageRow[] = [];
  for (const invoice of invoices) {
    const dates = serviceDates(invoice);
    if (!dates || dates.from > last || dates.to < first) continue;
    const start = dates.from < first ? 0 : monthPosition(dates.from, false);
    const end = dates.to > last ? 12 : monthPosition(dates.to, true);
    rows.push({
      invoice, ...dates, start, end, ...paymentParts(invoice, start, end, invoices, payments),
      issued: invoiceIssued(invoice),
      archived: !invoice.isCurrent || invoice.status === "archived",
    });
  }
  return rows.sort((a, b) => Number(a.archived) - Number(b.archived) || Number(b.issued) - Number(a.issued) ||
    a.from.localeCompare(b.from) || a.to.localeCompare(b.to) || a.invoice.issueDate.localeCompare(b.invoice.issueDate) ||
    a.invoice.number.localeCompare(b.invoice.number, "ru", { numeric: true }) || a.invoice.id.localeCompare(b.invoice.id));
}
