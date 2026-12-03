import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Button,
  Empty,
  Input,
  InputNumber,
  Select,
  Spin,
  Switch,
  Typography,
  message,
  Space,
  Tag,
} from "antd";
import { EditOutlined, FilterOutlined, ReloadOutlined, SaveOutlined, SearchOutlined } from "@ant-design/icons";
import PageLayout from "../../shared/components/PageLayout";
import { useAppLocale } from "../../shared/appLocale";
import {
  fetchProperties,
  updateProperty,
  type PropertyType,
  type RuntimeProperty,
} from "../../api/properties";
import { ApiError } from "../../api/errors";
import PropertyTextareaModal from "./PropertyTextareaModal";
import {
  parseValueForSave,
  typeColor,
  valueAsString,
  valuesEqual,
} from "./propertyValueUtils";

type RowState = {
  draft: unknown;
  dirty: boolean;
  saving: boolean;
};

const ALL_TYPES: PropertyType[] = ["BOOLEAN", "INT", "LONG", "DOUBLE", "STRING", "OBJECT"];

const TAG_LABELS: Record<string, string> = {
  temporal: "Temporal",
  agent: "Agent / OpenRouter",
  telegram: "Telegram",
  other: "Other",
};

function tagLabel(tag: string): string {
  return TAG_LABELS[tag] ?? tag;
}

function ValueEditor({
  property,
  draft,
  onChange,
  onOpenTextarea,
}: {
  property: RuntimeProperty;
  draft: unknown;
  onChange: (value: unknown) => void;
  onOpenTextarea: () => void;
}) {
  if (property.editor === "TEXTAREA") {
    const text = valueAsString(draft);
    const lineCount = text ? text.split("\n").length : 0;
    return (
      <div className="properties-editor__textarea-cell">
        <Typography.Paragraph
          className="properties-editor__textarea-preview"
          ellipsis={{ rows: 4, expandable: false }}
        >
          {text || "—"}
        </Typography.Paragraph>
        <Typography.Text type="secondary" className="properties-editor__textarea-meta">
          Строк: {lineCount} · символов: {text.length.toLocaleString("ru-RU")}
        </Typography.Text>
        <Button
          type="link"
          icon={<EditOutlined />}
          onClick={(e) => {
            e.stopPropagation();
            onOpenTextarea();
          }}
          className="properties-editor__edit-link"
        >
          Открыть редактор
        </Button>
      </div>
    );
  }

  switch (property.type) {
    case "BOOLEAN":
      return (
        <Switch
          aria-label={property.key}
          checked={Boolean(draft)}
          onChange={(checked) => onChange(checked)}
        />
      );
    case "INT":
    case "LONG":
      return (
        <InputNumber
          aria-label={property.key}
          className="properties-editor__number"
          value={typeof draft === "number" ? draft : Number(draft)}
          onChange={(n) => onChange(n ?? 0)}
          style={{ width: "100%" }}
        />
      );
    case "DOUBLE":
      return (
        <InputNumber
          aria-label={property.key}
          className="properties-editor__number"
          value={typeof draft === "number" ? draft : Number(draft)}
          onChange={(n) => onChange(n ?? 0)}
          step={0.1}
          style={{ width: "100%" }}
        />
      );
    case "OBJECT":
      return (
        <Input.TextArea
          aria-label={property.key}
          rows={4}
          value={
            typeof draft === "string"
              ? draft
              : JSON.stringify(draft, null, 2)
          }
          onChange={(e) => onChange(e.target.value)}
          spellCheck={false}
          className="properties-editor__json"
        />
      );
    default:
      return (
        <Input
          aria-label={property.key}
          value={typeof draft === "string" ? draft : String(draft ?? "")}
          onChange={(e) => onChange(e.target.value)}
        />
      );
  }
}

function matchesSearch(property: RuntimeProperty, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return (
    property.key.toLowerCase().includes(q) ||
    property.description.toLowerCase().includes(q) ||
    property.tags.some((tag) => tag.toLowerCase().includes(q))
  );
}

