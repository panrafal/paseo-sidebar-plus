import type { PluginTheme, WorkspaceIndicator } from "@getpaseo/plugin";
import type { PluginSidebarViewProps, WorkspaceRef } from "@getpaseo/plugin/client";
import { usePaseo, useWorkspace } from "@getpaseo/plugin/client";
import { Icon, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { memo, useCallback, useMemo, useRef, useState, useContext } from "react";
import { ActivityIndicator, Pressable, Text, type TextStyle, View } from "react-native";
import {
  type DensityMetrics,
  type DisplaySettings,
  LIST_INSET,
  type ProjectDisplay,
  type RowField,
  densityMetrics,
  fieldsOnLine,
} from "../shared/display-settings";
import { BUCKET_PREFIX_SEPARATOR } from "../shared/auto-include";
import { placeholderColor } from "./form-controls";
import { CountChip } from "./count-chip";
import { useDoublePress } from "./double-press";
import { FIELD_MIN_EMS, FieldLine, type FieldValue, type RowFieldValues, mergedFieldLines } from "./field-line";
import { groupColorValue } from "./group-editor";
import { HoverFill, type HoverReveal, RowRevealContext, useClearOnUnmount, useHoverReveal } from "./hover-reveal";
import { type Translate, useT } from "./i18n";
import { sidebarColors } from "./fork-sdk";
import { useHostFieldValue } from "./host-field";
import { type ProjectIconSource, ProjectIconView, ProjectStatusIcon, useRowSurface } from "./project-icon";
import type { Appearance } from "../shared/appearance";
import { useLabelFieldValues } from "./label-fields";
import { usePullRequestFieldValues } from "./pull-request-fields";
import { useRunningAgentCount } from "./running-agents";
import { useServiceFieldValues } from "./service-fields";
import { STATUS_SLOT_GAP, STATUS_SLOT_SIZE, StatusIndicator, doneDotTone, indicatorColor } from "./status-indicator";
import { lastActivityText, selectSnapshotFields, snapshotFieldText, useMinuteNow } from "./snapshot-fields";
import { type MenuAnchor, measureAnchor } from "./popover-menu";
import { useRowMenu } from "./row-menu";
import { SelectionCheckbox, pressOrSelect, useModifierSelect, useRowSelection, RowIdContext } from "./selection-checkbox";
import { useContextMenu } from "./web";
import type { WorkspaceMenuRequest } from "./workspace-actions";
import { normalizeIndicator } from "../shared/indicator";
import { useFirstAgentTitle } from "./agent-titles";

type Navigation = PluginSidebarViewProps["navigation"];

const EMPTY_VALUES: RowFieldValues = {};
const DOT_GAP = STATUS_SLOT_GAP;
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

/** A row's place in a tree of child workspaces ("Group child workspaces"). */
export interface RowTree {
  /** 0 for a top-level row. */
  readonly depth: number;
  /** For each ancestor depth from 1 to `depth - 1`: its vertical line continues past this row (see `RowNode.guides`). */
  readonly guides: readonly boolean[];
  /** Last among its siblings: its line stops at its elbow. */
  readonly last: boolean;
  /** Left padding of a top-level row in the same container. */
  readonly baseIndent: number;
  /** Indentation per level; 0 with indentation "None" (lines then share one column). */
  readonly step: number;
  /** The row's children, when it has some: the chevron that folds them, and their count on line 1. */
  readonly children: {
    /** Its descendants at every level, as the container shows them (folded or not). */
    readonly count: number;
    readonly collapsed: boolean;
    /** Most urgent status among the children, shown on the chevron while they are folded. */
    readonly urgent: WorkspaceIndicator | null;
    onToggle(): void;
  } | null;
}

const TREE_LINE = 1;

/**
 * Tree connector lines in the leading slot, behind the status mark: a vertical line down each ancestor level
 * still running, an elbow into this row (stopping there on the last sibling), and a line down from this row's
 * own slot to its first child while its children show. Lines span the whole row height, so they stay
 * continuous across multi-line rows and from row to row.
 */
function TreeLines({ tree, metrics, theme }: { tree: RowTree; metrics: DensityMetrics; theme: PluginTheme }) {
  const center = (depth: number) => tree.baseIndent + depth * tree.step + STATUS_SLOT_SIZE / 2 - TREE_LINE / 2;
  const elbowY = metrics.rowPaddingVertical + metrics.primaryLineHeight / 2;
  // Exactly the grey of an idle/done status dot (color and opacity). The opacity goes on one layer holding every
  // line, so where lines meet (elbows) the joint is not drawn twice as dark.
  const tone = doneDotTone(theme);
  const lines: { key: string; left: number; top: number; width: number; height?: number; bottom?: number }[] = [];
  for (let level = 1; level < tree.depth; level += 1)
    if (tree.guides[level - 1]) lines.push({ key: `guide${level}`, left: center(level - 1), top: 0, width: TREE_LINE, bottom: 0 });
  if (tree.depth > 0) {
    const x = center(tree.depth - 1);
    lines.push(
      tree.last
        ? { key: "stem", left: x, top: 0, width: TREE_LINE, height: elbowY }
        : { key: "stem", left: x, top: 0, width: TREE_LINE, bottom: 0 },
    );
    // Into the status mark; without indentation, past it toward the title.
    const end = tree.step > 0 ? center(tree.depth) : center(tree.depth) + STATUS_SLOT_SIZE / 2 + DOT_GAP / 2;
    lines.push({ key: "elbow", left: x, top: elbowY - TREE_LINE / 2, width: Math.max(0, end - x), height: TREE_LINE });
  }
  if (tree.children && !tree.children.collapsed)
    lines.push({ key: "down", left: center(tree.depth), top: elbowY + STATUS_SLOT_SIZE / 2, width: TREE_LINE, bottom: 0 });
  return (
    <View pointerEvents="none" style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0, opacity: tone.opacity }}>
      {lines.map(({ key, ...line }) => (
        <View key={key} style={{ position: "absolute", backgroundColor: tone.color, ...line }} />
      ))}
    </View>
  );
}

