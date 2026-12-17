# Business workspace

`/business` is an administrator-only feature registered in the shared catalog.
Its owner-scoped API is `/api/admin/business`; the server independently enforces
access. The frontend never ships invoice data or bank credentials as assets.

The surface inherits the existing Graphite, Blue, Violet and Light themes.
The invoice remainder and the bank statement's date range lead into the searchable
payer, document and incoming-payment views. The summary shows partial payments,
unconfirmed balances and global advances alongside the selected period's charges
and invoice payments. Narrow layouts turn ledger rows into readable records. Payer selection
opens all-period history; the URL retains period, payer and selected view.
Invoice creation, reconciliation and bank connection use focused drawers.

The payer invoice view and expanded history share a yearly service timeline.
Each row opens the exact invoice version. The timeline includes the whole
payer or group across periods, independent of filters on the ledger below.
Bars span the inclusive service dates, falling back to the billing month only
when both dates are absent. Requests without confirmed issuance have no bar.
Archived versions are separate and collapsed by default. The balance always comes from invoice allocations. A partial invoice normally
shows a separate monetary split. A calendar gap is labelled as an archive
reconciliation only when the allocated transfers, invoice reference, dates,
contract, itemised amounts and archived ranges agree. It never writes an
allocation. Unreviewed amounts remain distinct from missing payments.

Visible business pages and open invoice/payment details refetch on focus,
visibility restoration, reconnect and every minute. The service timeline
shows the recorded sent date only when an invoice notification exists.
The initial overview includes all periods. A single period picker reflects explicit
month URLs and groups current accounting months (`accountingPeriods`) and months
with only archived documents. The same picker returns to all periods.

When the owner groups several contracts under one tenant, the payer register
shows one row with their combined balances. Search accepts the tenant name,
legal name, or a member's INN. The tenant page shows the shared email, links to
each contract and the server-filtered invoices and receipts for the group.
Each contract retains its own billing identity, documents and activity status.
An invoice created from a group requires choosing the legal payer first.

## Accounting semantics

- Money is integer kopecks. Decimal strings are parsed with exact arithmetic;
  displayed line totals are previews and the server returns authoritative totals.
- Only current invoices contribute to charges. An act accompanies an invoice
  and does not create another receivable. The invoice register lists current
  versions only. Older documents are downloadable in the current invoice’s
  version history.
- Paid totals represent allocations to the selected invoice period. Incoming
  totals represent payment posting dates and are displayed separately. In the
  all-period view, cash totals cover the calendars in `accountingPeriods`, not
  every year of bank history. Legacy cash is excluded from current receipts and
  the payer's last current payment. `historicalReceivedMinor` is a separate,
  excluded amount, shown separately whenever it is nonzero.
- Recognized advances across all current contracts/periods remain separate from
  invoice remainder, including in each payer row. The review amount is
  `unallocatedMinor - advanceMinor`; advances
  are still available for future manual allocation and never reduce another
  contract's balance in the interface.
- The server excludes own-account/tax transfers from the business response.
  The payment list and its navigation count include all returned receipts,
  including unclassified and historical/outside-period rows, in date order.
  Search and pagination apply to this complete list; the allocation action
  opens it without adding a hidden filter. Historical rows do not add to
  current totals. `historical` means an older purpose or
  owner-confirmed legacy receipt; `outside_period` means receipt before current
  accounting months without claiming old invoices were settled. Neither offers
  current allocation. Optional `historicalInvoiceId` links a historical receipt
  to an archived invoice for reference only; the ledger and payment details
  show that document without adding an allocation or changing balances.
- Missing coverage is `Не сверено`, not a zero payment or confirmed debt.
  A missing match means no payment was found in the available Tochka statements;
  it does not establish overdue debt or exclude payments through another bank.
- Imported statements and allocations remain useful without a saved bank token.
  The interface displays their coverage and date and offers connection for updates.
- Historical due dates remain absent when sources do not provide them. A new
  invoice has an optional explicit due date and automatic server numbering.

## Flows and failure states

Create a local PDF for any payer, using its invoice template when available.
Creating via Tochka is available for companies/IPs with a connected bank.
Neither action sends the document to a payer. Rejected requests preserve the
draft; uncertain bank writes disable immediate resubmission and require review.

Invoice details can record an already completed send by email, MAX, WhatsApp
or another channel. The operator chooses the recipient and may enter the
actual send time. By default the server timestamps the mark. Email starts
with the tenant group's address or the payer's confirmed contact.
`/business?view=invoices&notify=pending` lists current invoices with an open
balance and no recorded send. Each mark belongs to the specific invoice
version. Archived versions retain their marks and clearing a current mark
returns the invoice to this list while a balance remains.

Document downloads use the shared authenticated client and its JWT refresh
flow, fetch bytes as a Blob, and revoke temporary object URLs after download.
«Акт сверки» downloads a PDF for an inclusive date range. The tenant page
defaults to all contracts and also offers each member individually. A legal
payer's page opens the form for that payer. The date fields initially cover
the selected month, or the year to date when all periods are displayed.
Bank tokens use password inputs, clear after an attempt or closing the drawer,
and never enter browser storage. Synchronization is manual and date-bounded.

Allocation drawers load all periods so an October invoice can use a later
payment. A user selects the invoice/payment and a positive amount bounded by
both remainders; the server validates again. Reversing an allocation preserves
the payment and makes its amount available again.

Failed initial reads display an error with retry. Failed background refreshes
keep the previous snapshot with a visible warning. Scope changes never show
the previous payer's numbers under a new title.

## Source and verification

`src/features/business/` owns typed payloads, requests, presentation and forms.
`src/api/endpoints.ts` owns paths. `src/api/client.ts` adds a Blob response mode
without a separate authentication implementation. Synthetic fixtures are used
only by tests; the app has no demonstration-data fallback.

Required checks: ESLint, Vitest, production build and diff check. Browser
acceptance covers 1440, 900 and 390px, all four themes, payer drilldown, archived
versions, downloads, draft preservation, bank connection and allocation flows.
Use synthetic local records for mutations; production verification is read-only.