function primaryTag(property: RuntimeProperty): string {
  return property.tags[0] ?? "other";
}

function PropertyRow({
  property,
  row,
  saveDisabled,
  onChange,
  onSave,
  onOpenTextarea,
}: {
  property: RuntimeProperty;
  row: RowState;
  saveDisabled: boolean;
  onChange: (value: unknown) => void;
  onSave: () => void;
  onOpenTextarea: () => void;
}) {
  return (
    <article
      className={
        row.dirty
          ? "properties-editor__row properties-editor__row--dirty"
          : "properties-editor__row"
      }
    >
      <div className="properties-editor__identity">
        <div className="properties-editor__key-line">
          <code className="properties-editor__key">{property.key}</code>
          <Tag className="properties-editor__type" color={typeColor(property.type)}>
            {property.type}
          </Tag>
        </div>
        {property.description ? (
          <p className="properties-editor__description">{property.description}</p>
        ) : null}
        {property.objectType ? (
          <span className="properties-editor__object-type">{property.objectType}</span>
        ) : null}
      </div>

      <div className="properties-editor__value">
        <ValueEditor
          property={property}
          draft={row.draft}
          onChange={onChange}
          onOpenTextarea={onOpenTextarea}
        />
      </div>

      {row.dirty || row.saving ? (
        <Button
          className="properties-editor__row-action"
          type="primary"
          icon={<SaveOutlined />}
          disabled={row.saving || saveDisabled}
          loading={row.saving}
          aria-label={`Сохранить ${property.key}`}
          onClick={onSave}
        >
          Сохранить
        </Button>
      ) : null}
    </article>
  );
}

