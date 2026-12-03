import { Input, Modal, Typography } from "antd";
import { useState } from "react";
import { useAppLocale } from "../../shared/appLocale";

type Props = {
  open: boolean;
  title: string;
  description?: string;
  value: string;
  saving?: boolean;
  onClose: () => void;
  onSave: (value: string) => void;
};

export default function PropertyTextareaModal({
  open,
  title,
  description,
  value,
  saving,
  onClose,
  onSave,
}: Props) {
  const [edited, setEdited] = useState<string>();
  const draft = edited ?? value;
  const ru = useAppLocale() === "ru";

  return (
    <Modal
      className="properties-editor__modal"
      title={title}
      open={open}
      onCancel={onClose}
      onOk={() => onSave(draft)}
      okText={ru ? "Сохранить" : "Apply"}
      cancelText={ru ? "Отмена" : "Cancel"}
      confirmLoading={saving}
      width="min(960px, 96vw)"
      destroyOnHidden
    >
      {description ? (
        <Typography.Paragraph type="secondary" className="properties-editor__modal-desc">
          {description}
        </Typography.Paragraph>
      ) : null}
      <Input.TextArea
        className="properties-editor__modal-textarea"
        aria-label={title}
        value={draft}
        onChange={(e) => setEdited(e.target.value === value ? undefined : e.target.value)}
        spellCheck={false}
        autoSize={{ minRows: 22, maxRows: 40 }}
      />
      <Typography.Text type="secondary" className="properties-editor__modal-meta">
        Символов: {draft.length.toLocaleString("ru-RU")} · переносы строк сохраняются
      </Typography.Text>
    </Modal>
  );
}
