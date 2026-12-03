import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RuntimeProperty } from "../../api/properties";
import PropertiesPage from "./PropertiesPage";

const api = vi.hoisted(() => ({
  fetchProperties: vi.fn(),
  updateProperty: vi.fn(),
}));

vi.mock("../../api/properties", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../api/properties")>();
  return {
    ...actual,
    fetchProperties: api.fetchProperties,
    updateProperty: api.updateProperty,
  };
});

const modelProperty: RuntimeProperty = {
  key: "openrouter.model",
  type: "STRING",
  objectType: null,
  description: "Модель OpenRouter для Telegram-агента.",
  tags: ["agent"],
  value: "openai/gpt-5.6-terra-pro",
  defaultValue: "openai/gpt-5.6-terra",
  editor: "DEFAULT",
  updatedAt: "2026-08-26T17:00:00Z",
  updatedBy: "freedeeml",
};

const telegramProperty: RuntimeProperty = {
  key: "telegram.retry-count",
  type: "INT",
  objectType: null,
  description: "Число повторных попыток Telegram.",
  tags: ["telegram"],
  value: 3,
  defaultValue: 3,
  editor: "DEFAULT",
  updatedAt: null,
  updatedBy: null,
};

afterEach(cleanup);

beforeEach(() => {
  api.fetchProperties.mockReset().mockResolvedValue([modelProperty, telegramProperty]);
  api.updateProperty.mockReset().mockImplementation(async (key: string, value: unknown) => ({
    ...(key === modelProperty.key ? modelProperty : telegramProperty),
    value,
  }));
});