/**
 * The status slot of a parent row: a chevron folding its children, in place of the status mark. The chevron
 * takes the row's own status color (needs input, failed, running, ready to review); while the children are
 * folded, a dot at its corner shows their most urgent status. Pressing it does not open the workspace.
 *
 * It reports its hover and focus to the row (`reveal`, pointer layouts): on web, moving onto a nested pressable
 * ends the row's own hover, and where the chevron only shows while the row is hovered (rows outside their
 * project, which show the project icon otherwise) it would vanish under the pointer before it could be clicked.
 */
function ChildrenToggle({
  name,
  indicator,
  toggle,
  height,
  reveal,
  theme,
}: {
  name: string;
  indicator: WorkspaceIndicator;
  toggle: NonNullable<RowTree["children"]>;
  height: number;
  /** The row's reveal state; absent on touch. */
  reveal?: HoverReveal;
  theme: PluginTheme;
}) {
  const t = useT();
  useClearOnUnmount(reveal, "childrenToggle");
  const color = indicator === "done" ? theme.colors.foregroundMuted : indicatorColor(theme, indicator);
  const dot = toggle.collapsed ? toggle.urgent : null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${t(toggle.collapsed ? "a11y.expandChildren" : "a11y.collapseChildren", { name })}, ${t(
        "a11y.status",
        { status: t(`status.${normalizeIndicator(indicator)}`) },
      )}`}
      accessibilityState={{ expanded: !toggle.collapsed }}
      {...reveal?.handlers("childrenToggle")}
      onPress={toggle.onToggle}
      hitSlop={4}
      style={{ width: STATUS_SLOT_SIZE, height, flexShrink: 0, alignItems: "center", justifyContent: "center" }}
    >
      <Icon name={toggle.collapsed ? "ChevronRight" : "ChevronDown"} color={color} size={14} />
      {dot ? (
        <View
          style={{
            position: "absolute",
            right: -1,
            bottom: (height - STATUS_SLOT_SIZE) / 2,
            width: 7,
            height: 7,
            borderRadius: 3.5,
            borderWidth: 1,
            borderColor: theme.colors.surface0,
            backgroundColor: indicatorColor(theme, dot),
          }}
        />
      ) : null}
    </Pressable>
  );
}

/** The project a row names with its icon in the leading slot (rows shown outside their project's heading). */
export interface RowProject {
  readonly source: ProjectIconSource;
  /** The project's Sidebar++ appearance: its icon replaces the default one. */
  readonly appearance: Appearance;
}

/**
 * The leading slot of a row outside its project's heading: the project's icon, with the workspace status as a
 * dot at its corner (see `ProjectStatusIcon`), in place of the plain status mark.
 */
function ProjectSlot({
  project,
  indicator,
  active,
  hovered,
  height,
  theme,
}: {
  project: RowProject;
  indicator: WorkspaceIndicator;
  active: boolean;
  hovered: boolean;
  height: number;
  theme: PluginTheme;
}) {
  const t = useT();
  const surface = useRowSurface(theme);
  const backdrop = active
    ? { surface: sidebarColors(theme).selected, overlay: null }
    : { surface, overlay: hovered ? sidebarColors(theme).hover : null };
  return (
    <View
      accessibilityLabel={t("a11y.status", { status: t(`status.${normalizeIndicator(indicator)}`) })}
      style={{ width: STATUS_SLOT_SIZE, height, flexShrink: 0, alignItems: "center", justifyContent: "center" }}
    >
      <ProjectStatusIcon
        project={project.source}
        appearance={project.appearance}
        indicator={indicator}
        backdrop={backdrop}
        theme={theme}
      />
    </View>
  );
}

/**
 * The project field as the "Project display" option asks: the name (in the project's Sidebar++ color, when it has
 * one), the project's icon as the row's leading slot draws it, or both. The name shrinks with an ellipsis; the
 * icon keeps its size, and is what icon + name falls back to on a line that does not fit. Without the project
 * (`project` null) the name shows.
 */
function projectFieldSpec(
  name: string,
  project: RowProject | null,
  display: ProjectDisplay,
  theme: PluginTheme,
  metrics: DensityMetrics,
  t: Translate,
): FieldValue {
  const color = project?.appearance.color ? groupColorValue(project.appearance.color, theme) : null;
  const label = (
    <Text
      numberOfLines={1}
      style={{
        flexShrink: 1,
        color: color ?? theme.colors.foregroundMuted,
        fontSize: metrics.secondaryFontSize,
        lineHeight: metrics.secondaryLineHeight,
      }}
    >
      {name}
    </Text>
  );
  const minWidth = metrics.secondaryFontSize * FIELD_MIN_EMS;
  if (!project || display === "name") return color ? { content: label, shrink: "ellipsis", minWidth } : name;
  const icon = (
    <ProjectIconView project={project.source} appearance={project.appearance} size={metrics.secondaryFontSize} theme={theme} />
  );
  const iconOnly = (
    <View
      accessible
      accessibilityLabel={t("a11y.project", { name })}
      style={{ height: metrics.secondaryLineHeight, justifyContent: "center" }}
    >
      {icon}
    </View>
  );
  if (display === "icon") return { content: iconOnly, shrink: "none", iconOnly: true };
  return {
    content: (
      <View
        accessible
        accessibilityLabel={t("a11y.project", { name })}
        style={{ flexDirection: "row", alignItems: "center", gap: 4, flexShrink: 1, minWidth: 0 }}
      >
        {icon}
        {label}
      </View>
    ),
    shrink: "ellipsis",
    minWidth,
    compact: iconOnly,
  };
}

/**
 * The fields a row shows on a line. The project field shows only where its setting places it, and only on rows
 * outside their project's heading: under the heading it would repeat the heading.
 */
function rowFieldsOnLine(settings: DisplaySettings, line: "line2" | "line3", outside: boolean): RowField[] {
  const fields = fieldsOnLine(settings, line);
  return outside ? fields : fields.filter((field) => field !== "project");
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
      placeholderTextColor={placeholderColor(theme)}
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
  tree,
  titlePrefix = null,
  hidden = false,
  project = null,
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
  /** Outside its project (Pinned, or placed in a group): no project heading above, so the project field may show (see `rowFieldsOnLine`). */
  outsideProject?: boolean;
  /** Left padding; defaults to the indentation setting, or the row padding outside a project. */
  indent?: number;
  /** Its place in a tree of child workspaces ("Group child workspaces"): connector lines and the fold chevron. */
  tree?: RowTree;
  /**
   * Muted text before the title (the bucket a lone included workspace falls into, see `RowNode.titlePrefix`).
   * Display only: renaming edits the real title.
   */
  titlePrefix?: string | null;
  /** Hidden from the ⋮ menu (shown after "Show more", or while open): the title is muted. */
  hidden?: boolean;
  /**
   * Shown outside its project's heading (Pinned, placed in or included by a group, status and label sections):
   * the project's icon leads the row, carrying the status dot. A parent row (child workspaces) shows its fold
   * chevron there instead while hovered, and always on touch, where there is no hover to reveal it. When the row
   * shows the project field on a line, that names the project and the plain status mark leads instead.
   */
  project?: RowProject | null;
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
  // No title of its own: its first agent's title rather than its name (often just its branch).
  const agentTitle = useFirstAgentTitle(reference.key);
  const workspace = useWorkspace(reference, (item) => ({
    title: item.title ?? agentTitle ?? item.name,
    name: item.name,
    label:
      titleSource === "name"
        ? item.name
        : titleSource === "branch"
          ? (item.branch ?? item.title ?? agentTitle ?? item.name)
          : (item.title ?? agentTitle ?? item.name),
    indicator: normalizeIndicator(item.indicator),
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
  const labels = useLabelFieldValues(snapshot?.labels ?? null, reference.hostId, theme, fieldFont);
  const host = useHostFieldValue(reference.hostId, fieldFont);
  const now = useMinuteNow();
  const additions = workspace?.additions ?? 0;
  const deletions = workspace?.deletions ?? 0;
  const projectDisplay = settings.projectDisplay;
  const values = useMemo<RowFieldValues>(() => {
    const text: RowFieldValues = snapshot ? snapshotFieldText(snapshot, now) : {};
    const diffStats =
      additions > 0 || deletions > 0
        ? {
            content: <DiffStats additions={additions} deletions={deletions} theme={theme} metrics={metrics} />,
            shrink: "none" as const,
          }
        : null;
    const projectField: RowFieldValues =
      typeof text.project === "string" && text.project ? { project: projectFieldSpec(text.project, project, projectDisplay, theme, metrics, t) } : {};
    return { ...text, ...projectField, diffStats, ...host, ...labels, ...pullRequest, ...services, ...fieldValues };
  }, [snapshot, now, additions, deletions, theme, metrics, host, labels, pullRequest, services, fieldValues, project, projectDisplay, t]);
  const lastActivity = settings.showLastActivity && snapshot ? lastActivityText(snapshot, now, t) : null;
  const runningAgents = useRunningAgentCount(reference, settings.showRunningAgents);
  const archiving = workspace?.archiving ?? false;
  /**
   * Selection mode (see `client/selection-panel.tsx`): the row is a checkbox. A press toggles it (it opens nothing), the
   * leading slot shows the checkbox, a checked row takes the selected fill (the open workspace does not), and there
   * are no row buttons, right-click menu, rename or drag meanwhile.
   */
  const selection = useRowSelection();
  /** Cmd/Ctrl+click (web) toggles the row in the selection, entering selection mode, instead of opening it. */
  const modifierSelect = useModifierSelect();
  const rowId = useContext(RowIdContext);
  const checked = selection?.selected.has(reference.key) ?? false;
  const openMenu = (page: WorkspaceMenuRequest["page"], anchor: MenuAnchor | null) =>
    onMenu({ reference, page, anchor, owner: rowMenu.id });
  const contextMenuRef = useContextMenu(archiving || selection ? null : (anchor) => openMenu("menu", anchor));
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
  const actionsShown = !archiving && !selection && (touch || reveal.revealed);
  const timeShown = !archiving && lastActivity !== null && (touch || selection !== null || !reveal.revealed);
  const highlighted = selection ? checked : active;
  const buttonSize = touch ? BUTTON_TOUCH : BUTTON_POINTER;
  const fieldsOutside = outsideProject || project !== null;
  const line2Fields = rowFieldsOnLine(settings, "line2", fieldsOutside);
  const line3Fields = rowFieldsOnLine(settings, "line3", fieldsOutside);
  const mergedLine = settings.mergeIconLines ? mergedFieldLines(line2Fields, line3Fields, values) : null;
  /** The project field shows on line 2 or 3: it names the project, so the leading slot need not. */
  const projectOnLine = fieldsOutside && settings.fields.project !== "hidden" && values.project != null;
  const leadingProject = projectOnLine ? null : project;
  return (
    <Pressable
      ref={contextMenuRef}
      accessibilityRole={selection ? "checkbox" : "button"}
      accessibilityLabel={
        selection
          ? titlePrefix
            ? `${titlePrefix}${BUCKET_PREFIX_SEPARATOR}${workspace.label}`
            : workspace.label
          : t(archiving ? "a11y.archivingWorkspace" : "a11y.openWorkspace", {
              name: titlePrefix ? `${titlePrefix}${BUCKET_PREFIX_SEPARATOR}${workspace.label}` : workspace.label,
            })
      }
      accessibilityState={selection ? { checked, disabled: archiving } : { disabled: archiving, busy: archiving }}
      aria-checked={selection ? checked : undefined}
      // While renaming, clicks in the field must not open the workspace.
      disabled={archiving || editingTitle}
      onPress={pressOrSelect(
        selection ? () => selection.toggle(reference.key, rowId ?? undefined) : onPress,
        modifierSelect ? (mode) => modifierSelect([reference.key], mode, { rowId: rowId ?? undefined }) : null,
      )}
      {...(touch ? null : reveal.handlers("row"))}
      {...(selection ? null : pressProps)}
      style={{
        minHeight: metrics.rowMinHeight,
        paddingVertical: metrics.rowPaddingVertical,
        paddingRight: PADDING,
        paddingLeft: indent ?? (outsideProject ? LIST_INSET + 4 : metrics.rowIndent),
        justifyContent: "center",
        gap: metrics.lineGap,
        backgroundColor: highlighted ? sidebarColors(theme).selected : "transparent",
        opacity: archiving ? 0.6 : 1,
      }}
    >
      <HoverFill visible={!highlighted && !archiving && reveal.revealed} theme={theme} />
      {tree ? <TreeLines tree={tree} metrics={metrics} theme={theme} /> : null}
      <View style={{ flexDirection: "row", alignItems: "center", gap: DOT_GAP }}>
        {archiving ? (
          <View style={{ width: STATUS_SLOT_SIZE, height: metrics.primaryLineHeight, alignItems: "center", justifyContent: "center" }}>
            {/* The smallest native spinner is 20pt; scale it to the status slot. */}
            <ActivityIndicator size="small" color={theme.colors.foregroundMuted} style={{ transform: [{ scale: 0.6 }] }} />
          </View>
        ) : selection ? (
          <View style={{ width: STATUS_SLOT_SIZE, height: metrics.primaryLineHeight, alignItems: "center", justifyContent: "center" }}>
            <SelectionCheckbox state={checked ? "checked" : "unchecked"} touch={touch} theme={theme} />
          </View>
        ) : leadingProject && !(tree?.children && (touch || reveal.revealed)) ? (
          <ProjectSlot
            project={leadingProject}
            indicator={workspace.indicator}
            active={active}
            hovered={!active && reveal.revealed}
            height={metrics.primaryLineHeight}
            theme={theme}
          />
        ) : tree?.children ? (
          <ChildrenToggle
            name={workspace.label}
            indicator={workspace.indicator}
            toggle={tree.children}
            height={metrics.primaryLineHeight}
            reveal={touch ? undefined : reveal}
            theme={theme}
          />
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
              color: hidden ? theme.colors.foregroundMuted : theme.colors.foreground,
              fontSize: metrics.primaryFontSize,
              lineHeight: metrics.primaryLineHeight,
            }}
          >
            {titlePrefix ? (
              <Text style={{ color: theme.colors.foregroundMuted }}>
                {titlePrefix}
                {BUCKET_PREFIX_SEPARATOR}
              </Text>
            ) : null}
            {workspace.label}
          </Text>
        )}
        {/* A parent's descendant count: neutral, like a heading's count, before the running agents and the time. */}
        {!archiving && tree?.children ? (
          <CountChip
            count={tree.children.count}
            // Open (children showing): outlined, as an open heading's count; folded: filled.
            outlined={!tree.children.collapsed}
            theme={theme}
            accessibilityLabel={t("a11y.childWorkspaces", { count: tree.children.count })}
          />
        ) : null}
        {!archiving && runningAgents > 0 ? (
          <CountChip
            count={runningAgents}
            theme={theme}
            color={indicatorColor(theme, "running")}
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
              color: sidebarColors(theme).tertiary,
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
        {mergedLine ? (
          <FieldLine fields={mergedLine} values={values} paddingLeft={STATUS_SLOT_SIZE + DOT_GAP} theme={theme} metrics={metrics} />
        ) : (
          <>
            <FieldLine fields={line2Fields} values={values} paddingLeft={STATUS_SLOT_SIZE + DOT_GAP} theme={theme} metrics={metrics} />
            <FieldLine fields={line3Fields} values={values} paddingLeft={STATUS_SLOT_SIZE + DOT_GAP} theme={theme} metrics={metrics} />
          </>
        )}
      </RowRevealContext.Provider>
    </Pressable>
  );
});
