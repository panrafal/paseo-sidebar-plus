import type { PluginTheme } from "@getpaseo/plugin";
import { Fragment, type ReactNode, useState } from "react";
import { type LayoutChangeEvent, Text, View } from "react-native";
import type { DensityMetrics, RowField } from "../shared/display-settings";
import { sidebarColors } from "./fork-sdk";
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
  /**
   * Chrome before the content's first letter (a label badge's ground). First on its line, the field hangs left
   * by this much, so its text lands on the line's rail as Paseo's label chips do.
   */
  readonly leadingInset?: number;
  /** The content is icons only, no text (a host glyph, a checks mark, review thumbs): see `mergedFieldLines`. */
  readonly iconOnly?: boolean;
}

/**
 * "Merge icon-only lines": when both lines have something to show and one of them shows nothing but icons, the
 * two read as one line (line 2's fields, then line 3's), so a lone glyph does not take a line of its own. Returns
 * the merged field list, or null to keep two lines.
 */
export function mergedFieldLines(line2: readonly RowField[], line3: readonly RowField[], values: RowFieldValues): RowField[] | null {
  const shown = (fields: readonly RowField[]) => fields.filter((field) => hasValue(values[field]));
  const iconsOnly = (fields: readonly RowField[]) =>
    fields.every((field) => {
      const value = values[field];
      return typeof value === "object" && value !== null && value.iconOnly === true;
    });
  const first = shown(line2);
  const second = shown(line3);
  if (first.length === 0 || second.length === 0) return null;
  return iconsOnly(first) || iconsOnly(second) ? [...first, ...second] : null;
}

/** A plain string renders as muted line text that shrinks with an ellipsis. */
export type FieldValue = string | FieldSpec;

/** Rendered content per field. A missing or null entry means the field has nothing to show. */
export type RowFieldValues = Partial<Record<RowField, FieldValue | null>>;

/**
 * An invisible copy of `children` laid out at natural width (in a container wider than any line), reporting that
 * width. For chips that shrink with an ellipsis down to a floor: the floor must never exceed the natural width,
 * or a short chip ("Now") is padded out to it. Inert and hidden from assistive tech; place it inside the chip.
 */
export function NaturalWidthProbe({ onWidth, children }: { onWidth(width: number): void; children: ReactNode }) {
  return (
    <View
      pointerEvents="none"
      aria-hidden
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ position: "absolute", left: 0, top: 0, width: 10000, opacity: 0, flexDirection: "row" }}
    >
      <RowRevealContext.Provider value={null}>
        <View onLayout={(event) => onWidth(event.nativeEvent.layout.width)} style={{ flexDirection: "row", alignItems: "center" }}>
          {children}
        </View>
      </RowRevealContext.Provider>
    </View>
  );
}

/**
 * A chip's floor on a crowded line: `floor`, but never above its natural width (`natural`, from a
 * `NaturalWidthProbe`, null until measured), rounded up so a chip at its natural width keeps its last character.
 */
export function shrinkFloor(floor: number, natural: number | null): number {
  return natural === null ? floor : Math.min(floor, Math.ceil(natural + 0.5));
}

/** Smallest width of an ellipsis field, in secondary font sizes: about an icon and two characters. */
export const FIELD_MIN_EMS = 3;

/**
 * Width an ellipsis field keeps while the line decides whether to switch fields to their compact variant, in
 * secondary font sizes: about eight characters (or the field's natural width when shorter). Ellipsis fields
 * give up only what lies above it before a compact variant is used; the layout itself can still shrink them
 * further, down to their `minWidth`, when even the compact variants do not fit.
 */
export const READABLE_MIN_EMS = 4.5;

/** Which fields switch to their compact variant first; fields not listed follow, in line order. */
const COMPACT_PRIORITY: readonly RowField[] = ["checks", "host"];

function hasValue(value: FieldValue | null | undefined): value is FieldValue {
  return value != null && value !== "";
}

interface MeasuredSpec {
  readonly field: RowField;
  readonly spec: FieldSpec;
}

