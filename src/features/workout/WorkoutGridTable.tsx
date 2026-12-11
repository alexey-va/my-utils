import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { EyeInvisibleOutlined, EyeOutlined } from "@ant-design/icons";
import { Button, Empty } from "antd";
import dayjs from "dayjs";
import type { Exercise, UpsertWorkoutEntryRequest, WorkoutGrid, WorkoutGridRow } from "../../api/types";
import { cellVolume } from "./workoutAnalytics";
import {
  MUSCLE_GROUP_COLORS,
  MUSCLE_GROUPS,
  localizedMuscleGroupLabel,
  normalizeMuscleGroup,
  type MuscleGroup,
} from "./workoutMuscleGroups";
import WorkoutFilledCell, { WorkoutGridEmptyCell } from "./WorkoutGridCell";
import WorkoutGridCellEditorModal from "./WorkoutGridCellEditorModal";
import WorkoutGridDragPreview from "./WorkoutGridDragPreview";
import {
  isValidDropTarget,
  readCellClientRect,
  type WorkoutGridActiveDrag,
  type WorkoutGridCellEditorSession,
  type WorkoutGridDragPayload,
} from "./workoutGridDnD";
import { upsertRequestFromCell, upsertRequestFromValues } from "./workoutEntryPayload";
import { repsPatternFromCell } from "./workoutSetReps";
import { INACTIVE_EXERCISE_DAYS, workoutBreakDays, workoutGridActivity } from "./workoutGridActivity";
import { useWorkoutLocale } from "./workoutLocale";

type Props = {
  exercises: Exercise[];
  grid: WorkoutGrid;
  selectedExerciseId?: string;
  loading?: boolean;
  onSelectExercise: (exerciseId: string) => void;
  onMoveCell: (
    from: WorkoutGridDragPayload,
    toExerciseId: string,
    toDate: string,
  ) => void;
  onUpdateCell: (payload: UpsertWorkoutEntryRequest) => void | Promise<void>;
  onDeleteCell?: (exerciseId: string, date: string) => void | Promise<unknown>;
};

const MUSCLE_GROUP_ORDER = new Map<MuscleGroup, number>(
  MUSCLE_GROUPS.map((group, index) => [group, index]),
);

function sortRowsByMuscleGroup<T extends { muscleGroup: MuscleGroup; row: WorkoutGridRow }>(
  rows: T[],
): T[] {
  return [...rows].sort((a, b) => {
    const groupDelta =
      (MUSCLE_GROUP_ORDER.get(a.muscleGroup) ?? MUSCLE_GROUPS.length)
      - (MUSCLE_GROUP_ORDER.get(b.muscleGroup) ?? MUSCLE_GROUPS.length);
    if (groupDelta !== 0) {
      return groupDelta;
    }
    return a.row.exerciseName.localeCompare(b.row.exerciseName, undefined, { sensitivity: "base" });
  });
}

function readDropTarget(
  clientX: number,
  clientY: number,
): { exerciseId: string; date: string; empty: boolean } | null {
  const el = document.elementFromPoint(clientX, clientY);
  const td = el?.closest("[data-workout-grid-drop]");
  if (!td || !(td instanceof HTMLElement)) {
    return null;
  }
  const exerciseId = td.dataset.exerciseId;
  const date = td.dataset.date;
  if (!exerciseId || !date) {
    return null;
  }
  return {
    exerciseId,
    date,
    empty: td.dataset.empty === "true",
  };
}

