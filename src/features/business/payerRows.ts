import type { BusinessCounterpartyView, BusinessTenantGroup, BusinessWorkspace } from "./types";

const balanceFields = ["invoicedMinor", "paidMinor", "outstandingMinor", "advanceMinor", "invoiceCount", "unreviewedCount"] as const;
export type TenantGroupRow = BusinessTenantGroup & Pick<BusinessCounterpartyView, typeof balanceFields[number]> & { members: BusinessCounterpartyView[] };
export type PayerRow = BusinessCounterpartyView | TenantGroupRow;

export function payerRows({ counterparties, tenantGroups }: BusinessWorkspace): PayerRow[] {
  if (!tenantGroups?.length) return counterparties;
  const byId = new Map(counterparties.map(party => [party.id, party]));
  const byMember = new Map<string, TenantGroupRow>();
  for (const group of tenantGroups) {
    const row: TenantGroupRow = { ...group, members: [], invoicedMinor: 0, paidMinor: 0, outstandingMinor: 0, advanceMinor: 0, invoiceCount: 0, unreviewedCount: 0 };
    for (const id of group.counterpartyIds) {
      const member = byId.get(id);
      if (!member) continue;
      row.members.push(member);
      for (const field of balanceFields) row[field] += member[field];
      byMember.set(id, row);
    }
  }
  return [...new Set(counterparties.map(party => byMember.get(party.id) ?? party))];
}
