import type { PluginTheme } from "@getpaseo/plugin";
import { createContext, useContext, useMemo, useState } from "react";
import { Text, View } from "react-native";
import { NaturalWidthProbe, shrinkFloor } from "./field-line";
import { useWorkspaceLabelColors } from "./fork-sdk";
import { useT } from "./i18n";
import { labelKey } from "../shared/filters";

/** A label's colors for the current theme: its name in `foreground` on a `tint` ground. */
export interface LabelColor {
  readonly foreground: string;
  readonly tint: string;
}

/**
 * Looks up a label's colors. `hostId` null: a list that spans hosts (filters, sections, the include editor),
 * where one name can carry different colors on different hosts; the resolver picks one. Null when the color is
 * unknown, so the badge stays neutral.
 */
export type LabelColorResolver = (hostId: string | null, name: string) => LabelColor | null;

const NO_COLORS: LabelColorResolver = () => null;

/** The view's label color resolver; label badges read it. Without a provider every badge is neutral. */
export const LabelColorContext = createContext<LabelColorResolver>(NO_COLORS);

/**
 * The view's label colors, from Paseo's label catalogs where the app provides them (null otherwise: neutral
 * badges). A row's label matches on its own host (two hosts can color one name differently); lists that span
 * hosts match on the label key and take the first host's color for it.
 */
export function useLabelColorResolver(): LabelColorResolver {
  const labels = useWorkspaceLabelColors();
  return useMemo(() => {
    if (!labels || labels.length === 0) return NO_COLORS;
    const byHost = new Map<string, LabelColor>();
    const byKey = new Map<string, LabelColor>();
    for (const label of labels) {
      const key = labelKey(label.name);
      const color = { foreground: label.foreground, tint: label.tint };
      byHost.set(`${label.hostId}\n${key}`, color);
      if (!byKey.has(key)) byKey.set(key, color);
    }
    return (hostId, name) => {
      const key = labelKey(name);
      return (hostId !== null ? byHost.get(`${hostId}\n${key}`) : undefined) ?? (hostId === null ? byKey.get(key) : undefined) ?? null;
    };
  }, [labels]);
}

/** How far the badge's ground extends past its name on each side, as in Paseo's label chip. */
export const LABEL_BADGE_INSET = 6;
/** Opacity of the neutral badge's ground: the foreground color, faint. */
const NEUTRAL_GROUND_OPACITY = 0.08;

/**
 * A label as Paseo's sidebar draws it: its name in its own color on a translucent ground of the same hue,
 * fully rounded, as tall as the text line (no vertical padding), no icon. Without color data the badge is
 * neutral: muted text on a faint foreground ground. Shrinks with an ellipsis on a crowded line, down to
 * `minWidth`, but is never wider than its name plus the ground's insets (a short label is not padded out).
 */
export function LabelBadge({
  name,
  hostId,
  theme,
  fontSize,
  lineHeight,
  minWidth = 0,
  accessible = true,
}: {
  name: string;
  /** The host the label belongs to; null in lists that span hosts. */
  hostId: string | null;
  theme: PluginTheme;
  fontSize: number;
  lineHeight: number;
  /** Smallest width on a crowded line. */
  minWidth?: number;
  /** Off where the badge sits inside an element that already names the label (a menu row, a choice). */
  accessible?: boolean;
}) {
  const t = useT();
  const color = useContext(LabelColorContext)(hostId, name);
  const [natural, setNatural] = useState<number | null>(null);
  const textStyle = { color: color ? color.foreground : theme.colors.foregroundMuted, fontSize, lineHeight };
  return (
    <View
      accessible={accessible}
      accessibilityLabel={accessible ? t("a11y.label", { name }) : undefined}
      style={{
        flexShrink: 1,
        minWidth: minWidth > 0 ? shrinkFloor(minWidth, natural === null ? null : natural + LABEL_BADGE_INSET * 2) : 0,
        paddingHorizontal: LABEL_BADGE_INSET,
        borderRadius: 999,
        overflow: "hidden",
        backgroundColor: color ? color.tint : "transparent",
      }}
    >
      {color ? null : (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            top: 0,
            right: 0,
            bottom: 0,
            left: 0,
            backgroundColor: theme.colors.foreground,
            opacity: NEUTRAL_GROUND_OPACITY,
          }}
        />
      )}
      <Text numberOfLines={1} style={{ ...textStyle, flexShrink: 1 }}>
        {name}
      </Text>
      {minWidth > 0 ? (
        <NaturalWidthProbe onWidth={(width) => setNatural((current) => (current !== null && Math.abs(current - width) < 0.5 ? current : width))}>
          <Text style={textStyle}>{name}</Text>
        </NaturalWidthProbe>
      ) : null}
    </View>
  );
}
