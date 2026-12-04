import type { PluginTheme, WorkspaceIndicator } from "@getpaseo/plugin";
import { View } from "react-native";
import { useT } from "./i18n";
import { indicatorColor } from "./status-indicator";

/** Status dot shown on a collapsed heading. */
export function UrgentDot({ indicator, theme }: { indicator: WorkspaceIndicator | null; theme: PluginTheme }) {
  const t = useT();
  if (!indicator) return null;
  return (
    <View
      accessibilityLabel={t("a11y.status", { status: t(`status.${indicator}`) })}
      style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: indicatorColor(theme, indicator) }}
    />
  );
}
