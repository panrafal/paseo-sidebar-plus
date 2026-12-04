import type { PluginTheme } from "@getpaseo/plugin";
import type { ReactNode } from "react";
import { Text, View } from "react-native";

/** Chip height: the view header's icon size, so counts and icons share one column. */
const CHIP_SIZE = 16;

/** Width of a heading's count column: a view header button, so the count centers under the new group button. */
const COLUMN_WIDTH = 28;

/** Space between a `lead` mark and the chip: wide enough that the dot reads as its own mark, not part of the count. */
const LEAD_GAP = 8;
/** Room a `lead` mark (a 6px status dot) takes left of the chip; callers keep it free. */
export const LEAD_SPACE = 6 + LEAD_GAP;

/** A count centered in a header-button-wide column (headings without a + button). */
export function CountColumn({
  count,
  lead,
  theme,
  marginRight,
}: {
  count: number;
  /** Drawn just left of the chip (see `CountChip`). */
  lead?: ReactNode;
  theme: PluginTheme;
  marginRight?: number;
}) {
  return (
    <View style={{ minWidth: COLUMN_WIDTH, marginRight, alignItems: "center" }}>
      <CountChip count={count} lead={lead} theme={theme} />
    </View>
  );
}

/**
 * A heading's item count as a small rounded chip; grows sideways for longer numbers. With a color, the
 * number takes the color over a faded fill of it (as the host tag), so the chip reads as a status.
 */
export function CountChip({
  count,
  theme,
  marginRight,
  color,
  accessibilityLabel,
  lead,
}: {
  count: number;
  /**
   * A mark (a heading's status dot) drawn just left of the chip, vertically centred on it. It takes no layout
   * space, so the chip stays in its column; the caller keeps `LEAD_SPACE` free to its left.
   */
  lead?: ReactNode;
  theme: PluginTheme;
  marginRight?: number;
  color?: string;
  accessibilityLabel?: string;
}) {
  const chip = (
    <View
      accessible={accessibilityLabel !== undefined}
      accessibilityLabel={accessibilityLabel}
      style={{
        minWidth: CHIP_SIZE,
        height: CHIP_SIZE,
        paddingHorizontal: 4,
        marginRight: lead ? undefined : marginRight,
        borderRadius: 4,
        alignItems: "center",
        justifyContent: "center",
        overflow: "hidden",
        backgroundColor: color ? "transparent" : theme.colors.surface2,
      }}
    >
      {/* Faded fill: the color at low opacity, behind the number. */}
      {color ? (
        <View style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: color, opacity: 0.15 }} />
      ) : null}
      <Text style={{ color: color ?? theme.colors.foregroundMuted, fontSize: 10, lineHeight: CHIP_SIZE, fontWeight: "600" }}>
        {count}
      </Text>
    </View>
  );
  if (!lead) return chip;
  return (
    <View style={{ marginRight }}>
      {chip}
      <View
        style={{ position: "absolute", top: 0, bottom: 0, right: "100%", marginRight: LEAD_GAP, justifyContent: "center" }}
      >
        {lead}
      </View>
    </View>
  );
}
