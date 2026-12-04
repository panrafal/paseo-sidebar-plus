import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginSidebarViewProps, WorkspaceRef } from "@getpaseo/plugin/client";
import { useWorkspace } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { Fragment, memo, type ReactNode, useMemo } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { type DensityMetrics, type DisplaySettings, LIST_INSET, ROW_FIELDS, type RowField, densityMetrics, fieldsOnLine } from "../shared/display-settings";
import { CountChip } from "./count-chip";
import { HoverFill, type HoverReveal, RowRevealContext, useClearOnUnmount, useHoverReveal } from "./hover-reveal";
import { useT } from "./i18n";
import { useLabelFieldValues } from "./label-fields";
import { usePullRequestFieldValues } from "./pull-request-fields";
import { useRunningAgentCount } from "./running-agents";
import { useServiceFieldValues } from "./service-fields";
import { STATUS_SLOT_SIZE, StatusIndicator } from "./status-indicator";
import { lastActivityText, selectSnapshotFields, snapshotFieldText, useMinuteNow } from "./snapshot-fields";
import { useContextMenu } from "./web";
import type { WorkspaceActionsPage } from "./workspace-actions";

type Navigation = PluginSidebarViewProps["navigation"];

/**
 * Rendered content per field. A missing or null entry means the field has nothing to show.
 * Strings render as muted line text; components render as-is and must style their own text.
 */
export type RowFieldValues = Partial<Record<RowField, ReactNode | null>>;

const EMPTY_VALUES: RowFieldValues = {};
const DOT_GAP = 8;
const PADDING = 12;
/** Row action buttons (archive, ⋮): Paseo's 24px pointer controls, and a larger tap target on touch. */
const BUTTON_POINTER = 24;
const BUTTON_TOUCH = 28;
/** Distance from the list's right edge to the center of a heading's ⋮ button (8px padding + 28px button / 2). */
const HEADING_MENU_CENTER = 22;

function formatCount(value: number): string {
  if (value < 1000) return String(value);
  const thousands = value / 1000;
  return `${thousands < 10 ? thousands.toFixed(1).replace(/\.0$/, "") : Math.round(thousands)}k`;
}

/** Diff stats field content; the caller skips it when there are no changes, so its line can collapse. */
function DiffStats({
  additions,
  deletions,
  theme,
  metrics,
}: {
  additions: number;
  deletions: number;
  theme: PluginTheme;
  metrics: DensityMetrics;
}) {
  const text = { fontSize: metrics.secondaryFontSize, lineHeight: metrics.secondaryLineHeight };
  return (
    <View style={{ flexDirection: "row", gap: 4, flexShrink: 0 }}>
      {additions > 0 ? (
        <Text style={{ color: theme.colors.statusSuccess, ...text }}>+{formatCount(additions)}</Text>
      ) : null}
      {deletions > 0 ? (
        <Text style={{ color: theme.colors.statusDanger, ...text }}>−{formatCount(deletions)}</Text>
      ) : null}
    </View>
  );
}

/**
 * A secondary line. Renders nothing when none of its fields has a value, so the row collapses.
 * A flex row with centered items (not one Text), so icon fields line up with text fields on every platform.
 * Only the last field shrinks (with an ellipsis when it is text); anything still too wide is clipped,
 * so the line is cut from the end like a single truncated Text. Weighted shrinking would ellipsize
 * earlier fields by fractions of a pixel.
 */
function FieldLine({
  fields,
  values,
  theme,
  metrics,
}: {
  fields: RowField[];
  values: RowFieldValues;
  theme: PluginTheme;
  metrics: DensityMetrics;
}) {
  const present = fields.filter((field) => values[field] != null && values[field] !== false && values[field] !== "");
  if (present.length === 0) return null;
  const text = {
    color: theme.colors.foregroundMuted,
    fontSize: metrics.secondaryFontSize,
    lineHeight: metrics.secondaryLineHeight,
  };
  return (
    <View style={{ flexDirection: "row", alignItems: "center", overflow: "hidden", paddingLeft: STATUS_SLOT_SIZE + DOT_GAP }}>
      {present.map((field, index) => {
        const value = values[field];
        const shrink = index === present.length - 1 ? 1 : 0;
        return (
          <Fragment key={field}>
            {index > 0 ? <Text style={[text, { flexShrink: 0 }]}>{" · "}</Text> : null}
            {typeof value === "string" || typeof value === "number" ? (
              <Text numberOfLines={1} style={[text, { flexShrink: shrink, minWidth: 0 }]}>
                {value}
              </Text>
            ) : (
              <View style={{ flexShrink: shrink, minWidth: 0 }}>{value}</View>
            )}
          </Fragment>
        );
      })}
    </View>
  );
}

/** Line 2 of a pinned row: the project joins it when the project field is hidden. */
function pinnedLine2(settings: DisplaySettings): RowField[] {
  if (settings.fields.project !== "hidden") return fieldsOnLine(settings, "line2");
  return ROW_FIELDS.filter((field) => field === "project" || settings.fields[field] === "line2");
}

