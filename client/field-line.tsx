import type { PluginTheme } from "@getpaseo/plugin";
import { Fragment, type ReactNode, useState } from "react";
import { type LayoutChangeEvent, Text, View } from "react-native";
import type { DensityMetrics, RowField } from "../shared/display-settings";
import { RowRevealContext } from "./hover-reveal";

/**
 * How a field behaves when its line is too narrow:
 * - "none": keeps its natural width (PR number, diff stats, icons);
 * - "ellipsis": shrinks with the rest of the line's ellipsis fields, its text cut with an ellipsis, down to
 *   its `minWidth` (branch, project, labels, service names).
 */
export type FieldShrink = "none" | "ellipsis";

/**
 * One field's content on a secondary line, with its shrink behaviour. New fields (host, PR review state,
 * PR stack position…) add a value of this shape; `FieldLine` does the rest.
 */
export interface FieldSpec {
  readonly content: ReactNode;
  readonly shrink: FieldShrink;
  /** Ellipsis fields: the width they never shrink below (an icon and a few characters). */
  readonly minWidth?: number;
  /**
   * A narrower variant (the checks badge without its text), used when the line does not fit with every
   * field at its natural width. Must not be wider than `content`.
   */
  readonly compact?: ReactNode;
}

/** A plain string renders as muted line text that shrinks with an ellipsis. */
export type FieldValue = string | FieldSpec;

/** Rendered content per field. A missing or null entry means the field has nothing to show. */
export type RowFieldValues = Partial<Record<RowField, FieldValue | null>>;

/** Smallest width of an ellipsis field, in secondary font sizes: about an icon and two characters. */
export const FIELD_MIN_EMS = 3;

function hasValue(value: FieldValue | null | undefined): value is FieldValue {
  return value != null && value !== "";
}

/**
 * A secondary line of a workspace row, as in Paseo's sidebar: every field placed on it stays visible and
 * the fields share the width. Renders nothing when none of its fields has a value, so the row collapses.
 *
 * A flex row with centered items (not one Text), so icon fields line up with text fields on every platform.
 * When the line is too narrow, fields with a `compact` variant switch to it first (the checks badge drops
 * its text); then ellipsis fields shrink, each down to its `minWidth`, in proportion to their widths, so a
 * long branch gives up more than a short label. Fixed fields never shrink. Whatever still does not fit at
 * the minimums is clipped at the end of the line.
 *
 * Fitting is measured, not guessed: an invisible copy of the line at natural widths (rendered only when a
 * field has a compact variant) gives the content width, and the line's own layout gives the space. Neither
 * depends on which variant shows, so switching cannot loop.
 */
export function FieldLine({
  fields,
  values,
  paddingLeft,
  theme,
  metrics,
}: {
  fields: readonly RowField[];
  values: RowFieldValues;
  paddingLeft: number;
  theme: PluginTheme;
  metrics: DensityMetrics;
}) {
  const [lineWidth, setLineWidth] = useState(0);
  const [naturalWidth, setNaturalWidth] = useState(0);
  const present = fields.flatMap((field) => {
    const value = values[field];
    return hasValue(value) ? [{ field, value }] : [];
  });
  if (present.length === 0) return null;
  const text = {
    color: theme.colors.foregroundMuted,
    fontSize: metrics.secondaryFontSize,
    lineHeight: metrics.secondaryLineHeight,
  };
  const stringMinWidth = metrics.secondaryFontSize * FIELD_MIN_EMS;
  const specOf = (value: FieldValue): FieldSpec =>
    typeof value === "string"
      ? {
          content: (
            <Text numberOfLines={1} style={[text, { flexShrink: 1 }]}>
              {value}
            </Text>
          ),
          shrink: "ellipsis",
          minWidth: stringMinWidth,
        }
      : value;
  const specs = present.map(({ field, value }) => ({ field, spec: specOf(value) }));
  const measure = specs.some(({ spec }) => spec.compact !== undefined);
  // Unmeasured counts as fitting: the full variant shows until both widths are known.
  const compact = measure && lineWidth > 0 && naturalWidth > lineWidth + 0.5;
  const separator = <Text style={[text, { flexShrink: 0 }]}>{" · "}</Text>;
  const onLineLayout = (event: LayoutChangeEvent) => {
    const width = event.nativeEvent.layout.width - paddingLeft;
    setLineWidth((current) => (Math.abs(current - width) < 0.5 ? current : width));
  };
  const onNaturalLayout = (event: LayoutChangeEvent) => {
    const width = event.nativeEvent.layout.width;
    setNaturalWidth((current) => (Math.abs(current - width) < 0.5 ? current : width));
  };
  return (
    <View
      // Always attached: react-native-web decides at mount whether a view reports layout, so a line whose
      // compact field arrives later (descriptor feed, host list) would never learn its width.
      onLayout={onLineLayout}
      style={{ flexDirection: "row", alignItems: "center", overflow: "hidden", paddingLeft }}
    >
      {specs.map(({ field, spec }, index) => {
        // A compact variant is fixed width (an icon): it neither shrinks nor keeps the ellipsis minimum.
        const showCompact = compact && spec.compact !== undefined;
        return (
          <Fragment key={field}>
            {index > 0 ? separator : null}
            <View
              style={
                spec.shrink === "ellipsis" && !showCompact
                  ? { flexDirection: "row", alignItems: "center", flexShrink: 1, minWidth: spec.minWidth ?? 0 }
                  : { flexDirection: "row", alignItems: "center", flexShrink: 0 }
              }
            >
              {showCompact ? spec.compact : spec.content}
            </View>
          </Fragment>
        );
      })}
      {measure ? (
        // Natural width probe: wider than any line, so nothing in it shrinks; transparent, inert, and hidden
        // from assistive tech. Its pressables must not report hover to the row.
        <View
          pointerEvents="none"
          aria-hidden
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={{ position: "absolute", left: 0, top: 0, width: 10000, flexDirection: "row", opacity: 0 }}
        >
          <RowRevealContext.Provider value={null}>
            <View onLayout={onNaturalLayout} style={{ flexDirection: "row", alignItems: "center" }}>
              {specs.map(({ field, spec }, index) => (
                <Fragment key={field}>
                  {index > 0 ? separator : null}
                  <View style={{ flexDirection: "row", alignItems: "center", flexShrink: 0 }}>{spec.content}</View>
                </Fragment>
              ))}
            </View>
          </RowRevealContext.Provider>
        </View>
      ) : null}
    </View>
  );
}
