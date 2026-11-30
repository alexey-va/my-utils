import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { ApiError } from "../../api/errors";
import BusinessPage from "./BusinessPage";
import { InvoiceDetailDrawer } from "./BusinessDetails";
import { businessTestWorkspace } from "./testFixtures";
import type { InvoiceNotification } from "./types";

const api = vi.hoisted(() => ({ fetch: vi.fn(), set: vi.fn(), clear: vi.fn() }));
vi.mock("./api", () => ({ fetchBusinessWorkspace: api.fetch, setInvoiceNotification: api.set, clearInvoiceNotification: api.clear }));
afterEach(() => { cleanup(); vi.resetAllMocks(); });

const sent: InvoiceNotification = { channel: "email", recipient: "office@example.test", sentAt: "2030-02-08T12:00:00Z" };
const group = { id: "group:example", name: "Учебная группа", email: "group@example.test", counterpartyIds: ["payer-1"] };
const queuePath = `/business?view=invoices&notify=pending&payer=${encodeURIComponent(group.id)}`;
function queue() { render(<MemoryRouter initialEntries={[queuePath]}><BusinessPage /></MemoryRouter>); }

it("keeps archived invoices out of both lists and makes their files available from current invoice history", async () => {
  const data = businessTestWorkspace();
  data.tenantGroups = [group];
  data.counterparties[0].inactive = true;
  const [open, archive] = data.invoices;
  data.invoices = [open, { ...open, id: "partial", number: "102", status: "partial", outstandingMinor: 100 },
    { ...open, id: "paid", number: "103", status: "paid", outstandingMinor: 0 }, { ...open, id: "sent", number: "104", notification: sent },
    { ...archive, documents: [{ ...open.documents[0], id: "archive-file", filename: "previous-invoice.pdf" }] }];
  api.fetch.mockResolvedValue(data);
  queue();
  const ledger = within(await screen.findByRole("table", { name: "Счета и акты" }));
  expect(ledger.getAllByRole("button", { name: /^Счёт №/ }).map(button => button.textContent)).toEqual(["Счёт № 102", "Счёт № 101"]);
  expect(ledger.getAllByText(group.name)).toHaveLength(2);
  expect(ledger.queryByText(data.counterparties[0].name)).not.toBeInTheDocument();
  const search = screen.getByRole("textbox", { name: "Поиск в бизнесе" });
  for (const query of [group.name, data.counterparties[0].name, "102"]) {
    fireEvent.change(search, { target: { value: query } });
    expect(ledger.getByRole("button", { name: "Счёт № 102" })).toBeInTheDocument();
  }
  fireEvent.change(search, { target: { value: "" } });
  expect(ledger.getAllByText("Нет отметки об отправке")).toHaveLength(2);
  expect(screen.getByRole("switch", { name: "Осталось уведомить" })).toBeChecked();
  expect(screen.queryByRole("switch", { name: "Архивные версии" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("switch", { name: "Осталось уведомить" }));
  expect(ledger.getByText("Отправлен 08.02.2030 · Email")).toBeInTheDocument();
  expect(ledger.getByRole("button", { name: "Счёт № 103" })).toBeInTheDocument();
  expect(ledger.queryByRole("button", { name: "Счёт № 100" })).not.toBeInTheDocument();
  expect(screen.queryByRole("switch", { name: "Архивные версии" })).not.toBeInTheDocument();
  fireEvent.click(ledger.getByRole("button", { name: "Счёт № 101" }));
  const detail = within(await screen.findByRole("dialog"));
  expect(await detail.findByText(data.counterparties[0].name)).toBeInTheDocument();
  expect(detail.getByRole("heading", { name: "История версий" })).toBeInTheDocument();
  expect(detail.getByRole("button", { name: "Скачать previous-invoice.pdf" })).toBeInTheDocument();
}, 20_000);

it("uses the group email, retains a rejected edit and refreshes the remaining list after save and clear", async () => {
  const data = businessTestWorkspace();
  data.tenantGroups = [group];
  data.counterparties[0].contacts = [{ email: "legal@example.test", note: "", confirmed: true }];
  api.fetch.mockImplementation(async () => structuredClone(data));
  api.set.mockRejectedValueOnce(new ApiError(503, "Повторите сохранение")).mockImplementation(async (id, draft) => {
    data.invoices = data.invoices.map(invoice => invoice.id === id ? { ...invoice, notification: { ...draft, sentAt: sent.sentAt } } : invoice);
  });
  api.clear.mockImplementation(async (id: string) => { data.invoices = data.invoices.map(invoice => invoice.id === id ? { ...invoice, notification: undefined } : invoice); });
  queue();
  fireEvent.click(await screen.findByRole("button", { name: "Счёт № 101" }));
  const section = within(await screen.findByRole("region", { name: "Отправка счёта" }));
  const mark = section.getByRole("button", { name: "Отметить отправку" });
  await waitFor(() => expect(mark).toBeEnabled());
  fireEvent.click(mark);
  expect(section.getByLabelText("Email получателя")).toHaveValue(group.email);
  fireEvent.change(section.getByLabelText("Email получателя"), { target: { value: sent.recipient } });
  fireEvent.click(section.getByRole("button", { name: "Сохранить отметку" }));
  expect(await section.findByText("Повторите сохранение")).toBeInTheDocument();
  expect(section.getByLabelText("Email получателя")).toHaveValue(sent.recipient);
  fireEvent.click(section.getByRole("button", { name: "Сохранить отметку" }));
  expect(await section.findByText(`Получатель · ${sent.recipient}`)).toBeInTheDocument();
  expect(api.set).toHaveBeenLastCalledWith("invoice-1", { channel: "email", recipient: sent.recipient, sentAt: undefined });
  expect(await screen.findByText(/нет неоплаченных счетов без отметки/i)).toBeInTheDocument();
  fireEvent.click(section.getByRole("button", { name: "Снять отметку" }));
  expect(await section.findByText("Нет отметки об отправке")).toBeInTheDocument();
  expect(api.clear).toHaveBeenCalledWith("invoice-1");
  expect(await screen.findByRole("button", { name: "Счёт № 101" })).toBeInTheDocument();
  expect(api.fetch).toHaveBeenCalledWith("all", group.id, expect.any(AbortSignal));
}, 20_000);

it("keeps an unconfirmed address out of the email field and records an optional messenger recipient and explicit time", async () => {
  const data = businessTestWorkspace();
  data.counterparties[0].contacts = [{ email: "candidate@example.test", note: "Кандидат", confirmed: false }];
  api.fetch.mockResolvedValue(data);
  render(<InvoiceDetailDrawer invoice={data.invoices[0]} onClose={vi.fn()} onChanged={vi.fn()} />);
  const mark = await screen.findByRole("button", { name: "Отметить отправку" });
  await waitFor(() => expect(mark).toBeEnabled());
  fireEvent.click(mark);
  expect(screen.getByLabelText("Email получателя")).toHaveValue("");
  expect(screen.getByRole("button", { name: "Сохранить отметку" })).toBeDisabled();
  fireEvent.mouseDown(screen.getByLabelText("Канал отправки"));
  fireEvent.click(await screen.findByText("MAX"));
  fireEvent.change(screen.getByLabelText("Дата и время отправки"), { target: { value: "2030-02-07T14:00" } });
  fireEvent.click(screen.getByRole("button", { name: "Сохранить отметку" }));
  await waitFor(() => expect(api.set).toHaveBeenCalledWith("invoice-1", { channel: "max", recipient: "", sentAt: new Date("2030-02-07T14:00").toISOString() }));
}, 20_000);
