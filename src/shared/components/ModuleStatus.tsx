import { useEffect, useState } from "react";
import { Button } from "antd";
import { useAppLocale } from "../appLocale";
import "./module-status.css";

type Props = { unavailable?: boolean };

export default function ModuleStatus({ unavailable = false }: Props) {
  const locale = useAppLocale();
  const isRu = locale === "ru";
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    if (unavailable) return;
    const timer = window.setTimeout(() => setSlow(true), 10_000);
    return () => window.clearTimeout(timer);
  }, [unavailable]);

  let text = isRu ? "Загрузка раздела…" : "Loading section…";
  if (unavailable) {
    text = isRu ? "Не удалось открыть раздел." : "This section couldn’t load.";
  } else if (slow) {
    text = isRu ? "Раздел загружается дольше обычного." : "This section is taking longer to load.";
  }

  return (
    <section className="module-status" lang={locale}>
      <span role="status">{text}</span>
      {(slow || unavailable) && (
        <Button onClick={() => window.location.reload()}>
          {isRu ? "Перезагрузить страницу" : "Reload page"}
        </Button>
      )}
    </section>
  );
}

export function ModuleUnavailable() {
  return <ModuleStatus unavailable />;
}
