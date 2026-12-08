import type { PluginTheme } from "@getpaseo/plugin";
import { Pressable, Text, View } from "react-native";
import { themeScheme } from "./fork-sdk";
import { useT } from "./i18n";
import { useEscapeKey } from "./web";

/**
 * The panel of selection mode, docked at the bottom of the list while the list selects (see `RowSelectionContext`):
 * "N selected" and Done. Escape (web) leaves selection mode too.
 */
export function SelectionPanel({
  count,
  onExit,
  theme,
  fontSize,
  lineHeight,
}: {
  /** Selected workspaces the host lists. */
  count: number;
  /** Leaves selection mode. */
  onExit(): void;
  theme: PluginTheme;
  fontSize: number;
  lineHeight: number;
}) {
  const t = useT();
  useEscapeKey(true, onExit);
  const dark = themeScheme(theme) === "dark";
  return (
    <View
      accessibilityLabel={t("selection.title")}
      style={{
        margin: 8,
        marginTop: 4,
        paddingVertical: 6,
        paddingHorizontal: 8,
        gap: 4,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface1,
        shadowColor: "#000000",
        shadowOpacity: dark ? 0.35 : 0.12,
        shadowRadius: 10,
        shadowOffset: { width: 0, height: 4 },
        elevation: 6,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingLeft: 4 }}>
        <Text
          accessibilityLiveRegion="polite"
          numberOfLines={1}
          style={{ flex: 1, minWidth: 0, color: theme.colors.foreground, fontSize, lineHeight }}
        >
          {t("selection.count", { count })}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("selection.doneA11y")}
          onPress={onExit}
          hitSlop={4}
          style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
            minHeight: 28,
            paddingHorizontal: 10,
            borderRadius: 8,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: pressed || hovered ? theme.colors.surface2 : "transparent",
          })}
        >
          <Text style={{ color: theme.colors.accent, fontSize, lineHeight, fontWeight: "600" }}>{t("selection.done")}</Text>
        </Pressable>
      </View>
    </View>
  );
}
