import { useRef } from "react";
import { PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen } from "lucide-react";
import { cx } from "@pointking/ui";
import { PANEL_WIDTH, RAIL_WIDTH, setLayout, useApp, useT } from "../store";

/** Drag handles and collapse buttons on both sides of the canvas. */
export function PanelEdges() {
  const isClient = useApp((state) => state.mode === "client");
  return (
    <>
      {!isClient && <Edge side="left" />}
      <Edge side="right" />
    </>
  );
}

function Edge({ side }: { side: "left" | "right" }) {
  const t = useT();
  const collapsed = useApp((state) => (side === "left" ? state.railCollapsed : state.panelCollapsed));
  const width = useApp((state) => (side === "left" ? state.railWidth : state.panelWidth));
  const drag = useRef<{ pointerId: number; startX: number; startWidth: number } | null>(null);
  const range = side === "left" ? RAIL_WIDTH : PANEL_WIDTH;

  const toggle = () => setLayout(side === "left" ? { railCollapsed: !collapsed } : { panelCollapsed: !collapsed });
  const label =
    side === "left" ? (collapsed ? t("expandFiles") : t("collapseFiles")) : collapsed ? t("expandList") : t("collapseList");
  const Icon =
    side === "left" ? (collapsed ? PanelLeftOpen : PanelLeftClose) : collapsed ? PanelRightOpen : PanelRightClose;

  return (
    <div
      className={cx("edge", `edge-${side}`, collapsed && "is-collapsed")}
      title={collapsed ? undefined : t("resizePanel")}
      onPointerDown={(event) => {
        if (collapsed || (event.target as HTMLElement).closest("button")) return;
        event.stopPropagation();
        drag.current = { pointerId: event.pointerId, startX: event.clientX, startWidth: width };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        const current = drag.current;
        if (!current || current.pointerId !== event.pointerId) return;
        const delta = (event.clientX - current.startX) * (side === "left" ? 1 : -1);
        const next = Math.min(range.max, Math.max(range.min, current.startWidth + delta));
        setLayout(side === "left" ? { railWidth: next } : { panelWidth: next });
      }}
      onPointerUp={() => {
        drag.current = null;
      }}
      onPointerCancel={() => {
        drag.current = null;
      }}
    >
      <button type="button" className="edge-toggle" title={label} aria-label={label} onClick={toggle}>
        <Icon size={14} />
      </button>
    </div>
  );
}