/**
 * A row action button (archive, ⋮). Sized to the title's line box with the overflow centered on it, so
 * showing it never changes the row height. Reports its hover and focus to the row's reveal state.
 */
function RowButton({
  icon,
  label,
  part,
  reveal,
  size,
  lineHeight,
  marginRight,
  onPress,
  theme,
}: {
  icon: string;
  label: string;
  /** Name of this part in the row's reveal state. */
  part: string;
  /** The row's reveal state; absent on touch, where the button always shows. */
  reveal?: HoverReveal;
  size: number;
  lineHeight: number;
  marginRight?: number;
  onPress(): void;
  theme: PluginTheme;
}) {
  useClearOnUnmount(reveal, part);
  return (
    <View style={{ height: lineHeight, justifyContent: "center", marginRight }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        {...reveal?.handlers(part)}
        onPress={onPress}
        hitSlop={4}
        style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
          width: size,
          height: size,
          marginVertical: (lineHeight - size) / 2,
          borderRadius: 6,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: pressed || hovered ? theme.colors.border : "transparent",
        })}
      >
        {({ hovered }: { pressed: boolean; hovered?: boolean }) => (
          <Icon name={icon} color={hovered ? theme.colors.foreground : theme.colors.foregroundMuted} size={14} />
        )}
      </Pressable>
    </View>
  );
}