/** Width of each field at its natural size (`full`) and of its compact variant (`compact`), from the probe. */
type Widths = Readonly<Record<string, number>>;

/**
 * The fields to show compact, given the measured widths: none while the ellipsis fields can absorb the overflow
 * keeping their readable minimum, else the fewest fields in `COMPACT_PRIORITY` order until they can. `tight`
 * when even every compact variant leaves too little room, so ellipsis fields go down to their `minWidth`. Null
 * while a needed width is unknown (everything shows full, shrinking as before, until then).
 */
export function compactFields(
  specs: readonly MeasuredSpec[],
  widths: Widths,
  natural: number,
  available: number,
  readableMin: number,
): FitPlan | null {
  const compact = new Set<RowField>();
  if (available <= 0 || natural <= 0) return null;
  const full = (field: RowField) => widths[`full:${field}`];
  for (const { field } of specs) if (full(field) === undefined) return null;
  /** What the ellipsis fields still showing in full can give up while keeping their readable minimum. */
  const slack = () =>
    specs.reduce((sum, { field, spec }) => {
      if (spec.shrink !== "ellipsis" || compact.has(field)) return sum;
      const width = full(field);
      const keep = Math.min(width, Math.max(spec.minWidth ?? 0, readableMin));
      return sum + Math.max(0, width - keep);
    }, 0);
  const candidates = specs
    .filter(({ spec }) => spec.compact !== undefined)
    .map(({ field }) => field)
    .sort((a, b) => rank(a) - rank(b));
  let width = natural;
  const fits = () => width - available <= slack() + 0.5;
  for (const field of candidates) {
    if (fits()) break;
    const compactWidth = widths[`compact:${field}`];
    if (compactWidth === undefined) return null;
    compact.add(field);
    width -= Math.max(0, full(field) - compactWidth);
  }
  return { compact, tight: !fits() };
}

/** How a measured line fits: which fields show compact, and whether ellipsis fields must go below their readable minimum. */
interface FitPlan {
  readonly compact: ReadonlySet<RowField>;
  readonly tight: boolean;
}

function rank(field: RowField): number {
  const index = COMPACT_PRIORITY.indexOf(field);
  return index === -1 ? COMPACT_PRIORITY.length : index;
}

