import type { PluginTheme, WorkspaceIndicator } from "@getpaseo/plugin";
import { useT } from "./i18n";
import type { StatusCounts } from "../shared/list-model";
import { indicatorColor } from "./status-indicator";
import { normalizeIndicator } from "../shared/indicator";

/**
 * A collapsed heading's count chip, tinted with its most urgent status (attention green, needs input yellow,
 * running blue, failed red) and naming it for screen readers; no status leaves the neutral chip.
 */
export function useStatusChip(
  status: WorkspaceIndicator | null | undefined,
  count: number,
  theme: PluginTheme,
): { color?: string; accessibilityLabel?: string } {
  const t = useT();
  if (!status || status === "done") return {};
  return {
    color: indicatorColor(theme, status),
    accessibilityLabel: `${count}, ${t("a11y.status", { status: t(`status.${normalizeIndicator(status)}`) })}`,
  };
}

/**
 * Status chips in display order: needs input, running, failed, unread, then the others (done, no status) last,
 * where the single count sits.
 */
const COUNT_BUCKETS = ["needs_input", "running", "failed", "attention", "done"] as const satisfies readonly WorkspaceIndicator[];

/** One chip of a heading's per-status counts; `color` unset is the neutral chip (the others). */
export interface StatusCountChip {
  readonly status: WorkspaceIndicator;
  readonly count: number;
  readonly color?: string;
}

/**
 * A collapsed heading's per-status count chips ("Count workspaces by status"): one per status with workspaces,
 * filled with its status color, the others (done and no status) neutral; with no workspaces at all, a single
 * neutral 0. The label reads them all, e.g. "3 need input, 1 running, 5 other".
 */
export function useStatusCountChips(
  counts: StatusCounts,
  theme: PluginTheme,
): { chips: readonly StatusCountChip[]; accessibilityLabel: string } {
  const t = useT();
  const chips: StatusCountChip[] = COUNT_BUCKETS.flatMap((status) => {
    const count = counts[status] ?? 0;
    if (count === 0) return [];
    return [status === "done" ? { status, count } : { status, count, color: indicatorColor(theme, status) }];
  });
  if (chips.length === 0) chips.push({ status: "done", count: 0 });
  const labelOf = ({ status, count }: StatusCountChip): string => {
    switch (status) {
      case "needs_input":
        return t("a11y.countNeedsInput", { count });
      case "failed":
        return t("a11y.countFailed", { count });
      case "attention":
        return t("a11y.countUnread", { count });
      case "running":
        return t("a11y.countRunning", { count });
      default:
        return t("a11y.countOther", { count });
    }
  };
  return { chips, accessibilityLabel: chips.map(labelOf).join(t("a11y.listSeparator")) };
}
