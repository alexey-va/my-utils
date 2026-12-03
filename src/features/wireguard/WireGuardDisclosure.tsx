import { RightOutlined } from "@ant-design/icons";
import type { ReactNode } from "react";

type Props = {
  name: string;
  status: string;
  tone: string;
  children: ReactNode;
};

export default function WireGuardDisclosure({ name, status, tone, children }: Props) {
  return (
    <details className="wireguard-disclosure">
      <summary>
        <strong>{name}</strong>
        <span className={`wireguard-status wireguard-status--${tone}`}><i aria-hidden="true" />{status}</span>
        <RightOutlined aria-hidden="true" />
      </summary>
      <div className="wireguard-disclosure__body">{children}</div>
    </details>
  );
}
