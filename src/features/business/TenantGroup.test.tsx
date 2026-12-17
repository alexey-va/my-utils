import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import BusinessPage from "./BusinessPage";
import { businessTestPayment, businessTestWorkspace } from "./testFixtures";

const api = vi.hoisted(() => ({ fetch: vi.fn(), create: vi.fn(), download: vi.fn(), status: vi.fn() }));
vi.mock("./api", () => ({
  fetchBusinessWorkspace: api.fetch, createBusinessInvoice: api.create,
  downloadBusinessReconciliation: api.download, setBusinessCounterpartyStatus: api.status,
}));
const group = { id: "group:demo", name: "Тестовая группа", email: "group@example.test", counterpartyIds: ["legal-a", "legal-b", "legal-c"] };
const names = ["ООО «Первое»", "ООО «Второе»", "ИП Тестов", "Другой арендатор"];

beforeEach(() => {
  const data = businessTestWorkspace();
  data.tenantGroups = [group];
  data.previousPeriod = "2026-10";
  data.counterparties = [...group.counterpartyIds, "other"].map((id, index) => ({
    ...data.counterparties[0], id, name: names[index], inn: `000000000${index}`,
    invoicedMinor: (index + 1) * 10000, outstandingMinor: (index + 1) * 10000,
    inactive: index === 2, previousPeriodDocuments: { invoice: true, act: index !== 1 },
    contacts: [{ email: group.email, note: "", confirmed: true }],
  }));
  data.invoices = data.counterparties.map((payer, index) => ({ ...data.invoices[0], id: `invoice-${index}`, number: String(101 + index), counterpartyId: payer.id }));
  data.payments = data.counterparties.map((payer, index) => businessTestPayment({ id: `payment-${index}`, counterpartyId: payer.id, counterpartyName: payer.name }));
  api.fetch.mockImplementation(async (_period: string, scope?: string) => {
    const ids = scope === group.id ? group.counterpartyIds : scope ? [scope] : data.counterparties.map(party => party.id);
    return { ...data, invoices: data.invoices.filter(row => ids.includes(row.counterpartyId)), payments: data.payments.filter(row => ids.includes(row.counterpartyId)) };
  });
  api.download.mockResolvedValue(undefined);
});
afterEach(() => { cleanup(); vi.resetAllMocks(); });

function page(path: string) {
  render(<MemoryRouter initialEntries={[path]}><BusinessPage /></MemoryRouter>);
}

it("shows one searchable balance and opens combined history and each legal payer", async () => {
  page("/business");
  const directory = within(await screen.findByRole("table", { name: "Плательщики" }));
  expect(directory.getAllByRole("row")).toHaveLength(3);
  expect(directory.queryByRole("button", { name: names[0] })).not.toBeInTheDocument();
  const row = directory.getByRole("button", { name: group.name }).closest<HTMLElement>('[role="row"]')!;
  expect(within(row).getAllByText("600 ₽")).toHaveLength(2);
  expect(within(row).getByText("Не хватает документов за октябрь 2026")).toBeInTheDocument();
  const search = screen.getByRole("textbox", { name: "Поиск в бизнесе" });
  for (const query of [group.name, names[1], "0000000002"]) {
    fireEvent.change(search, { target: { value: query } });
    expect(directory.getAllByRole("row")).toHaveLength(2);
    expect(directory.getByRole("button", { name: group.name })).toBeInTheDocument();
  }
  fireEvent.click(directory.getByRole("button", { name: `Краткая история ${group.name}` }));
  expect(within(await screen.findByRole("region", { name: "Последние счета" })).getAllByRole("listitem")).toHaveLength(3);
  const timeline = within(screen.getByRole("region", { name: "Периоды счетов" }));
  expect(timeline.getAllByRole("button", { name: /Открыть счёт/ })).toHaveLength(3);
  for (const member of names.slice(0, 3)) expect(timeline.getByText(member)).toBeInTheDocument();
  expect(timeline.queryByText(names[3])).not.toBeInTheDocument();
  expect(within(screen.getByRole("region", { name: "Последние поступления" })).getByText(names[1])).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Отметить неактивным" })).not.toBeInTheDocument();

  fireEvent.click(directory.getByRole("button", { name: group.name }));
  expect(await screen.findByRole("heading", { name: group.name })).toBeInTheDocument();
  expect(api.fetch).toHaveBeenCalledWith("all", group.id, expect.any(AbortSignal));
  const contracts = within(screen.getByRole("region", { name: "Договоры" }));
  expect(contracts.getAllByRole("button").map(button => button.textContent)).toEqual(names.slice(0, 3));
  expect(contracts.getByText("Октябрь 2026: нет акта")).toBeInTheDocument();
  expect(contracts.getByText("Неактивен")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: group.email })).toHaveAttribute("href", `mailto:${group.email}`);
  const invoices = within(screen.getByRole("table", { name: "Счета и акты" }));
  expect(invoices.getAllByRole("row")).toHaveLength(4);
  expect(invoices.queryByText(names[3])).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /Поступления/ }));
  expect(within(screen.getByRole("table", { name: "Поступления" })).getAllByRole("row")).toHaveLength(4);
  fireEvent.click(contracts.getByRole("button", { name: names[1] }));
  expect(await screen.findByRole("heading", { name: names[1] })).toBeInTheDocument();
  expect(api.fetch).toHaveBeenCalledWith("all", group.counterpartyIds[1], expect.any(AbortSignal));
  expect(within(screen.getByRole("table", { name: "Поступления" })).getAllByRole("row")).toHaveLength(2);
  expect(screen.getByRole("link", { name: group.email })).toBeInTheDocument();
  fireEvent.click(screen.getByText("Реквизиты, контакты и статус"));
  expect(screen.getAllByText(group.email)).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "Отметить неактивным" }));
  expect(api.status).toHaveBeenCalledWith(group.counterpartyIds[1], true);
}, 15_000);