export default function PropertiesPage() {
  const locale = useAppLocale();
  const [notices, noticeContext] = message.useMessage();
  const [properties, setProperties] = useState<RuntimeProperty[]>([]);
  const [loading, setLoading] = useState(true);
  const [rows, setRows] = useState<Record<string, RowState>>({});
  const [search, setSearch] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [typeFilter, setTypeFilter] = useState<PropertyType[]>([]);
  const [tagFilter, setTagFilter] = useState<string[]>([]);
  const [textareaKey, setTextareaKey] = useState<string | null>(null);
  const [savingAll, setSavingAll] = useState(false);

  const propertiesRef = useRef(properties);
  propertiesRef.current = properties;
  const rowsRef = useRef(rows);
  rowsRef.current = rows;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const list = await fetchProperties();
      setProperties(list);
      setRows((current) => {
        const next: Record<string, RowState> = {};
        for (const property of list) {
          const previous = current[property.key];
          next[property.key] = previous?.dirty && !valuesEqual(property, previous.draft, property.value)
            ? previous
            : { draft: property.value, dirty: false, saving: false };
        }
        return next;
      });
    } catch (err) {
      notices.error(err instanceof ApiError ? err.message : "Не удалось загрузить свойства");
    } finally {
      setLoading(false);
    }
  }, [notices]);

  useEffect(() => {
    void load();
  }, [load]);

  const allTags = useMemo(
    () => [...new Set(properties.flatMap((p) => p.tags))].sort((a, b) => a.localeCompare(b)),
    [properties],
  );

  const filteredProperties = useMemo(() => {
    return properties.filter((property) => {
      if (!matchesSearch(property, search)) return false;
      if (typeFilter.length > 0 && !typeFilter.includes(property.type)) return false;
      if (tagFilter.length > 0 && !property.tags.some((tag) => tagFilter.includes(tag))) return false;
      return true;
    });
  }, [properties, search, typeFilter, tagFilter]);

  const groupedProperties = useMemo(() => {
    const groups = new Map<string, RuntimeProperty[]>();
    for (const property of filteredProperties) {
      const tag = primaryTag(property);
      const list = groups.get(tag) ?? [];
      list.push(property);
      groups.set(tag, list);
    }
    return [...groups.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([tag, items]) => ({
        tag,
        items: [...items].sort((a, b) => a.key.localeCompare(b.key)),
      }));
  }, [filteredProperties]);

  const activeFilters = [...typeFilter, ...tagFilter.map(tagLabel)];
  const dirtyKeys = Object.keys(rows).filter((key) => rows[key].dirty && !rows[key].saving);
  const singleHiddenKey = dirtyKeys.length === 1 && !filteredProperties.some((p) => p.key === dirtyKeys[0])
    ? dirtyKeys[0] : undefined;
  const saving = savingAll || Object.values(rows).some((row) => row.saving);

  const setDraft = (key: string, draft: unknown) => {
    const property = propertiesRef.current.find((p) => p.key === key);
    const dirty = property ? !valuesEqual(property, draft, property.value) : true;
    setRows((prev) => ({
      ...prev,
      [key]: { ...prev[key], draft, dirty, saving: prev[key]?.saving ?? false },
    }));
  };

  const saveProperty = useCallback(async (key: string, draftOverride?: unknown) => {
    const property = propertiesRef.current.find((p) => p.key === key);
    if (!property) return false;

    const row = rowsRef.current[key];
    const draft = draftOverride ?? row?.draft;
    if (draft === undefined) return false;

    if (draftOverride == null && row && !row.dirty) {
      return true;
    }

    let parsed: unknown;
    try {
      parsed = parseValueForSave(property, draft);
    } catch {
      notices.error(`Невалидный JSON для ${property.key}`);
      return false;
    }

    if (valuesEqual(property, parsed, property.value)) {
      setRows((prev) => ({
        ...prev,
        [key]: { draft: property.value, dirty: false, saving: false },
      }));
      return true;
    }

    setRows((prev) => ({
      ...prev,
      [key]: { ...prev[key], draft, saving: true },
    }));

    try {
      const updated = await updateProperty(key, parsed);
      setProperties((list) => list.map((p) => (p.key === updated.key ? updated : p)));
      setRows((prev) => {
        const current = prev[key];
        if (!current || valuesEqual(updated, current.draft, draft)) {
          return {
            ...prev,
            [key]: { draft: updated.value, dirty: false, saving: false },
          };
        }
        return {
          ...prev,
          [key]: {
            ...current,
            dirty: !valuesEqual(updated, current.draft, updated.value),
            saving: false,
          },
        };
      });
      notices.success(`Сохранено: ${property.key}`);
      return true;
    } catch (err) {
      notices.error(err instanceof ApiError ? err.message : "Ошибка сохранения");
      setRows((prev) => ({
        ...prev,
        [key]: { ...prev[key], saving: false },
      }));
      return false;
    }
  }, [notices]);

  const saveAllDirty = async () => {
    const keys = propertiesRef.current
      .map((p) => p.key)
      .filter((key) => rowsRef.current[key]?.dirty && !rowsRef.current[key]?.saving);
    if (keys.length === 0) return;
    setSavingAll(true);
    try {
      for (const key of keys) {
        await saveProperty(key);
      }
    } finally {
      setSavingAll(false);
    }
  };

  const textareaProperty = textareaKey
    ? properties.find((p) => p.key === textareaKey)
    : undefined;
  const textareaRow = textareaKey ? rows[textareaKey] : undefined;

  return (
    <PageLayout
      title={locale === "ru" ? "Настройки" : "Properties"}
      subtitle="Runtime-настройки приложения"
      actions={
        <Space wrap>
          {savingAll || dirtyKeys.length > 1 || singleHiddenKey ? (
            <Button
              type="primary"
              icon={<SaveOutlined aria-hidden />}
              loading={savingAll}
              disabled={loading}
              aria-label={singleHiddenKey && !savingAll ? `Сохранить ${singleHiddenKey}` : undefined}
              onClick={() => void saveAllDirty()}
            >
              {savingAll ? "Сохраняем…" : singleHiddenKey ? "Сохранить изменение" : `Сохранить всё (${dirtyKeys.length})`}
            </Button>
          ) : null}
          <Button icon={<ReloadOutlined aria-hidden />} onClick={() => void load()} loading={loading} disabled={saving}>
            Обновить
          </Button>
        </Space>
      }
    >
      {noticeContext}
      <section className="properties-editor" aria-label="Runtime-настройки">
        <header className="properties-editor__toolbar">
          <Input
            allowClear
            prefix={<SearchOutlined aria-hidden />}
            aria-label="Поиск по ключу, описанию или тегу"
            placeholder="Поиск настроек"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="properties-editor__search"
          />
          <Button
            className="properties-editor__filter-toggle"
            icon={<FilterOutlined aria-hidden />}
            aria-expanded={filtersOpen}
            aria-controls={filtersOpen ? "properties-filter-fields" : undefined}
            onClick={() => setFiltersOpen((open) => !open)}
          >
            Фильтры
          </Button>
          <span className="properties-editor__result-count" aria-live="polite">
            {filteredProperties.length} из {properties.length}
          </span>
          {filtersOpen || activeFilters.length > 0 ? (
            <div className="properties-editor__filters">
              {filtersOpen ? (
                <div className="properties-editor__filter-fields" id="properties-filter-fields">
                  <Select
                    mode="multiple"
                    allowClear
                    aria-label="Тип"
                    placeholder="Все типы"
                    value={typeFilter}
                    onChange={setTypeFilter}
                    options={ALL_TYPES.map((type) => ({ label: type, value: type }))}
                  />
                  <Select
                    mode="multiple"
                    allowClear
                    aria-label="Тег"
                    placeholder="Все теги"
                    value={tagFilter}
                    onChange={setTagFilter}
                    options={allTags.map((tag) => ({ label: tagLabel(tag), value: tag }))}
                  />
                </div>
              ) : (
                <span className="properties-editor__filter-values">{activeFilters.join(" · ")}</span>
              )}
              {activeFilters.length > 0 ? (
                <Button type="link" className="properties-editor__reset" onClick={() => {
                  setTypeFilter([]);
                  setTagFilter([]);
                }}>
                  Сбросить фильтры
                </Button>
              ) : null}
            </div>
          ) : null}
        </header>

        <div className="properties-editor__content" aria-busy={loading}>
          {loading && properties.length === 0 ? (
            <div className="properties-editor__loading"><Spin /></div>
          ) : groupedProperties.length === 0 ? (
            <Empty description="Нет свойств по фильтрам" />
          ) : (
            groupedProperties.map(({ tag, items }) => (
              <section className="properties-editor__group" key={tag}>
                <header className="properties-editor__group-head">
                  <h2>{tagLabel(tag)}</h2>
                  <span>{items.length}</span>
                </header>
                <div className="properties-editor__rows">
                  {items.map((property) => {
                    const row = rows[property.key];
                    if (!row) return null;
                    return (
                      <PropertyRow
                        key={property.key}
                        property={property}
                        row={row}
                        saveDisabled={savingAll || loading}
                        onChange={(value) => setDraft(property.key, value)}
                        onSave={() => void saveProperty(property.key)}
                        onOpenTextarea={() => setTextareaKey(property.key)}
                      />
                    );
                  })}
                </div>
              </section>
            ))
          )}
        </div>
      </section>

      {textareaProperty && textareaRow ? (
        <PropertyTextareaModal
          open={textareaKey != null}
          title={textareaProperty.key}
          description={textareaProperty.description}
          value={valueAsString(textareaRow.draft)}
          saving={textareaRow.saving || savingAll || loading}
          onClose={() => setTextareaKey(null)}
          onSave={(next) => {
            setTextareaKey(null);
            setDraft(textareaProperty.key, next);
            void saveProperty(textareaProperty.key, next);
          }}
        />
      ) : null}
    </PageLayout>
  );
}
