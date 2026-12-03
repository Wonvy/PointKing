import type { AnnotationKind, AnnotationStatus } from "@shibamark/annotate";

/** CSS variable holding the colour of each annotation kind. */
export const KIND_COLOR_VAR: Record<AnnotationKind, string> = {
  suggest: "var(--suggest)",
  edit: "var(--edit)",
  delete: "var(--delete)",
};

export const STATUS_COLOR_VAR: Record<AnnotationStatus, string> = {
  open: "var(--brand)",
  done: "var(--wait)",
  confirmed: "var(--ok)",
};

export function cx(...names: (string | false | null | undefined)[]): string {
  return names.filter(Boolean).join(" ");
}