it("downloads for the whole group or a selected member and preserves the dates on retry", async () => {
  page(`/business?payer=${encodeURIComponent(group.id)}&period=2026-10`);
  fireEvent.click(await screen.findByRole("button", { name: "Акт сверки" }));
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByText("Все договоры")).toBeInTheDocument();
  expect(dialog.getByLabelText("С даты")).toHaveValue("2026-10-01");
  expect(dialog.getByLabelText("По дату")).toHaveValue("2026-10-31");
  fireEvent.change(dialog.getByLabelText("С даты"), { target: { value: "2026-11-01" } });
  expect(dialog.getByRole("button", { name: "Скачать PDF" })).toBeDisabled();
  fireEvent.change(dialog.getByLabelText("С даты"), { target: { value: "2026-09-15" } });
  api.download.mockRejectedValueOnce(new Error("offline"));
  fireEvent.click(dialog.getByRole("button", { name: "Скачать PDF" }));
  expect(await dialog.findByText(/Не удалось скачать акт сверки/)).toBeInTheDocument();
  expect(api.download).toHaveBeenCalledWith(expect.objectContaining({ id: group.id }), "2026-09-15", "2026-10-31");
  fireEvent.mouseDown(dialog.getByLabelText("Договор"));
  fireEvent.click(await screen.findByTitle(names[1]));
  fireEvent.click(dialog.getByRole("button", { name: "Скачать PDF" }));
  await waitFor(() => expect(api.download).toHaveBeenLastCalledWith(expect.objectContaining({ id: group.counterpartyIds[1] }), "2026-09-15", "2026-10-31"));
}, 15_000);

it("requires choosing one of the group's real billing identities for a new invoice", async () => {
  page(`/business?payer=${encodeURIComponent(group.id)}`);
  await screen.findByRole("heading", { name: group.name });
  fireEvent.click(screen.getByRole("button", { name: "Создать счёт" }));
  const dialog = within(await screen.findByRole("dialog"));
  const submit = dialog.getByRole("button", { name: "Создать счёт" });
  expect(submit).toBeDisabled();
  fireEvent.mouseDown(dialog.getByLabelText("Плательщик"));
  expect(screen.queryByTitle(names[3])).not.toBeInTheDocument();
  fireEvent.click(await screen.findByTitle(names[2]));
  api.create.mockRejectedValueOnce(new Error("test"));
  fireEvent.click(submit);
  await waitFor(() => expect(api.create).toHaveBeenCalledWith(expect.objectContaining({ counterpartyId: group.counterpartyIds[2], templateId: "template-1" })));
}, 15_000);
