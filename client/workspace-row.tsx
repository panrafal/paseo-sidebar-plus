import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginSidebarViewProps, WorkspaceRef } from "@getpaseo/plugin/client";
import { usePaseo, useWorkspace } from "@getpaseo/plugin/client";
import { Icon, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { memo, useCallback, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, Text, type TextStyle, View } from "react-native";
import { type DensityMetrics, type DisplaySettings, LIST_INSET, ROW_FIELDS, type RowField, densityMetrics, fieldsOnLine } from "../shared/display-settings";
import { CountChip } from "./count-chip";
import { useDoublePress } from "./double-press";
import { FieldLine, type RowFieldValues } from "./field-line";
import { HoverFill, type HoverReveal, RowRevealContext, useClearOnUnmount, useHoverReveal } from "./hover-reveal";
import { useT } from "./i18n";
import { useHostFieldValue } from "./host-field";
import { useLabelFieldValues } from "./label-fields";
import { usePullRequestFieldValues } from "./pull-request-fields";
import { useRunningAgentCount } from "./running-agents";
import { useServiceFieldValues } from "./service-fields";
import { STATUS_SLOT_SIZE, StatusIndicator } from "./status-indicator";
import { lastActivityText, selectSnapshotFields, snapshotFieldText, useMinuteNow } from "./snapshot-fields";
import { type MenuAnchor, measureAnchor } from "./popover-menu";
import { useRowMenu } from "./row-menu";
import { useContextMenu } from "./web";
import type { WorkspaceMenuRequest } from "./workspace-actions";

type Navigation = PluginSidebarViewProps["navigation"];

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

/** Line 2 of a row outside its project (Pinned, placed in a group): the project joins it when the project field is hidden. */
function outsideProjectLine2(settings: DisplaySettings): RowField[] {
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
  /** `anchor`: the button in window coordinates, for the menu it opens. */
  onPress(anchor: MenuAnchor | null): void;
  theme: PluginTheme;
}) {
  useClearOnUnmount(reveal, part);
  const ref = useRef<View>(null);
  return (
    <View style={{ height: lineHeight, justifyContent: "center", marginRight }}>
      <Pressable
        ref={ref}
        accessibilityRole="button"
        accessibilityLabel={label}
        {...reveal?.handlers(part)}
        onPress={() => measureAnchor(ref.current, onPress)}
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

/**
 * The title, edited in place: same font metrics and spot as the title text. Enter saves; Escape or leaving
 * the field cancels. Saving an empty title clears it, so the workspace name shows (as in the menu's rename).
 */
function TitleEditor({
  initial,
  placeholder,
  onSave,
  onCancel,
  theme,
  metrics,
}: {
  initial: string;
  placeholder: string;
  onSave(title: string): void;
  onCancel(): void;
  theme: PluginTheme;
  metrics: DensityMetrics;
}) {
  const t = useT();
  const [draft, setDraft] = useState(initial);
  // Enter blurs the field too; only the first of the two ends the edit.
  const done = useRef(false);
  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    if (save) onSave(draft);
    else onCancel();
  };
  return (
    <TextInput
      value={draft}
      onChangeText={setDraft}
      onSubmitEditing={() => finish(true)}
      onBlur={() => finish(false)}
      onKeyPress={(event) => {
        if (event.nativeEvent.key === "Escape") finish(false);
      }}
      placeholder={placeholder}
      placeholderTextColor={theme.colors.foregroundMuted}
      maxLength={200}
      autoFocus
      selectTextOnFocus
      accessibilityLabel={t("workspaceMenu.titleInput")}
      style={{
        flex: 1,
        minWidth: 0,
        height: metrics.primaryLineHeight,
        // A faint field behind the text; the negative margin keeps the text where the title was.
        marginHorizontal: -3,
        paddingHorizontal: 3,
        paddingVertical: 0,
        borderWidth: 0,
        borderRadius: 4,
        backgroundColor: theme.colors.surface0,
        color: theme.colors.foreground,
        fontSize: metrics.primaryFontSize,
        lineHeight: metrics.primaryLineHeight,
        // Web: no focus ring around a field that sits inline in the row.
        outlineStyle: "none" as TextStyle["outlineStyle"],
      }}
    />
  );
}

export const WorkspaceRow = memo(function WorkspaceRow({
  reference,
  active,
  navigation,
  theme,
  settings,
  fieldValues = EMPTY_VALUES,
  outsideProject = false,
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
  /** Outside its project (Pinned, or placed in a group): no project heading above, so the row names its project. */
  outsideProject?: boolean;
  /** Left padding; defaults to the indentation setting, or the row padding outside a project. */
  indent?: number;
  /** Long-press handling for the row (drag arming on touch). */
  pressProps?: { onLongPress?(): void; onPressOut?(): void; delayLongPress?: number };
  /**
   * Touch layout (native, or a compact web layout): no hover, so the ⋮ button always shows next to the
   * last activity and there is no one-click archive (a near miss on the ⋮ would archive).
   */
  touch: boolean;
  /**
   * Opens the workspace ⋮ actions menu, on its first page or straight on a page (the archive confirmation),
   * anchored to the pressed button or the right-click position.
   */
  onMenu(request: WorkspaceMenuRequest): void;
}) {
  const t = useT();
  const paseo = usePaseo();
  const toast = useToast();
  const [editingTitle, setEditingTitle] = useState(false);
  // The menu's Rename (pointer layouts) edits the title in place, as a double click does.
  const startRename = useCallback(() => setEditingTitle(true), []);
  const rowMenu = useRowMenu(startRename);
  // While its menu is open the row keeps its actions and hover fill: the popover covers the row.
  const reveal = useHoverReveal(rowMenu.menuOpen);
  const titleSource = settings.title;
  const workspace = useWorkspace(reference, (item) => ({
    title: item.title ?? item.name,
    name: item.name,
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
  const host = useHostFieldValue(reference.hostId, fieldFont);
  const now = useMinuteNow();
  const additions = workspace?.additions ?? 0;
  const deletions = workspace?.deletions ?? 0;
  const values = useMemo<RowFieldValues>(() => {
    const text: RowFieldValues = snapshot ? snapshotFieldText(snapshot, now) : {};
    const diffStats =
      additions > 0 || deletions > 0
        ? {
            content: <DiffStats additions={additions} deletions={deletions} theme={theme} metrics={metrics} />,
            shrink: "none" as const,
          }
        : null;
    return { ...text, diffStats, ...host, ...labels, ...pullRequest, ...services, ...fieldValues };
  }, [snapshot, now, additions, deletions, theme, metrics, host, labels, pullRequest, services, fieldValues]);
  const lastActivity = settings.showLastActivity && snapshot ? lastActivityText(snapshot, now, t) : null;
  const runningAgents = useRunningAgentCount(reference, settings.showRunningAgents);
  const archiving = workspace?.archiving ?? false;
  const openMenu = (page: WorkspaceMenuRequest["page"], anchor: MenuAnchor | null) =>
    onMenu({ reference, page, anchor, owner: rowMenu.id });
  const contextMenuRef = useContextMenu(archiving ? null : (anchor) => openMenu("menu", anchor));
  /**
   * Pointer layouts: a double click on the row renames it in place when the row shows the title or name
   * (a branch is not renamed here). The first click opens the workspace at once, as a single click does.
   * Touch keeps double taps as two taps; rename stays in the ⋮ menu there.
   */
  const canRename = !touch && !archiving && titleSource !== "branch";
  const onPress = useDoublePress(
    () => navigation.openWorkspace(reference),
    canRename ? () => setEditingTitle(true) : null,
  );
  const saveTitle = (draft: string) => {
    setEditingTitle(false);
    const title = draft.trim();
    if (title === (workspace?.title ?? "")) return;
    // Same call as the menu's rename; the row shows the new title once the host confirms it.
    paseo.workspaces
      .ref(reference)
      .setTitle(title.length > 0 ? title : null)
      .catch((error: unknown) => toast.show(error instanceof Error ? error.message : String(error), { variant: "error" }));
  };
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
      // While renaming, clicks in the field must not open the workspace.
      disabled={archiving || editingTitle}
      onPress={onPress}
      {...(touch ? null : reveal.handlers("row"))}
      {...pressProps}
      style={{
        minHeight: metrics.rowMinHeight,
        paddingVertical: metrics.rowPaddingVertical,
        paddingRight: PADDING,
        paddingLeft: indent ?? (outsideProject ? LIST_INSET + 4 : metrics.rowIndent),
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
        {editingTitle ? (
          <TitleEditor
            initial={workspace.title}
            placeholder={workspace.name}
            onSave={saveTitle}
            onCancel={() => setEditingTitle(false)}
            theme={theme}
            metrics={metrics}
          />
        ) : (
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
        )}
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
                onPress={(anchor) => openMenu("archive", anchor)}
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
              onPress={(anchor) => openMenu("menu", anchor)}
              theme={theme}
            />
          </View>
        ) : null}
      </View>
      {/* Pressable fields (the PR badge) report their hover to the row, so hovering them keeps it highlighted. */}
      <RowRevealContext.Provider value={touch ? null : reveal}>
        <FieldLine
          fields={outsideProject ? outsideProjectLine2(settings) : fieldsOnLine(settings, "line2")}
          values={values}
          paddingLeft={STATUS_SLOT_SIZE + DOT_GAP}
          theme={theme}
          metrics={metrics}
        />
        <FieldLine
          fields={fieldsOnLine(settings, "line3")}
          values={values}
          paddingLeft={STATUS_SLOT_SIZE + DOT_GAP}
          theme={theme}
          metrics={metrics}
        />
      </RowRevealContext.Provider>
    </Pressable>
  );
});