export const WorkspaceRow = memo(function WorkspaceRow({
  reference,
  active,
  navigation,
  theme,
  settings,
  fieldValues = EMPTY_VALUES,
  pinned = false,
  indent,
  pressProps,
  touch,
  onMenu,
}: {
  reference: WorkspaceRef;
  active: boolean;
  navigation: Navigation;
  theme: PluginTheme;
  settings: DisplaySettings;
  /** Extra field content (for example from richer data feeds); overrides snapshot fields. */
  fieldValues?: RowFieldValues;
  /** In the Pinned section: no project heading above, so the row sits flush and names its project. */
  pinned?: boolean;
  /** Left padding; defaults to the indentation setting, or the row padding when pinned. */
  indent?: number;
  /** Long-press handling for the row (drag arming on touch). */
  pressProps?: { onLongPress?(): void; onPressOut?(): void; delayLongPress?: number };
  /**
   * Touch layout (native, or a compact web layout): no hover, so the ⋮ button always shows next to the
   * last activity and there is no one-click archive (a near miss on the ⋮ would archive).
   */
  touch: boolean;
  /** Opens the workspace ⋮ actions menu, on its first page or straight on a page (the archive confirmation). */
  onMenu(reference: WorkspaceRef, page?: WorkspaceActionsPage): void;
}) {
  const t = useT();
  const reveal = useHoverReveal();
  const titleSource = settings.title;
  const workspace = useWorkspace(reference, (item) => ({
    label:
      titleSource === "name"
        ? item.name
        : titleSource === "branch"
          ? (item.branch ?? item.title ?? item.name)
          : (item.title ?? item.name),
    indicator: item.indicator,
    kind: item.kind,
    additions: item.diffStat?.additions ?? 0,
    deletions: item.diffStat?.deletions ?? 0,
    archiving: item.archivingAt !== null,
  }));
  const snapshot = useWorkspace(reference, selectSnapshotFields);
  const metrics = useMemo(() => densityMetrics(settings), [settings]);
  const fieldFont = useMemo(
    () => ({ fontSize: metrics.secondaryFontSize, lineHeight: metrics.secondaryLineHeight }),
    [metrics],
  );
  const pullRequest = usePullRequestFieldValues(reference, theme, fieldFont, settings.checksDisplay);
  const services = useServiceFieldValues(reference, theme, fieldFont);
  const labels = useLabelFieldValues(snapshot?.labels ?? null, theme, fieldFont);
  const now = useMinuteNow();
  const additions = workspace?.additions ?? 0;
  const deletions = workspace?.deletions ?? 0;
  const values = useMemo<RowFieldValues>(() => {
    const text: RowFieldValues = snapshot ? snapshotFieldText(snapshot, now) : {};
    const diffStats =
      additions > 0 || deletions > 0 ? (
        <DiffStats additions={additions} deletions={deletions} theme={theme} metrics={metrics} />
      ) : null;
    return { ...text, diffStats, ...labels, ...pullRequest, ...services, ...fieldValues };
  }, [snapshot, now, additions, deletions, theme, metrics, labels, pullRequest, services, fieldValues]);
  const lastActivity = settings.showLastActivity && snapshot ? lastActivityText(snapshot, now, t) : null;
  const runningAgents = useRunningAgentCount(reference, settings.showRunningAgents);
  const archiving = workspace?.archiving ?? false;
  const contextMenuRef = useContextMenu(archiving ? null : () => onMenu(reference));
  if (!workspace) return null;
  // While the host archives the workspace: spinner for the dot, "Archiving…" for the last activity (no running agents chip), dimmed and inert.
  /**
   * Pointer layouts show the actions on hover (or keyboard focus) in place of the last activity, as in
   * Paseo's sidebar; the running agents chip stays. Touch shows the ⋮ always, after the last activity.
   */
  const actionsShown = !archiving && (touch || reveal.revealed);
  const timeShown = !archiving && lastActivity !== null && (touch || !reveal.revealed);
  const buttonSize = touch ? BUTTON_TOUCH : BUTTON_POINTER;
  return (
    <Pressable
      ref={contextMenuRef}
      accessibilityRole="button"
      accessibilityLabel={t(archiving ? "a11y.archivingWorkspace" : "a11y.openWorkspace", { name: workspace.label })}
      accessibilityState={{ disabled: archiving, busy: archiving }}
      disabled={archiving}
      onPress={() => navigation.openWorkspace(reference)}
      {...(touch ? null : reveal.handlers("row"))}
      {...pressProps}
      style={{
        minHeight: metrics.rowMinHeight,
        paddingVertical: metrics.rowPaddingVertical,
        paddingRight: PADDING,
        paddingLeft: indent ?? (pinned ? LIST_INSET + 4 : metrics.rowIndent),
        justifyContent: "center",
        gap: metrics.lineGap,
        backgroundColor: active ? theme.colors.surface2 : "transparent",
        opacity: archiving ? 0.6 : 1,
      }}
    >
      <HoverFill visible={!active && !archiving && reveal.revealed} theme={theme} />
      <View style={{ flexDirection: "row", alignItems: "center", gap: DOT_GAP }}>
        {archiving ? (
          <View style={{ width: STATUS_SLOT_SIZE, height: metrics.primaryLineHeight, alignItems: "center", justifyContent: "center" }}>
            {/* The smallest native spinner is 20pt; scale it to the status slot. */}
            <ActivityIndicator size="small" color={theme.colors.foregroundMuted} style={{ transform: [{ scale: 0.6 }] }} />
          </View>
        ) : (
          <StatusIndicator indicator={workspace.indicator} kind={workspace.kind} theme={theme} height={metrics.primaryLineHeight} />
        )}
        <Text
          numberOfLines={1}
          style={{
            flex: 1,
            minWidth: 0,
            color: theme.colors.foreground,
            fontSize: metrics.primaryFontSize,
            lineHeight: metrics.primaryLineHeight,
          }}
        >
          {workspace.label}
        </Text>
        {!archiving && runningAgents > 0 ? (
          <CountChip
            count={runningAgents}
            theme={theme}
            color={theme.colors.accent}
            accessibilityLabel={t("a11y.runningAgents", { count: runningAgents })}
          />
        ) : null}
        {archiving ? (
          <Text
            style={{
              flexShrink: 0,
              color: theme.colors.foregroundMuted,
              fontSize: metrics.secondaryFontSize,
              lineHeight: metrics.primaryLineHeight,
            }}
          >
            {t("row.archiving")}
          </Text>
        ) : null}
        {timeShown ? (
          <Text
            style={{
              flexShrink: 0,
              color: theme.colors.foregroundMuted,
              fontSize: metrics.secondaryFontSize,
              lineHeight: metrics.primaryLineHeight,
            }}
          >
            {lastActivity}
          </Text>
        ) : null}
        {actionsShown ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 2, flexShrink: 0 }}>
            {touch ? null : (
              <RowButton
                icon="Archive"
                label={t("a11y.archiveWorkspace", { name: workspace.label })}
                part="archive"
                reveal={reveal}
                size={buttonSize}
                lineHeight={metrics.primaryLineHeight}
                onPress={() => onMenu(reference, "archive")}
                theme={theme}
              />
            )}
            <RowButton
              icon="EllipsisVertical"
              label={t("a11y.workspaceActions", { name: workspace.label })}
              part="menu"
              reveal={touch ? undefined : reveal}
              size={buttonSize}
              lineHeight={metrics.primaryLineHeight}
              // Centered on the heading ⋮ buttons' column, whatever its size.
              marginRight={HEADING_MENU_CENTER - PADDING - buttonSize / 2}
              onPress={() => onMenu(reference)}
              theme={theme}
            />
          </View>
        ) : null}
      </View>
      {/* Pressable fields (the PR badge) report their hover to the row, so hovering them keeps it highlighted. */}
      <RowRevealContext.Provider value={touch ? null : reveal}>
        <FieldLine fields={pinned ? pinnedLine2(settings) : fieldsOnLine(settings, "line2")} values={values} theme={theme} metrics={metrics} />
        <FieldLine fields={fieldsOnLine(settings, "line3")} values={values} theme={theme} metrics={metrics} />
      </RowRevealContext.Provider>
    </Pressable>
  );
});
