import { memo } from "react";
import { RightOutlined } from "@ant-design/icons";
import { Button, Empty, Grid, List, Popconfirm, Space, Table, Tag } from "antd";
import type { ColumnsType } from "antd/es/table";
import type { ProgressPoint } from "../../api/types";
import { formatSignedDelta } from "./workoutAnalytics";
import { useWorkoutLocale } from "./workoutLocale";
import "./workout-session-list.css";

type Row = ProgressPoint & {
  key: string;
  weightDelta: number | null;
  volumeDelta: number | null;
};

const TABLE_BODY_HEIGHT = 320;
const PAGE_SIZE = 10;

type Props = {
  points: ProgressPoint[];
  exerciseName?: string;
  loading?: boolean;
  onEdit?: (point: ProgressPoint) => void;
  onDelete?: (point: ProgressPoint) => Promise<void>;
};

function deltaTag(delta: number | null, unit: string) {
  if (delta == null || delta === 0) {
    return <span className="workout-sessions__muted">—</span>;
  }
  const color = delta > 0 ? "success" : "default";
  return <Tag color={color}>{formatSignedDelta(delta, unit)}</Tag>;
}

function compactSets({ setReps, setCount, repsPerSet }: Row) {
  if (!setReps?.length) return `${setCount}×${repsPerSet}`;
  if (setReps.every(count => count === setReps[0])) return `${setReps.length}×${setReps[0]}`;
  return setReps.join("/");
}

function WorkoutSessionList({ points, exerciseName, loading, onEdit, onDelete }: Props) {
  const { formatDate, formatNumber, t } = useWorkoutLocale();
  const compact = Grid.useBreakpoint().md === false;
  const rows: Row[] = points.map((p, i) => {
    const prev = i > 0 ? points[i - 1] : null;
    return {
      ...p,
      key: p.date,
      weightDelta: prev != null ? p.weightKg - prev.weightKg : null,
      volumeDelta: prev != null ? p.volume - prev.volume : null,
    };
  });

  const dataSource = [...rows].reverse();
  const empty = <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t("sessions.empty")} />;
  function actions(row: Row) {
    if (!onEdit && !onDelete) return null;
    return (
      <Space size="small">
        {onEdit && (
          <Button type="link" size="small" disabled={loading} onClick={() => onEdit(row)}>
            {t("common.edit")}
          </Button>
        )}
        {onDelete && (
          <Popconfirm
            title={t("sessions.deleteTitle")}
            description={t("sessions.deleteDescription", { date: formatDate(row.date) })}
            onConfirm={() => onDelete(row).catch(() => {})}
            okText={t("common.delete")}
            okButtonProps={{ danger: true }}
          >
            <Button type="link" size="small" danger disabled={loading}>
              {t("common.delete")}
            </Button>
          </Popconfirm>
        )}
      </Space>
    );
  }

  if (compact) {
    const currentYear = String(new Date().getFullYear());
    const kg = t("common.kg");
    return (
      <section className="workout-session-list" aria-label={t("sessions.title")}>
        <List
          dataSource={dataSource}
          locale={{ emptyText: empty }}
          loading={loading && !rows.length}
          pagination={{ pageSize: PAGE_SIZE, size: "small", hideOnSinglePage: true, showSizeChanger: false }}
          renderItem={row => {
            const sets = compactSets(row);
            const date = formatDate(row.date, { day: "numeric", month: "short", year: row.date.startsWith(currentYear) ? undefined : "numeric" });
            const weight = `${formatNumber(row.weightKg)} ${kg}`;
            return (
              <List.Item key={row.key}>
                <details>
                  <summary aria-label={`${formatDate(row.date)}, ${weight}, ${t("sessions.setsReps")} ${sets}`}>
                    <time dateTime={row.date}>{date}</time>
                    <span className="workout-session-list__result">
                      <strong>{weight}</strong>
                      <span aria-hidden="true">·</span>
                      <span>{sets}</span>
                    </span>
                    <RightOutlined aria-hidden="true" />
                  </summary>
                  <dl>
                    <div><dt>{t("common.volume")}</dt><dd>{formatNumber(row.volume)} {kg}</dd></div>
                    <div><dt>{t("progress.maxReps")}</dt><dd>{row.maxReps}</dd></div>
                    <div><dt>{t("sessions.deltaWeight")}</dt><dd>{deltaTag(row.weightDelta, kg)}</dd></div>
                    <div><dt>{t("sessions.deltaVolume")}</dt><dd>{deltaTag(row.volumeDelta, kg)}</dd></div>
                  </dl>
                  {actions(row)}
                </details>
              </List.Item>
            );
          }}
        />
      </section>
    );
  }

  const columns: ColumnsType<Row> = [
    {
      title: t("common.date"),
      dataIndex: "date",
      key: "date",
      width: "15%",
      ellipsis: true,
      render: (date: string) => formatDate(date),
    },
    {
      title: t("common.weight"),
      key: "weight",
      width: "10%",
      align: "right",
      ellipsis: true,
      render: (_, r) => `${r.weightKg} ${t("common.kg")}`,
    },
    {
      title: t("sessions.setsReps"),
      key: "sets",
      width: "12%",
      align: "center",
      ellipsis: true,
      render: (_, r) =>
        r.setReps?.length
          ? r.setReps.join("/")
          : `${r.setCount}×${r.repsPerSet}`,
    },
    {
      title: t("sessions.max"),
      dataIndex: "maxReps",
      key: "maxReps",
      width: "7%",
      align: "right",
    },
    {
      title: t("common.volume"),
      key: "volume",
      width: "11%",
      align: "right",
      ellipsis: true,
      render: (_, r) => `${r.volume} ${t("common.kg")}`,
    },
    {
      title: t("sessions.deltaWeight"),
      key: "dw",
      width: "12%",
      align: "right",
      render: (_, r) => deltaTag(r.weightDelta, t("common.kg")),
    },
    {
      title: t("sessions.deltaVolume"),
      key: "dv",
      width: "12%",
      align: "right",
      render: (_, r) => deltaTag(r.volumeDelta, t("common.kg")),
    },
    {
      title: "",
      key: "actions",
      width: "15%",
      align: "right",
      render: (_, row) => actions(row),
    },
  ];

  const subtitle =
    exerciseName != null
      ? exerciseName
      : loading
        ? t("common.loading")
        : t("sessions.selectExercise");

  return (
    <div className="workout-sessions">
      <div className="workout-sessions__head">
        <h3 className="workout-shell__label workout-sessions__title">
          {t("sessions.title")}
        </h3>
        <span className="workout-sessions__subtitle">{subtitle}</span>
      </div>
      <div className="workout-sessions__table-wrap">
        <Table<Row>
          className="workout-sessions__table"
          tableLayout="fixed"
          size="small"
          pagination={{
            pageSize: PAGE_SIZE,
            size: "small",
            hideOnSinglePage: false,
            showSizeChanger: false,
          }}
          columns={columns}
          dataSource={dataSource}
          scroll={{ y: TABLE_BODY_HEIGHT }}
          locale={{ emptyText: empty }}
        />
      </div>
    </div>
  );
}

export default memo(WorkoutSessionList);
