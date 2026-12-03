import { RightOutlined } from "@ant-design/icons";
import { useId, useState, type ReactNode } from "react";
import type { WireGuardRelay } from "./types";
import { mobileRelayHealth } from "./wireGuardHealth";

export default function WireGuardDiagnostics({ compact, relay, now, loadFailure, children }: {
  compact: boolean;
  relay: WireGuardRelay;
  now: number;
  loadFailure: string | null;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  if (!compact) return children;

  const lines = mobileRelayHealth(relay, now, loadFailure);
  const headline = lines.find((line) => line.tone === "error") ?? lines.find((line) => line.tone === "warning") ?? lines[0];

  return (
    <div className="wireguard-diagnostics">
      <button
        type="button"
        className="wireguard-diagnostics__toggle"
        aria-expanded={open}
        aria-controls={id}
        aria-description="Подробные проверки, выходы и трафик VPN"
        onClick={() => setOpen(!open)}
      >
        <span className={`wireguard-status wireguard-status--${headline.tone}`}><i aria-hidden="true" /></span>
        <span className="wireguard-diagnostics__state">
          <strong>{headline.label}</strong>
          {lines.filter((line) => line !== headline).map((line) => <span key={line.label}>{line.label}</span>)}
        </span>
        <RightOutlined aria-hidden="true" />
      </button>
      <div id={id} hidden={!open}>{open && children}</div>
    </div>
  );
}
