import type { PluginTheme } from "@getpaseo/plugin";
import { Text, View } from "react-native";

/** Chip height: the view header's icon size, so counts and icons share one column. */
const CHIP_SIZE = 16;

/** Width of a heading's count column: a view header button, so the count centers under the new group button. */
const COLUMN_WIDTH = 28;

/** A count centered in a header-button-wide column (headings without a + button). */
export function CountColumn({
  count,
  theme,
  marginRight,
  color,
  outlined,
  accessibilityLabel,
}: {
  count: number;
  theme: PluginTheme;
  marginRight?: number;
  /** See `CountChip`. */
  color?: string;
  /** See `CountChip`. */
  outlined?: boolean;
  accessibilityLabel?: string;
}) {
  return (
    <View style={{ minWidth: COLUMN_WIDTH, marginRight, alignItems: "center" }}>
      <CountChip count={count} color={color} outlined={outlined} accessibilityLabel={accessibilityLabel} theme={theme} />
    </View>
  );
}

/** Opacity of an outlined chip's border, drawn in the number's color: clearly there, lighter than the digits. */
const OUTLINE_OPACITY = 0.45;

/**
 * A heading's item count as a small rounded chip; grows sideways for longer numbers. With a color, the
 * number takes the color over a faded fill of it (as the host tag), so the chip reads as a status. `outlined`
 * (an expanded heading's count): no fill, a 1px border in the number's color instead, inside the same box, so
 * open headings read apart from closed ones at a glance without anything shifting.
 */
export function CountChip({
  count,
  theme,
  marginRight,
  color,
  outlined = false,
  accessibilityLabel,
}: {
  count: number;
  theme: PluginTheme;
  marginRight?: number;
  color?: string;
  outlined?: boolean;
  accessibilityLabel?: string;
}) {
  const textColor = color ?? theme.colors.foregroundMuted;
  return (
    <View
      accessible={accessibilityLabel !== undefined}
      accessibilityLabel={accessibilityLabel}
      style={{
        minWidth: CHIP_SIZE,
        height: CHIP_SIZE,
        paddingHorizontal: 4,
        marginRight,
        borderRadius: 4,
        alignItems: "center",
        justifyContent: "center",
        overflow: "hidden",
        backgroundColor: color || outlined ? "transparent" : theme.colors.surface2,
      }}
    >
      {/* Outline: over the box's edge (it takes no layout), in the number's color, lighter. */}
      {outlined ? (
        <View
          style={{
            position: "absolute",
            top: 0,
            right: 0,
            bottom: 0,
            left: 0,
            borderRadius: 4,
            borderWidth: 1,
            borderColor: textColor,
            opacity: OUTLINE_OPACITY,
          }}
        />
      ) : null}
      {/* Faded fill: the color at low opacity, behind the number. */}
      {color && !outlined ? (
        <View style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: color, opacity: 0.15 }} />
      ) : null}
      <Text style={{ color: textColor, fontSize: 10, lineHeight: CHIP_SIZE, fontWeight: "600" }}>
        {count}
      </Text>
    </View>
  );
}
