import { describe, expect, it } from "vitest";
import { businessTestPayment, businessTestWorkspace } from "./testFixtures";
import { coverageRows, coverageYears, invoiceIssued, serviceDates } from "./invoiceCoverage";

const invoice = businessTestWorkspace().invoices[0];
describe("Invoice service dates", () => {
  it("uses the service interval and keeps revisions with the same number separate", () => {
    const current = { ...invoice, periodStart: "2030-02-01", periodEnd: "2030-08-31" };
    const previous = { ...current, id: "archive", isCurrent: false, periodStart: "2030-08-01" };
    const next = { ...current, id: "next", periodStart: "2030-09-01", periodEnd: "2030-12-31" };
    expect(coverageYears([previous, current, next])).toEqual([2030]);
    expect(coverageRows([previous, next, current], 2030)).toMatchObject([
      { invoice: current, start: 1, end: 8, issued: true, archived: false },
      { invoice: next, start: 8, end: 12, archived: false },
      { invoice: previous, start: 7, end: 8, archived: true },
    ]);
  });

  it("clips to each calendar year including leap days and keeps the original label", () => {
    const dates = { periodStart: "2027-12-31", periodEnd: "2029-01-01" };
    const rows = [{ ...invoice, ...dates }];
    expect(coverageYears(rows)).toEqual([2029, 2028, 2027]);
    expect(coverageRows(rows, 2026)).toEqual([]);
    expect(coverageRows(rows, 2027)[0].start).toBeCloseTo(12 - 1 / 31);
    expect(coverageRows(rows, 2028)[0]).toMatchObject({ start: 0, end: 12, from: dates.periodStart, to: dates.periodEnd });
    expect(coverageRows(rows, 2029)[0].end).toBeCloseTo(1 / 31);
    const leap = coverageRows([{ ...invoice, periodStart: "2028-02-29", periodEnd: "2028-02-29" }], 2028)[0];
    expect(leap.end - leap.start).toBeCloseTo(1 / 29);
  });

  it("uses the billing month only for missing bounds and rejects incomplete or impossible dates", () => {
    const empty = { ...invoice, period: "2028-02", periodStart: "", periodEnd: "" };
    expect(serviceDates(empty)).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    for (const fields of [
      { period: "2028-13" }, { periodStart: "2028-02-01" }, { periodEnd: "2028-02-02" },
      { periodStart: "2027-02-29", periodEnd: "2027-03-01" },
      { periodStart: "2028-03-02", periodEnd: "2028-03-01" },
    ]) expect(coverageYears([{ ...empty, ...fields }])).toEqual([]);
  });

  it("requires confirmed issuance, including the bank document ID for bank invoices", () => {
    const bank = { ...invoice, provider: "tochka" as const };
    expect(invoiceIssued({ ...invoice, providerState: "imported" })).toBe(true);
    expect(invoiceIssued(bank)).toBe(false);
    expect(invoiceIssued({ ...bank, bankDocumentId: "done" })).toBe(true);
    expect(invoiceIssued({ ...bank, providerState: "rejected", bankDocumentId: "attempt" })).toBe(false);
  });
});

describe("Payment parts on the calendar", () => {
  const items = ["январь", "февраль", "март", "апрель"].map(month => ({
    ...invoice.items[0], description: `Плата за ${month} 2030 г.`, priceMinor: 10000, amountMinor: 10000,
  }));
  const transfers = [
    businessTestPayment({ id: "p1", date: "2030-03-10", amountMinor: 20000 }),
    businessTestPayment({ id: "p2", date: "2030-05-04", amountMinor: 10000, description: "По сч №101 от 01.05.2030г." }),
  ];
  const bill = { ...invoice, status: "partial" as const, period: "2030-01", periodStart: "2030-01-01", periodEnd: "2030-04-30",
    amountMinor: 40000, paidMinor: 30000, outstandingMinor: 10000, items, issueDate: "2030-05-01",
    allocations: transfers.map(p => ({ id: "a" + p.id, invoiceId: invoice.id, paymentId: p.id, automatic: false, amountMinor: p.amountMinor })) };
  const earlier = { ...bill, id: "first", issueDate: "2030-03-01", isCurrent: false, number: "100", items: items.slice(0, 2),
    amountMinor: 20000, periodEnd: "2030-02-28" };
  const later = { ...bill, id: "last", isCurrent: false, items: items.slice(-1), amountMinor: 10000, periodStart: "2030-04-01" };
  const archived = [earlier, { ...earlier, id: "revision" }, later];

  it("can identify a gap between reconciled archived items without changing invoice allocations", () => {
    const [row] = coverageRows([bill, ...archived], 2030, transfers);
    expect(row.segments).toEqual([
      { start: 0, end: 2, state: "paid" }, { start: 2, end: 3, state: "unpaid" }, { start: 3, end: 4, state: "paid" },
    ]);
    expect(row.paymentNote).toContain("Март");
    expect(row.invoice.allocations).toHaveLength(2);
  });

  it("never guesses the month from the remainder, a partial transfer or an ambiguous archive", () => {
    const partial = [{ start: 0, end: 4, state: "partial" }];
    expect(coverageRows([bill], 2030, transfers)[0].segments).toEqual(partial);
    expect(coverageRows([bill, ...archived], 2030, [transfers[0]])[0].segments).toEqual(partial);
    for (const change of [{ amountMinor: 30000 }, { description: "Аренда" }, { counterpartyId: "another" }]) {
      expect(coverageRows([bill, ...archived], 2030, [transfers[0], { ...transfers[1], ...change }])[0].segments).toEqual(partial);
    }
    for (const description of ["По сч №101 от 01.05.2030 за март", "По сч №101 от 01.05.2030 и сч №104 от 03.05.2030"]) {
      expect(coverageRows([bill, ...archived], 2030, [transfers[0], { ...transfers[1], description }])[0].segments).toEqual(partial);
    }
    const anotherPeriod = { ...earlier, id: "ambiguous", periodStart: "2030-02-01", periodEnd: "2030-03-31" };
    expect(coverageRows([bill, ...archived, anotherPeriod], 2030, transfers)[0].segments).toEqual(partial);
    expect(coverageRows([bill, ...archived], 2030, [{ ...transfers[0], description: "По сч №104 от 02.03.2030" }, transfers[1]])[0].segments).toEqual(partial);
    const conflict = { ...later, id: "conflict", periodStart: "2030-03-01" };
    expect(coverageRows([bill, ...archived, conflict], 2030, transfers)[0].segments).toEqual(partial);
  });

  it("distinguishes unsynced, unmatched, paid, archived and unconfirmed requests", () => {
    const segment = (fields: Partial<typeof invoice>) => coverageRows([{ ...invoice, ...fields }], 2026)[0].segments[0]?.state;
    expect(segment({ status: "unreviewed" })).toBe("unknown");
    expect(segment({ status: "unmatched" })).toBe("unpaid");
    expect(segment({ status: "paid" })).toBe("paid");
    expect(segment({ isCurrent: false, status: "unmatched" })).toBe("archived");
    expect(segment({ provider: "tochka", providerState: "unknown" })).toBeUndefined();
  });
});
