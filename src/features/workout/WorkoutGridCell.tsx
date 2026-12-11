import type { MouseEvent, TouchEvent } from "react";
import type { WorkoutCell } from "../../api/types";
import type { WorkoutGridCellEditorSession } from "./workoutGridDnD";
import { useWorkoutLocale } from "./workoutLocale";

export type WorkoutGridFilledCellProps = {
  afterBreak?: boolean;
  exerciseId: string;
  date: string;
  exerciseName: string;
  dateLabel: string;
  cell: WorkoutCell;
  tooltip: string;
  isDragSource: boolean;
  suppressOpen?: boolean;
  onSelectExercise: (exerciseId: string) => void;
  onOpenEditor: (session: WorkoutGridCellEditorSession) => void;
  onDragPointerDown?: (clientX: number, clientY: number) => void;
  initialRepsPattern: string;
};

export default function WorkoutGridFilledCell({
  afterBreak,
  exerciseId,
  date,
  exerciseName,
  dateLabel,
  cell,
  tooltip,
  isDragSource,
  suppressOpen,
  onSelectExercise,
  onOpenEditor,
  onDragPointerDown,
  initialRepsPattern,
}: WorkoutGridFilledCellProps) {
  const { t } = useWorkoutLocale();
  const queuePointerDrag = (event: MouseEvent | TouchEvent) => {
    event.stopPropagation();
    const point = "touches" in event ? event.touches[0] : event;
    if (!point) {
      return;
    }
    onDragPointerDown?.(point.clientX, point.clientY);
  };

  const openEditor = () => {
    if (suppressOpen) {
      return;
    }
    onSelectExercise(exerciseId);
    onOpenEditor({
      mode: "edit",
      exerciseId,
      date,
      exerciseName,
      dateLabel,
      weightKg: cell.weightKg,
      repsPattern: initialRepsPattern,
      cell,
    });
  };

  return (
    <td
      className={isDragSource
        ? "workout-grid__cell workout-grid__cell--drag-source"
        : "workout-grid__cell workout-grid__cell--filled"}
      data-after-break={afterBreak || undefined}
      data-workout-grid-drop
      data-exercise-id={exerciseId}
      data-date={date}
      data-empty="false"
    >
      <div className="workout-grid__cell-inner">
        <button
          type="button"
          className="workout-grid__cell-btn"
          title={`${tooltip} · ${t("grid.dragEdit")}`}
          onMouseDown={queuePointerDrag}
          onTouchStart={queuePointerDrag}
          onClick={openEditor}
        >
          {cell.display}
        </button>
      </div>
    </td>
  );
}

export type WorkoutGridEmptyCellProps = {
  afterBreak?: boolean;
  exerciseId: string;
  date: string;
  exerciseName: string;
  dateLabel: string;
  suppressOpen?: boolean;
  onSelectExercise: (exerciseId: string) => void;
  onOpenEditor: (session: WorkoutGridCellEditorSession) => void;
  defaultWeightKg: number;
  defaultRepsPattern: string;
};

export function WorkoutGridEmptyCell({
  afterBreak,
  exerciseId,
  date,
  exerciseName,
  dateLabel,
  suppressOpen,
  onSelectExercise,
  onOpenEditor,
  defaultWeightKg,
  defaultRepsPattern,
}: WorkoutGridEmptyCellProps) {
  const { t } = useWorkoutLocale();
  const openEditor = () => {
    if (suppressOpen) {
      return;
    }
    onSelectExercise(exerciseId);
    onOpenEditor({
      mode: "add",
      exerciseId,
      date,
      exerciseName,
      dateLabel,
      weightKg: defaultWeightKg,
      repsPattern: defaultRepsPattern,
    });
  };

  return (
    <td
      className="workout-grid__cell workout-grid__cell--empty"
      data-after-break={afterBreak || undefined}
      data-workout-grid-drop
      data-exercise-id={exerciseId}
      data-date={date}
      data-empty="true"
    >
      <button
        type="button"
        className="workout-grid__cell-empty-btn"
        title={t("grid.clickToAdd")}
        onClick={openEditor}
      />
    </td>
  );
}