describe("PropertiesPage", () => {
  it("renders flat setting groups and keeps inline save behavior", async () => {
    const { container } = render(<PropertiesPage />);

    expect(await screen.findByRole("heading", { name: "Agent / OpenRouter" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Telegram" })).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(container.querySelectorAll(".properties-editor__group")).toHaveLength(2);
    expect(screen.getByText("2 из 2")).toBeInTheDocument();

    const modelInput = screen.getByDisplayValue("openai/gpt-5.6-terra-pro");
    fireEvent.change(modelInput, { target: { value: "openai/gpt-5.6-terra" } });
    expect(screen.getAllByRole("button", { name: /Сохранить/ })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Сохранить openrouter.model" }));

    await waitFor(() => {
      expect(api.updateProperty).toHaveBeenCalledWith(
        "openrouter.model",
        "openai/gpt-5.6-terra",
      );
    });
  }, 10_000);

  it("filters the flat list without hiding the result count", async () => {
    render(<PropertiesPage />);

    const search = await screen.findByRole("textbox", { name: /Поиск/ });
    fireEvent.change(search, { target: { value: "retry-count" } });

    expect(screen.queryByText("openrouter.model")).not.toBeInTheDocument();
    expect(screen.getByText("telegram.retry-count")).toBeInTheDocument();
    expect(screen.getByText("1 из 2")).toBeInTheDocument();
  });

  it("discloses secondary filters and keeps an active selection visible and clearable", async () => {
    render(<PropertiesPage />);
    await screen.findByText("2 из 2");
    const toggle = screen.getByRole("button", { name: "Фильтры" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();

    fireEvent.click(toggle);
    expect(screen.getByRole("combobox", { name: "Тип" })).toBeInTheDocument();
    const tag = screen.getByRole("combobox", { name: "Тег" });
    fireEvent.mouseDown(tag);
    fireEvent.keyDown(tag, { key: "Enter", keyCode: 13 });
    await screen.findByText("1 из 2");
    fireEvent.click(toggle);

    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(screen.getByText("Agent / OpenRouter", { selector: ".properties-editor__filter-values" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Сбросить фильтры" }));
    expect(screen.getByText("2 из 2")).toBeVisible();
  });

  it("keeps a single filtered-out change reachable", async () => {
    render(<PropertiesPage />);
    const model = await screen.findByDisplayValue(modelProperty.value as string);
    fireEvent.change(model, { target: { value: "draft/model" } });
    fireEvent.change(screen.getByRole("textbox", { name: /Поиск/ }), { target: { value: "retry-count" } });

    expect(screen.queryByText("openrouter.model")).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /Сохранить/ })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Сохранить openrouter.model" }));
    await waitFor(() => expect(api.updateProperty).toHaveBeenCalledWith(modelProperty.key, "draft/model"));
  });

  it("retains the failed draft after a partial bulk save and refreshes clean fields", async () => {
    api.updateProperty.mockRejectedValueOnce(new Error("Temporary failure"));
    render(<PropertiesPage />);
    const model = await screen.findByDisplayValue(modelProperty.value as string);
    const retries = screen.getByRole("spinbutton", { name: telegramProperty.key });
    fireEvent.change(model, { target: { value: "draft/model" } });
    fireEvent.change(retries, { target: { value: "5" } });
    fireEvent.click(screen.getByRole("button", { name: "Сохранить всё (2)" }));

    await waitFor(() => expect(api.updateProperty).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole("button", { name: /Сохраняем|Сохранить всё/ })).not.toBeInTheDocument());
    expect(await screen.findByText("Ошибка сохранения")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Сохранить telegram.retry-count" })).not.toBeInTheDocument();

    api.fetchProperties.mockResolvedValueOnce([modelProperty, { ...telegramProperty, value: 7 }]);
    fireEvent.click(screen.getByRole("button", { name: "Обновить" }));
    await screen.findByDisplayValue("7");
    expect(model).toHaveValue("draft/model");
    fireEvent.click(screen.getByRole("button", { name: "Сохранить openrouter.model" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: /Сохранить/ })).not.toBeInTheDocument());
  }, 15_000);

  it.each([undefined, "Первая\nВторая"])("reconciles an open multiline editor with a refresh (draft %s)", async (draft) => {
    const prompt = { ...modelProperty, editor: "TEXTAREA" as const, key: "agent.prompt", value: "Старая версия" };
    let finishRefresh!: (list: RuntimeProperty[]) => void;
    const refresh = new Promise<RuntimeProperty[]>((resolve) => { finishRefresh = resolve; });
    api.fetchProperties.mockResolvedValue([prompt]);
    render(<PropertiesPage />);

    await screen.findByText("Старая версия");
    const reload = await screen.findByRole("button", { name: "Обновить" });
    api.fetchProperties.mockReturnValueOnce(refresh);
    fireEvent.click(reload);
    fireEvent.click(screen.getByRole("button", { name: /Открыть редактор/ }));
    const editor = screen.getByRole("textbox", { name: prompt.key });
    if (draft) fireEvent.change(editor, { target: { value: draft } });
    const updated = "Новая версия с сервера";
    finishRefresh([{ ...prompt, value: updated }]);
    await screen.findByText(updated, { selector: ".properties-editor__textarea-preview" });
    expect(editor).toHaveValue(draft ?? updated);
  });

  it("keeps a draft edited while its previous save is pending", async () => {
    let resolveUpdate: ((value: RuntimeProperty) => void) | undefined;
    api.updateProperty.mockImplementationOnce((key: string, value: unknown) => new Promise((resolve) => {
      resolveUpdate = resolve;
      expect(key).toBe(modelProperty.key);
      expect(value).toBe("openai/gpt-5.6-luna");
    }));
    render(<PropertiesPage />);

    const modelInput = await screen.findByDisplayValue("openai/gpt-5.6-terra-pro");
    fireEvent.change(modelInput, { target: { value: "openai/gpt-5.6-luna" } });
    fireEvent.click(screen.getByRole("button", { name: "Сохранить openrouter.model" }));
    await waitFor(() => expect(resolveUpdate).toBeTypeOf("function"));

    fireEvent.change(modelInput, { target: { value: "openai/gpt-5.6-sol" } });
    resolveUpdate?.({ ...modelProperty, value: "openai/gpt-5.6-luna" });

    await waitFor(() => expect(screen.getByDisplayValue("openai/gpt-5.6-sol")).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Сохранить openrouter.model" })).toBeEnabled();
  }, 15_000);
});