function WorkoutGridTable({
  exercises,
  grid,
  selectedExerciseId,
  loading,
  onSelectExercise,
  onMoveCell,
  onUpdateCell,
  onDeleteCell,
}: Props) {
  const { formatDate, locale, t } = useWorkoutLocale();
  const [showInactive, setShowInactive] = useState(false);
  const [activeDrag, setActiveDrag] = useState<WorkoutGridActiveDrag | null>(null);
  const [dragPointer, setDragPointer] = useState({ x: 0, y: 0 });
  const [dragHoverTarget, setDragHoverTarget] = useState<{
    exerciseId: string;
    date: string;
  } | null>(null);
  const [editorSession, setEditorSession] = useState<WorkoutGridCellEditorSession | null>(null);
  const [clickSuppressed, setClickSuppressed] = useState(false);
  const dragMovedRef = useRef(false);
  const dragHoverRef = useRef<{ exerciseId: string; date: string } | null>(null);
  const pendingDragRef = useRef<{
    payload: WorkoutGridDragPayload;
    display: string;
    clientX: number;
    clientY: number;
  } | null>(null);
  const [pendingDrag, setPendingDrag] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const didInitialScrollRef = useRef(false);
  const prevDatesLenRef = useRef(0);

  const { columns, latestDate, lastDateByExercise, inactiveIds } = useMemo(
    () => workoutGridActivity(grid),
    [grid],
  );
  const currentBreak = workoutBreakDays(latestDate, dayjs().format("YYYY-MM-DD"));

  const muscleByExerciseId = useMemo(
    () =>
      new Map(
        exercises.map((exercise) => [
          exercise.id,
          normalizeMuscleGroup(exercise.muscleGroup),
        ]),
      ),
    [exercises],
  );

  const compactRows = useMemo(
    () => grid.rows.filter((row) => row.exerciseId === selectedExerciseId || !inactiveIds.has(row.exerciseId)),
    [grid.rows, inactiveIds, selectedExerciseId],
  );
  const hiddenCount = grid.rows.length - compactRows.length;
  const visibleRows = showInactive ? grid.rows : compactRows;
  const rowMeta = useMemo(() => sortRowsByMuscleGroup(
    visibleRows.map((row) => {
      const lastDate = lastDateByExercise.get(row.exerciseId);
      const lastSession = lastDate ? row.cells[lastDate] : undefined;
      return {
        row,
        muscleGroup: muscleByExerciseId.get(row.exerciseId) ?? "other",
        defaultWeightKg: lastSession?.weightKg ?? 20,
        defaultRepsPattern: lastSession ? repsPatternFromCell(lastSession) : "10",
      };
    }),
  ), [visibleRows, lastDateByExercise, muscleByExerciseId]);
  const displayColumns = useMemo(() => columns.map((column) => ({
    ...column,
    dateLabel: formatDate(column.date, { weekday: "short", day: "numeric", month: "short" }),
    hiddenOnly: column.active && !visibleRows.some((row) => row.cells[column.date]),
  })), [columns, formatDate, visibleRows]);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || loading || columns.length === 0) {
      return;
    }

    const grew = columns.length > prevDatesLenRef.current;
    const initial = !didInitialScrollRef.current;
    if (initial || grew) {
      el.scrollLeft = el.scrollWidth - el.clientWidth;
      didInitialScrollRef.current = true;
    }
    prevDatesLenRef.current = columns.length;
  }, [columns, loading]);

  const clearDrag = useCallback(() => {
    setActiveDrag(null);
    setDragHoverTarget(null);
    dragHoverRef.current = null;
    dragMovedRef.current = false;
  }, []);

  const handleMove = useCallback(
    (from: WorkoutGridDragPayload, toExerciseId: string, toDate: string) => {
      if (loading) {
        clearDrag();
        return;
      }
      setClickSuppressed(true);
      clearDrag();
      onMoveCell(from, toExerciseId, toDate);
      window.setTimeout(() => setClickSuppressed(false), 400);
    },
    [clearDrag, loading, onMoveCell],
  );

  const beginDrag = useCallback(
    (
      payload: WorkoutGridDragPayload,
      display: string,
      clientX: number,
      clientY: number,
    ) => {
      if (loading) {
        return;
      }
      const sourceRect = readCellClientRect(payload.exerciseId, payload.fromDate);
      if (!sourceRect) {
        return;
      }
      setActiveDrag({
        payload,
        display,
        grabOffsetX: clientX - sourceRect.left,
        grabOffsetY: clientY - sourceRect.top,
        cellWidth: sourceRect.width,
        cellHeight: sourceRect.height,
      });
      setDragPointer({ x: clientX, y: clientY });
      setDragHoverTarget(null);
      dragMovedRef.current = false;
    },
    [loading],
  );

  const updateDragPointer = useCallback(
    (clientX: number, clientY: number, payload?: WorkoutGridDragPayload) => {
      dragMovedRef.current = true;
      setDragPointer({ x: clientX, y: clientY });

      const dragPayload = payload ?? activeDrag?.payload;
      if (!dragPayload) {
        return;
      }

      const target = readDropTarget(clientX, clientY);
      if (
        target
        && target.empty
        && isValidDropTarget(dragPayload, target.exerciseId, target.date, false)
      ) {
        const nextHover = { exerciseId: target.exerciseId, date: target.date };
        setDragHoverTarget(nextHover);
        dragHoverRef.current = nextHover;
      } else {
        setDragHoverTarget(null);
        dragHoverRef.current = null;
      }
    },
    [activeDrag],
  );

  const queueDrag = useCallback(
    (
      payload: WorkoutGridDragPayload,
      display: string,
      clientX: number,
      clientY: number,
    ) => {
      if (loading) {
        return;
      }
      pendingDragRef.current = {
        payload,
        display,
        clientX,
        clientY,
      };
      setPendingDrag(true);
    },
    [loading],
  );

  useEffect(() => {
    if (!pendingDrag) {
      return;
    }

    const startFromPending = (clientX: number, clientY: number) => {
      if (loading) {
        pendingDragRef.current = null;
        setPendingDrag(false);
        return;
      }
      const pending = pendingDragRef.current;
      if (!pending) {
        return;
      }
      pendingDragRef.current = null;
      setPendingDrag(false);
      beginDrag(pending.payload, pending.display, clientX, clientY);
      updateDragPointer(clientX, clientY, pending.payload);
    };

    const clearPending = () => {
      pendingDragRef.current = null;
      setPendingDrag(false);
    };

    const onMouseMove = (event: MouseEvent) => {
      startFromPending(event.clientX, event.clientY);
    };

    const onMouseUp = () => {
      clearPending();
    };

    const onTouchMove = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (!touch) {
        return;
      }
      event.preventDefault();
      startFromPending(touch.clientX, touch.clientY);
    };

    const onTouchEnd = () => {
      clearPending();
    };

    document.addEventListener("mousemove", onMouseMove);
    document.addEventListener("mouseup", onMouseUp);
    document.addEventListener("touchmove", onTouchMove, { passive: false });
    document.addEventListener("touchend", onTouchEnd);
    return () => {
      document.removeEventListener("mousemove", onMouseMove);
      document.removeEventListener("mouseup", onMouseUp);
      document.removeEventListener("touchmove", onTouchMove);
      document.removeEventListener("touchend", onTouchEnd);
    };
  }, [pendingDrag, beginDrag, loading, updateDragPointer]);

  const suppressEditorOpen = loading || clickSuppressed || activeDrag != null || pendingDrag;

  const handleEditorSave = useCallback(
    (session: WorkoutGridCellEditorSession, weightKg: number, repsPattern: string) => {
      if (session.mode === "edit" && session.cell) {
        return onUpdateCell(
          upsertRequestFromCell(session.exerciseId, session.date, session.cell, {
            weightKg,
            repsPattern,
          }),
        );
      }
      return onUpdateCell(
        upsertRequestFromValues(session.exerciseId, session.date, weightKg, repsPattern),
      );
    },
    [onUpdateCell],
  );

  const handleEditorDelete = useCallback(
    (session: WorkoutGridCellEditorSession) => {
      if (onDeleteCell) {
        return onDeleteCell(session.exerciseId, session.date);
      }
    },
    [onDeleteCell],
  );

  useEffect(() => {
    if (!activeDrag) {
      return;
    }

    let listenForRelease = false;
    const releaseTimer = window.setTimeout(() => {
      listenForRelease = true;
    }, 0);

    const finishPointerDrag = (clientX: number, clientY: number) => {
      if (!dragMovedRef.current) {
        clearDrag();
        return;
      }
      const hover = dragHoverRef.current;
      if (
        hover
        && isValidDropTarget(activeDrag.payload, hover.exerciseId, hover.date, false)
      ) {
        handleMove(activeDrag.payload, hover.exerciseId, hover.date);
        return;
      }
      const target = readDropTarget(clientX, clientY);
      if (
        target
        && target.empty
        && isValidDropTarget(activeDrag.payload, target.exerciseId, target.date, false)
      ) {
        handleMove(activeDrag.payload, target.exerciseId, target.date);
        return;
      }
      clearDrag();
    };

    const onMouseMove = (event: MouseEvent) => {
      updateDragPointer(event.clientX, event.clientY);
    };

    const onMouseUp = (event: MouseEvent) => {
      if (!listenForRelease) {
        return;
      }
      finishPointerDrag(event.clientX, event.clientY);
    };

    const onTouchMove = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (!touch) {
        return;
      }
      event.preventDefault();
      updateDragPointer(touch.clientX, touch.clientY);
    };

    const onTouchEnd = (event: TouchEvent) => {
      if (!listenForRelease) {
        return;
      }
      const touch = event.changedTouches[0];
      if (!touch) {
        clearDrag();
        return;
      }
      finishPointerDrag(touch.clientX, touch.clientY);
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        clearDrag();
      }
    };

    document.addEventListener("mousemove", onMouseMove);
    document.addEventListener("mouseup", onMouseUp);
    document.addEventListener("touchmove", onTouchMove, { passive: false });
    document.addEventListener("touchend", onTouchEnd);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      window.clearTimeout(releaseTimer);
      document.removeEventListener("mousemove", onMouseMove);
      document.removeEventListener("mouseup", onMouseUp);
      document.removeEventListener("touchmove", onTouchMove);
      document.removeEventListener("touchend", onTouchEnd);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [activeDrag, clearDrag, handleMove, updateDragPointer]);

  if (!loading && grid.rows.length === 0) {
    return (
      <div className="workout-grid">
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t("grid.empty")} />
      </div>
    );
  }

  return (
    <div
      className={activeDrag ? "workout-grid workout-grid--dragging" : "workout-grid"}
      aria-busy={loading}
    >
      {activeDrag ? (
        <WorkoutGridDragPreview
          drag={activeDrag}
          pointer={dragPointer}
          hoverTarget={dragHoverTarget}
        />
      ) : null}
      <WorkoutGridCellEditorModal
        session={editorSession}
        onClose={() => setEditorSession(null)}
        onSave={handleEditorSave}
        onDelete={onDeleteCell ? handleEditorDelete : undefined}
      />
      {(hiddenCount > 0 || currentBreak > 0) && (
        <div className="workout-grid__head">
          {hiddenCount > 0 && (
            <Button
              size="small"
              className="workout-grid__toggle"
              icon={showInactive ? <EyeInvisibleOutlined /> : <EyeOutlined />}
              aria-expanded={showInactive}
              title={t("grid.inactiveHint", { days: INACTIVE_EXERCISE_DAYS })}
              onClick={() => setShowInactive((shown) => !shown)}
            >
              {t(showInactive ? "grid.hideInactive" : "grid.showInactive", { count: hiddenCount })}
            </Button>
          )}
          {currentBreak > 0 && (
            <span className="workout-grid__current-break">{t("grid.currentBreak", { count: currentBreak })}</span>
          )}
        </div>
      )}
      <div className="workout-grid__scroll" ref={scrollRef}>
        <table className="workout-grid__table" aria-label={t("grid.title")}>
          <thead>
            <tr>
              <th className="workout-grid__th workout-grid__th--exercise">
                {t("grid.exercise")}
              </th>
              {displayColumns.map(({ date, dateLabel, active, breakDays, hiddenOnly }) => (
                <th
                  key={date}
                  className={`workout-grid__th workout-grid__th--date${active ? " workout-grid__th--active" : ""}`}
                  data-after-break={breakDays > 0 || undefined}
                >
                  {breakDays > 0 && (
                    <span className="workout-grid__break">{t("grid.break", { count: breakDays })}</span>
                  )}
                  {hiddenOnly ? (
                    <button
                      type="button"
                      className="workout-grid__show-date"
                      title={t("grid.showDate", { date: dateLabel })}
                      aria-label={t("grid.showDate", { date: dateLabel })}
                      onClick={() => setShowInactive(true)}
                    >
                      <EyeInvisibleOutlined />
                      {formatDate(date, { day: "numeric", month: "short" })}
                    </button>
                  ) : (
                    <span className="workout-grid__th-date">{dateLabel}</span>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rowMeta.map(({ row, muscleGroup, defaultWeightKg, defaultRepsPattern }) => {
              const isSelected = row.exerciseId === selectedExerciseId;
              const groupColor = MUSCLE_GROUP_COLORS[muscleGroup];

              return (
                <tr
                  key={row.exerciseId}
                  className={isSelected ? "workout-grid__row--selected" : undefined}
                >
                  <th
                    className="workout-grid__exercise"
                    style={{ borderLeftColor: groupColor }}
                  >
                    <button
                      type="button"
                      className="workout-grid__exercise-btn"
                      disabled={loading}
                      onClick={() => onSelectExercise(row.exerciseId)}
                    >
                      <span className="workout-grid__exercise-name">{row.exerciseName}</span>
                      <span className="workout-grid__exercise-group">
                        {localizedMuscleGroupLabel(muscleGroup, locale)}
                      </span>
                    </button>
                  </th>
                  {displayColumns.map(({ date, dateLabel, breakDays }) => {
                    const cell = row.cells[date];

                    if (!cell) {
                      return (
                        <WorkoutGridEmptyCell
                          key={date}
                          afterBreak={breakDays > 0}
                          exerciseId={row.exerciseId}
                          date={date}
                          exerciseName={row.exerciseName}
                          dateLabel={dateLabel}
                          defaultWeightKg={defaultWeightKg}
                          defaultRepsPattern={defaultRepsPattern}
                          suppressOpen={suppressEditorOpen}
                          onSelectExercise={onSelectExercise}
                          onOpenEditor={setEditorSession}
                        />
                      );
                    }

                    const tooltip = [
                      row.exerciseName,
                      dateLabel,
                      cell.display,
                      t("grid.kgVolume", { value: cellVolume(cell) }),
                    ].join(" · ");

                    const isDragSource =
                      activeDrag?.payload.exerciseId === row.exerciseId
                      && activeDrag?.payload.fromDate === date;

                    return (
                      <WorkoutFilledCell
                        key={date}
                        afterBreak={breakDays > 0}
                        exerciseId={row.exerciseId}
                        date={date}
                        exerciseName={row.exerciseName}
                        dateLabel={dateLabel}
                        cell={cell}
                        tooltip={tooltip}
                        isDragSource={isDragSource}
                        suppressOpen={suppressEditorOpen}
                        initialRepsPattern={repsPatternFromCell(cell)}
                        onSelectExercise={onSelectExercise}
                        onOpenEditor={setEditorSession}
                        onDragPointerDown={(clientX, clientY) =>
                          queueDrag(
                            { exerciseId: row.exerciseId, fromDate: date },
                            cell.display,
                            clientX,
                            clientY,
                          )
                        }
                      />
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default memo(WorkoutGridTable);
