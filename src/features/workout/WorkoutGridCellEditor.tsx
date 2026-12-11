import { Button, Input, InputNumber, Space } from "antd";
import { useWorkoutLocale } from "./workoutLocale";

type Props = {
  mode: "add" | "edit";
  saving?: boolean;
  weightKg: number;
  repsPattern: string;
  onWeightChange: (value: number) => void;
  onRepsChange: (value: string) => void;
  onSave: () => void;
  onDelete?: () => void;
};

export default function WorkoutGridCellEditor({
  mode,
  saving = false,
  weightKg,
  repsPattern,
  onWeightChange,
  onRepsChange,
  onSave,
  onDelete,
}: Props) {
  const { t } = useWorkoutLocale();
  return (
    <div className="workout-grid__cell-popover-inner">
      <Space.Compact className="workout-grid__cell-popover-row">
        <InputNumber
          disabled={saving}
          className="workout-grid__cell-popover-weight"
          min={0.25}
          step={0.25}
          precision={2}
          size="small"
          value={weightKg}
          suffix={t("common.kg")}
          aria-label={t("entry.weightKg")}
          onChange={(value) =>
            onWeightChange(Math.max(0.25, Math.round((value ?? 0.25) * 4) / 4))
          }
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              onSave();
            }
          }}
        />
        <Input
          disabled={saving}
          className="workout-grid__cell-popover-reps"
          aria-label={t("entry.repsPerSet")}
          size="small"
          value={repsPattern}
          placeholder="10/10/9/9"
          onChange={(e) => onRepsChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              onSave();
            }
          }}
        />
      </Space.Compact>
      <div className="workout-grid__cell-popover-actions">
        <Button type="primary" size="small" loading={saving} onClick={onSave}>
          {mode === "add" ? t("common.add") : t("common.update")}
        </Button>
        {onDelete ? (
          <Button danger size="small" disabled={saving} onClick={onDelete}>
            {t("common.delete")}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
