import type { PluginTheme } from "@getpaseo/plugin";
import { useMemo } from "react";
import { View } from "react-native";
import { FIELD_MIN_EMS, type RowFieldValues } from "./field-line";
import { LABEL_BADGE_INSET, LabelBadge } from "./label-badge";
import type { FieldFont } from "./pull-request-fields";

/** Space between badges: tighter than between fields, so several labels read as one field (as in Paseo). */
const BADGE_GAP = 4;

/** Smallest width of one label badge: about two characters inside its ground. */
const badgeMinWidth = (font: FieldFont) => font.fontSize * FIELD_MIN_EMS + LABEL_BADGE_INSET * 2;

/**
 * Labels field content for a row, from `SnapshotFieldData.labels` ("\n"-joined names): one badge per label, as
 * in Paseo's sidebar (see `LabelBadge`), colored by the view's label colors when it has them.
 * Not pressable: a press falls through to the row and opens the workspace.
 * On a crowded line each badge shrinks on its own, its name cut with an ellipsis, down to `badgeMinWidth`.
 */
export function useLabelFieldValues(
  labels: string | null,
  hostId: string,
  theme: PluginTheme,
  font: FieldFont,
): Pick<RowFieldValues, "labels"> | null {
  return useMemo(() => {
    if (!labels) return null;
    const names = labels.split("\n");
    const minWidth = badgeMinWidth(font);
    return {
      labels: {
        content: (
          <View style={{ flexDirection: "row", alignItems: "center", gap: BADGE_GAP, flexShrink: 1, minWidth: 0 }}>
            {names.map((name) => (
              <LabelBadge
                key={name}
                name={name}
                hostId={hostId}
                theme={theme}
                fontSize={font.fontSize}
                lineHeight={font.lineHeight}
                minWidth={minWidth}
              />
            ))}
          </View>
        ),
        shrink: "ellipsis",
        leadingInset: LABEL_BADGE_INSET,
        // Every badge keeps its minimum.
        minWidth: names.length * minWidth + (names.length - 1) * BADGE_GAP,
      },
    };
  }, [labels, hostId, theme, font]);
}
