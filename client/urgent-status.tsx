import type { PluginTheme, WorkspaceIndicator } from "@getpaseo/plugin";
import { useT } from "./i18n";
import { indicatorColor } from "./status-indicator";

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
    accessibilityLabel: `${count}, ${t("a11y.status", { status: t(`status.${status}`) })}`,
  };
}