/**
 * A secondary line of a workspace row, as in Paseo's sidebar: every field placed on it stays visible and
 * the fields share the width. Renders nothing when none of its fields has a value, so the row collapses.
 *
 * A flex row with centered items (not one Text), so icon fields line up with text fields on every platform.
 * When the line is too narrow, ellipsis fields shrink first, in proportion to their widths, so a long branch
 * gives up more than a short label, each keeping a readable minimum (about eight characters, `READABLE_MIN_EMS`,
 * or its natural width when shorter). Only when that is not enough do fields with a `compact` variant switch to
 * it, one at a time in a fixed priority (the checks text first, then the host name), until the rest fits. If
 * even every compact variant does not make room, ellipsis fields go on down to their `minWidth`. Fixed fields
 * never shrink. Whatever still does not fit at the minimums is clipped at the end of the line.
 *
 * Fitting is measured, not guessed: an invisible copy of the line (rendered only when a field has a compact
 * variant) gives each field's natural width and its compact variant's width, and the line's own layout gives
 * the space. None of these depends on which variant shows, so switching cannot loop.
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
  const [widths, setWidths] = useState<Widths>({});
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
  // Measured too when a field shrinks to a floor: the floor is capped at its natural width (see `minWidthOf`).
  const measure = specs.some(({ spec }) => spec.compact !== undefined || (spec.shrink === "ellipsis" && (spec.minWidth ?? 0) > 0));
  // Unmeasured counts as fitting: the full variants show until every width is known.
  const readableMin = metrics.secondaryFontSize * READABLE_MIN_EMS;
  const plan = measure ? compactFields(specs, widths, naturalWidth, lineWidth, readableMin) : null;
  /**
   * The width an ellipsis field never shrinks below: once measured and not tight, its readable minimum (or its
   * natural width when shorter), so a short host name is not cut while a long branch has room to give. Never
   * above its natural width once measured: a floor wider than the field would pad it with empty space.
   */
  const minWidthOf = (field: RowField, spec: FieldSpec): number => {
    const natural = widths[`full:${field}`];
    const floor = shrinkFloor(spec.minWidth ?? 0, natural ?? null);
    if (!plan || plan.tight || natural === undefined) return floor;
    // Rounded up: measured widths are fractional and kept within half a pixel, so a field at exactly its
    // measured width could be a fraction short and cut its last character.
    return Math.ceil(Math.min(natural, Math.max(floor, readableMin)) + 0.5);
  };
  const separator = <Text style={[text, { flexShrink: 0, color: sidebarColors(theme).tertiary }]}>{" · "}</Text>;
  const onLineLayout = (event: LayoutChangeEvent) => {
    const width = event.nativeEvent.layout.width - paddingLeft;
    setLineWidth((current) => (Math.abs(current - width) < 0.5 ? current : width));
  };
  const onNaturalLayout = (event: LayoutChangeEvent) => {
    const width = event.nativeEvent.layout.width;
    setNaturalWidth((current) => (Math.abs(current - width) < 0.5 ? current : width));
  };
  const onFieldLayout = (key: string) => (event: LayoutChangeEvent) => {
    const width = event.nativeEvent.layout.width;
    setWidths((current) => (current[key] !== undefined && Math.abs(current[key] - width) < 0.5 ? current : { ...current, [key]: width }));
  };
  const fixed = { flexDirection: "row", alignItems: "center", flexShrink: 0 } as const;
  return (
    <View
      // Always attached: react-native-web decides at mount whether a view reports layout, so a line whose
      // compact field arrives later (descriptor feed, host list) would never learn its width.
      onLayout={onLineLayout}
      style={{ flexDirection: "row", alignItems: "center", overflow: "hidden", paddingLeft }}
    >
      {specs.map(({ field, spec }, index) => {
        // A compact variant is fixed width (an icon): it neither shrinks nor keeps the ellipsis minimum.
        const showCompact = plan !== null && plan.compact.has(field) && spec.compact !== undefined;
        return (
          <Fragment key={field}>
            {index > 0 ? separator : null}
            <View
              style={[
                spec.shrink === "ellipsis" && !showCompact
                  ? { flexDirection: "row", alignItems: "center", flexShrink: 1, minWidth: minWidthOf(field, spec) }
                  : fixed,
                index === 0 && spec.leadingInset && !showCompact ? { marginLeft: -spec.leadingInset } : null,
              ]}
            >
              {showCompact ? spec.compact : spec.content}
            </View>
          </Fragment>
        );
      })}
      {measure ? (
        // Natural width probe: wider than any line, so nothing in it shrinks; transparent, inert, and hidden
        // from assistive tech. Its pressables must not report hover to the row. One row of the line at natural
        // widths (each field measured too), and one of the compact variants.
        <View
          pointerEvents="none"
          aria-hidden
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={{ position: "absolute", left: 0, top: 0, width: 10000, opacity: 0 }}
        >
          <RowRevealContext.Provider value={null}>
            <View style={{ flexDirection: "row" }}>
              <View onLayout={onNaturalLayout} style={{ flexDirection: "row", alignItems: "center" }}>
                {specs.map(({ field, spec }, index) => (
                  <Fragment key={field}>
                    {index > 0 ? separator : null}
                    <View onLayout={onFieldLayout(`full:${field}`)} style={fixed}>
                      {spec.content}
                    </View>
                  </Fragment>
                ))}
              </View>
            </View>
            <View style={{ flexDirection: "row" }}>
              {specs.map(({ field, spec }) =>
                spec.compact !== undefined ? (
                  <View key={field} onLayout={onFieldLayout(`compact:${field}`)} style={fixed}>
                    {spec.compact}
                  </View>
                ) : null,
              )}
            </View>
          </RowRevealContext.Provider>
        </View>
      ) : null}
    </View>
  );
}
