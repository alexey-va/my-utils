import { useState, type KeyboardEvent, type PointerEvent } from "react";
import { metric } from "./topology";
import type { ProbeSample } from "./types";

type Props = {
  samples: ProbeSample[];
  field: "rtt_ms" | "loss_pct";
  label: string;
  end: number;
  windowSeconds: number;
  interval: number;
};

const minutes = new Intl.DateTimeFormat("ru-RU", { hour: "2-digit", minute: "2-digit" });
const seconds = new Intl.DateTimeFormat("ru-RU", { timeStyle: "medium" });

export default function ProbeHistory({ samples, field, label, end, windowSeconds, interval }: Props) {
  const [picked, setPicked] = useState<number>();
  const span = windowSeconds * 1_000;
  const start = end - span;
  const loss = field === "loss_pct";
  const values = samples.map((sample) => ({ time: Date.parse(sample.at), value: sample[field] }))
    .filter(({ time, value }) => time >= start && time <= end && value !== null && Number.isFinite(value))
    .sort((a, b) => a.time - b.time);
  if (!values.length) return null;

  const peak = Math.max(...values.map(({ value }) => value!));
  const step = Math.pow(10, Math.floor(Math.log10(peak || 1)));
  const max = peak ? Math.ceil(peak / step) * step : loss ? 100 : 1;
  const points = values.map(({ time, value }) => ({
    time, value, x: (time - start) / span * 100, y: 100 - value! / max * 100,
  }));
  const index = points.findIndex(({ time }) => time === picked);
  const position = index < 0 ? points.length - 1 : index;
  const current = points[position];
  const unit = loss ? "%" : " мс";
  const reading = `${seconds.format(current.time)} · ${metric(current.value, unit)}`;

  function pointAt(event: PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width * 100;
    const nearest = points.reduce((a, b) => Math.abs(a.x - x) <= Math.abs(b.x - x) ? a : b);
    setPicked(nearest.time);
  }

  function keyDown(event: KeyboardEvent<HTMLDivElement>) {
    const choices: Record<string, number> = {
      ArrowLeft: position - 1, ArrowDown: position - 1,
      ArrowRight: position + 1, ArrowUp: position + 1, Home: 0, End: points.length - 1,
    };
    if (event.key === "Escape") setPicked(undefined);
    const choice = choices[event.key];
    if (choice === undefined) return;
    event.preventDefault();
    setPicked(points[Math.max(0, Math.min(choice, points.length - 1))].time);
  }

  return (
    <figure className="network-trace" data-metric={field}>
      <figcaption>
        <span>{label}</span>
        {index >= 0 && <output>{reading}</output>}
      </figcaption>
      <div className="network-trace__plot" role="slider" aria-label={label}
        aria-valuetext={reading} aria-valuenow={position} aria-valuemin={0} aria-valuemax={points.length - 1}
        tabIndex={0} onKeyDown={keyDown} onPointerMove={pointAt} onPointerDown={pointAt}
        onPointerLeave={(event) => { if (event.pointerType === "mouse") setPicked(undefined); }}
        onFocus={() => setPicked(current.time)} onBlur={() => setPicked(undefined)}>
        <span className="network-trace__scale">{metric(max, unit)}</span>
        <span className="network-trace__zero">0</span>
        <svg width="100%" height="100%" aria-hidden>
          {[0, 50, 100].map((y) => <line key={y} x2="100%" y1={y + "%"} y2={y + "%"} className="network-trace__grid" />)}
          {points.map(({ x, y, time }, i) => {
            const previous = points[i - 1];
            // Leave missed checks blank. Never extend the last value to the edge of the time window.
            return <g key={time}>
              {previous && time - previous.time < 1_500 * interval && (
                <line x1={previous.x + "%"} y1={previous.y + "%"} x2={x + "%"} y2={y + "%"} />
              )}
              <circle cx={x + "%"} cy={y + "%"} r={index === i ? 4 : 2} />
            </g>;
          })}
          {index >= 0 && <line className="network-trace__cursor" x1={current.x + "%"} x2={current.x + "%"} y2="100%" />}
        </svg>
        <div className="network-trace__times">
          {[0, 1, 2, 3].map((i) => <span key={i}>{minutes.format(start + i * span / 3)}</span>)}
        </div>
      </div>
    </figure>
  );
}
