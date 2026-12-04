import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useMemo } from "react";
import { Text, View } from "react-native";
import { useT } from "./i18n";
import { FIELD_MIN_EMS, type RowFieldValues } from "./field-line";
import type { FieldFont } from "./pull-request-fields";

const ICON_GAP = 4;
const CHIP_GAP = 8;

/** Smallest width of one label chip: its tag icon and about two characters. */
const chipMinWidth = (font: FieldFont) => font.fontSize * FIELD_MIN_EMS;

/**
 * One tag icon plus name per label, in muted line color.
 * The plugin SDK exposes label names only (no label catalog), so Paseo's label colors are not available.
 * Not pressable: a press falls through to the row and opens the workspace.
 * On a crowded line each chip shrinks on its own, its name cut with an ellipsis, down to `chipMinWidth`.
 */
function LabelChip({ name, theme, font }: { name: string; theme: PluginTheme; font: FieldFont }) {
  const t = useT();
  const color = theme.colors.foregroundMuted;
  return (
    <View
      accessible
      accessibilityLabel={t("a11y.label", { name })}
      style={{ flexDirection: "row", alignItems: "center", gap: ICON_GAP, flexShrink: 1, minWidth: chipMinWidth(font) }}
    >
      <Icon name="Tag" color={color} size={font.fontSize} />
      <Text numberOfLines={1} style={{ color, fontSize: font.fontSize, lineHeight: font.lineHeight, flexShrink: 1 }}>
        {name}
      </Text>
    </View>
  );
}

/** Labels field content for a row, from `SnapshotFieldData.labels` ("\n"-joined names). */
export function useLabelFieldValues(
  labels: string | null,
  theme: PluginTheme,
  font: FieldFont,
): Pick<RowFieldValues, "labels"> | null {
  return useMemo(() => {
    if (!labels) return null;
    const names = labels.split("\n");
    return {
      labels: {
        content: (
          <View style={{ flexDirection: "row", alignItems: "center", gap: CHIP_GAP, flexShrink: 1, minWidth: 0 }}>
            {names.map((name) => (
              <LabelChip key={name} name={name} theme={theme} font={font} />
            ))}
          </View>
        ),
        shrink: "ellipsis",
        // Every chip keeps its minimum.
        minWidth: names.length * chipMinWidth(font) + (names.length - 1) * CHIP_GAP,
      },
    };
  }, [labels, theme, font]);
}
