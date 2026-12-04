import type { PluginWorkspaceSnapshot, WorkspaceIndicator } from "@getpaseo/plugin";
import type { PluginSidebarViewProps } from "@getpaseo/plugin/client";
import { type WorkspaceRef, useHosts, useProjects, useWorkspaces } from "@getpaseo/plugin/client";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "@getpaseo/plugin/client/ui";
import { Platform, Pressable, ScrollView, Text, View } from "react-native";
import { type DisplaySettings, LIST_INSET, type ProjectClickAction, type SortOrder, densityMetrics, displaySettings } from "../shared/display-settings";
import {
  type Filters,
  hasActiveFilters,
  labelKey,
  matchesFilters,
  matchesSearch,
  mergeVisibleOrder,
  normalizeQuery,
  resolveFilters,
} from "../shared/filters";
import {
  type Group,
  groupOfProject,
  parentOf,
  sortByProjectOrder,
  subgroupsOf,
  topGroupOfProject,
  topLevelGroups,
} from "../shared/groups";
import { type CollapseControls, useCollapse, useViewCollapse } from "./collapse";
import { CountColumn } from "./count-chip";
import { useDoublePress } from "./double-press";
import { HEADING_BUTTON, HeadingTrailing } from "./heading-actions";
import { HoverFill, useHoverReveal } from "./hover-reveal";
import { DragBlock, DragHandle, type DragItem, type DropTarget, DropIndicator, dragPressProps, useDragController } from "./drag";
import { useDisplaySettings } from "./display-settings";
import type { Appearance } from "../shared/appearance";
import { useAppearance } from "./appearance";
import {
  AppearanceEditorModal,
  GroupEditorModal,
  GroupHeader,
  HeadingFold,
  HeadingMark,
  headingNameColor,
  hostColorValue,
} from "./group-editor";
import { type MessageKey, useT } from "./i18n";
import { useGroups } from "./groups";
import { HostAppearanceContext, useHostAppearanceResolver } from "./host-field";
import { GroupMenu } from "./group-menu";
import type { ProjectTarget } from "./move-project";
import { ActionMenu, type MenuAnchor, MenuItem } from "./popover-menu";
import { ProjectMenu, type ProjectMenuTarget } from "./project-menu";
import { RowMenuContext, RowMenuStore } from "./row-menu";
import { BulkArchiveModal } from "./bulk-archive";
import { applyStoredOrder, moveKey } from "../shared/pinned-order";
import { usePinnedOrder } from "./pinned-order";
import { useWorkspaceOrder } from "./workspace-order";
import { UrgentDot, mostUrgent, useWorkspaceIndicators } from "./urgent-status";
import { indicatorColor } from "./status-indicator";
import { type FilterOptions, ViewOptionsHeader } from "./view-options";
import { WorkspaceActionsMenu, type WorkspaceMenuRequest } from "./workspace-actions";
import { WorkspaceDescriptorFeed } from "./workspace-descriptors";
import { WorkspaceRow } from "./workspace-row";
import { SearchBox } from "./search-box";
import { type JumpTracker, JumpPills, jumpPillsClearance, useJumpToRow } from "./jump-to-active";
import { useSectionReveal } from "./reveal";
import { useWorkspaceActivity } from "./workspace-activity";
import { useMinuteNow } from "./snapshot-fields";
import { type CappedSection, capSectionItems, cutoffOf } from "../shared/section-cap";
import { stickyStyle, useContextMenu, useSurfaceBehind } from "./web";

const DEFAULT_SETTINGS: DisplaySettings = displaySettings.schema.parse({});

type Snapshot = PluginWorkspaceSnapshot;

/** Where a workspace's row renders: the Pinned section, a project (inside its groups), or a status/label section. */
type WorkspaceSpot =
  | { kind: "pinned" }
  | { kind: "project"; projectKey: string; groupIds: string[] }
  | { kind: "section"; sectionKey: string };

/** Collapsed parents hiding a spot's row; the shape `expand` takes. */
interface CollapsedParents {
  groups?: string[];
  projects?: string[];
  sections?: string[];
  pinned?: boolean;
}

function workspaceLabel(workspace: Snapshot): string {
  return workspace.title ?? workspace.name;
}

/** Newest first; workspaces without the timestamp sort last. */
function byTimeDesc(a: string | null, b: string | null): number {
  const left = a ? Date.parse(a) : Number.NaN;
  const right = b ? Date.parse(b) : Number.NaN;
  if (Number.isNaN(left)) return Number.isNaN(right) ? 0 : 1;
  if (Number.isNaN(right)) return -1;
  return right - left;
}

const SORTERS: Record<SortOrder, (a: Snapshot, b: Snapshot) => number> = {
  name: (a, b) => workspaceLabel(a).localeCompare(workspaceLabel(b)),
  lastActivity: (a, b) => byTimeDesc(a.lastPromptAt, b.lastPromptAt) || SORTERS.name(a, b),
  created: (a, b) => byTimeDesc(a.createdAt, b.createdAt) || SORTERS.name(a, b),
};

/**
 * Status section order and names, as in Paseo's sidebar (`STATUS_BUCKET_ORDER`, `sidebar.statusBucket.*`):
 * "Ready to review" ranks above "Working".
 */
const STATUS_SECTIONS: readonly { readonly indicator: WorkspaceIndicator; readonly title: MessageKey }[] = [
  { indicator: "needs_input", title: "statusSection.needsInput" },
  { indicator: "failed", title: "statusSection.failed" },
  { indicator: "attention", title: "statusSection.readyToReview" },
  { indicator: "running", title: "statusSection.working" },
  { indicator: "done", title: "statusSection.done" },
];

/** Paseo's status section row order: longest-standing status last, then project, then name. */
const byStatusTime = (a: Snapshot, b: Snapshot) =>
  byTimeDesc(a.statusEnteredAt, b.statusEnteredAt) ||
  a.projectDisplayName.localeCompare(b.projectDisplayName) ||
  a.name.localeCompare(b.name) ||
  a.id.localeCompare(b.id);

/** Section key for workspaces with no labels; real label keys are trimmed and never empty. */
const UNLABELLED_SECTION = "unlabelled";
const byStatusSection = (workspace: Snapshot) => workspace.indicator;
/** One section per label (deduplicated by label key), or Unlabelled. */
const byLabelSection = (workspace: Snapshot) => {
  const sections = new Map<string, string>();
  for (const name of workspace.labels) {
    const key = labelKey(name);
    if (key && !sections.has(key)) sections.set(key, name.trim());
  }
  // The view names this section at render time, in the app language.
  if (sections.size === 0) return { key: UNLABELLED_SECTION, title: "" };
  return [...sections].map(([key, title]) => ({ key: `label:${key}`, title }));
};

const groupByProject = (workspace: Snapshot) => ({
  key: workspace.project.key,
  title: workspace.projectDisplayName,
});
const hideBackground = (workspace: Snapshot) => !workspace.background;
const matchNone = () => false;
const byLabel = (workspace: Snapshot) => workspace.labels;
const isPinned = (workspace: Snapshot) => workspace.pinnedAt != null;
const isPinnedForeground = (workspace: Snapshot) => isPinned(workspace) && hideBackground(workspace);
/** Pinned section order, as in Paseo's sidebar: most recently pinned first. */
const byPinnedAt = (a: Snapshot, b: Snapshot) => byTimeDesc(a.pinnedAt, b.pinnedAt) || SORTERS.name(a, b);

/** Gap between a heading's chevron and the next element. */
const HEADING_GAP = 6;
/** Stacking of stuck headings: a group (or Pinned, or a section) heading covers a project heading sliding under it. */
const STICKY_SECTION_Z = 3;
const STICKY_PROJECT_Z = 2;
/** Left padding of every heading, before its chevron: the chevron starts under the search icon. */
const HEADING_INSET = LIST_INSET;

/**
 * A project heading: collapse chevron, Sidebar+ icon, name (tinted by its color), optional host tag, workspace count, then + (new workspace)
 * and ⋮ (menu) buttons: on hover in place of the count on pointer layouts, always on touch (see `HeadingTrailing`).
 * Right-click (web) opens the menu. A double click (pointer layouts) opens the appearance editor; when a click
 * toggles, the second click toggles back first, so the heading keeps the state it had.
 */
function ProjectHeader({
  title,
  appearance,
  hostTag,
  hostColor,
  hostFill,
  collapsed,
  count,
  status,
  tight,
  onToggle,
  openTopMode,
  onOpenTop,
  onNewWorkspace,
  onMenu,
  menuOpen,
  onEdit,
  pressProps,
  touch,
  iconFold,
  theme,
  fontSize,
  lineHeight,
}: {
  title: string;
  /** Sidebar+ icon and color for the project; none keeps the muted default. */
  appearance: Appearance;
  /** Host label shown after the name when projects span several hosts; null hides it. */
  hostTag: string | null;
  /** Host tag text, icon, and faded fill color. */
  hostColor: string;
  /** Draw the faded fill behind the host tag; off for the "none" color. */
  hostFill: boolean;
  /** Directly under a group heading: less space above. */
  tight: boolean;
  collapsed: boolean;
  count: number;
  /** Shown while collapsed: the most urgent workspace status in the project. */
  status: WorkspaceIndicator | null;
  onToggle(): void;
  /** "off" toggles collapse on a click; "single" opens the top workspace; "double" opens it on a double click. */
  openTopMode: ProjectClickAction;
  /** Opens the project's top workspace; null when there is nothing to open, which falls back to "off". */
  onOpenTop: (() => void) | null;
  /** Starts Paseo's new workspace flow for the project; null hides the + button. */
  onNewWorkspace: (() => void) | null;
  /** Opens the project menu, anchored to the ⋮ button or the right-click position. */
  onMenu(anchor: MenuAnchor | null): void;
  /** The project's menu is open: the heading stays highlighted with its buttons showing. */
  menuOpen: boolean;
  /** Opens the project's appearance editor (icon and color); double click. */
  onEdit(): void;
  /** Long-press handling for the heading (drag arming on touch). */
  pressProps?: { onLongPress?(): void; onPressOut?(): void; delayLongPress?: number };
  /** Touch layout: no hover, so the count and buttons always show. */
  touch: boolean;
  /** "Show icons instead of arrows": the project icon takes the chevron's slot (see `HeadingFold`). */
  iconFold: boolean;
  theme: PluginSidebarViewProps["theme"];
  fontSize: number;
  lineHeight: number;
}) {
  const t = useT();
  const reveal = useHoverReveal(menuOpen);
  const contextMenuRef = useContextMenu(onMenu);
  /** Nothing to open (empty project or all rows pinned) falls back to plain toggling, chevron included. */
  const openMode = onOpenTop ? openTopMode : "off";
  const onTogglePress = useDoublePress(onToggle, touch ? null : () => {
    onToggle();
    onEdit();
  });
  // Opening the top workspace cannot be undone; the second click only opens the editor.
  const onOpenTopPress = useDoublePress(() => onOpenTop?.(), touch ? null : onEdit);
  const headerLabel =
    openMode === "single"
      ? t("a11y.openTopWorkspaceIn", { name: title })
      : t(collapsed ? "a11y.expandProject" : "a11y.collapseProject", { name: title });
  const foldLabel = t(collapsed ? "a11y.expandProject" : "a11y.collapseProject", { name: title });
  const chevron = (
    <HeadingFold
      collapsed={collapsed}
      appearance={appearance}
      iconFold={iconFold}
      revealed={reveal.revealed}
      touch={touch}
      theme={theme}
      fontSize={fontSize}
    />
  );
  /** Everything after the chevron: mark, title, host tag, status dot, count, and the row's own buttons. */
  const heading = (
    <>
      <HeadingMark appearance={appearance} iconFold={iconFold} theme={theme} fontSize={fontSize} />
      <Text
        numberOfLines={1}
        style={{
          flex: 1,
          minWidth: 0,
          color: headingNameColor(appearance, theme, theme.colors.foregroundMuted),
          fontSize,
          lineHeight,
          fontWeight: "600",
        }}
      >
        {title}
      </Text>
      {hostTag ? (
        <View
          style={{
            flexShrink: 1,
            maxWidth: "45%",
            flexDirection: "row",
            alignItems: "center",
            gap: 3,
            paddingHorizontal: 5,
            borderRadius: 4,
            overflow: "hidden",
          }}
        >
          {/* Faded fill: the host color at low opacity, behind the content. */}
          {hostFill ? (
            <View
              style={{
                position: "absolute",
                top: 0,
                right: 0,
                bottom: 0,
                left: 0,
                backgroundColor: hostColor,
                opacity: 0.15,
              }}
            />
          ) : null}
          <Icon name="Server" color={hostColor} size={fontSize - 3} />
          <Text numberOfLines={1} style={{ flexShrink: 1, color: hostColor, fontSize: fontSize - 2, lineHeight }}>
            {hostTag}
          </Text>
        </View>
      ) : null}
      {collapsed ? <UrgentDot indicator={status} theme={theme} /> : null}
      <HeadingTrailing
        count={count}
        actions={[
          ...(onNewWorkspace
            ? [{ id: "new", icon: "Plus", label: t("a11y.newWorkspaceIn", { name: title }), onPress: onNewWorkspace }]
            : []),
          { id: "menu", icon: "EllipsisVertical", label: t("a11y.projectActions", { name: title }), onPress: onMenu },
        ]}
        touch={touch}
        reveal={reveal}
        countColumn={false}
        theme={theme}
      />
    </>
  );
  /** Vertical padding lives on the pressables, so in On mode the title and chevron cover the full row height. */
  const padY = { paddingTop: tight ? 4 : 16, paddingBottom: 4 };
  const rowStyle = {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: HEADING_GAP,
    paddingLeft: HEADING_INSET,
    paddingRight: 8,
  };
  if (openMode === "off")
    return (
      <Pressable
        ref={contextMenuRef}
        accessibilityRole="button"
        accessibilityLabel={headerLabel}
        accessibilityState={{ expanded: !collapsed }}
        {...(touch ? null : reveal.handlers("heading"))}
        onPress={onTogglePress}
        {...pressProps}
        style={{ ...rowStyle, ...padY }}
      >
        <HoverFill visible={reveal.revealed} top={padY.paddingTop - padY.paddingBottom} theme={theme} />
        {chevron}
        {heading}
      </Pressable>
    );
  // One click opens the top workspace, so folding needs its own control. The chevron is a sibling of
  // the title rather than a child, or a screen reader reads the row as one element and folds nothing.
  return (
    <View ref={contextMenuRef} collapsable={false} style={{ ...rowStyle, alignItems: "stretch" }}>
      <HoverFill visible={reveal.revealed} top={padY.paddingTop - padY.paddingBottom} theme={theme} />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={foldLabel}
        accessibilityState={{ expanded: !collapsed }}
        {...(touch ? null : reveal.handlers("chevron"))}
        onPress={onToggle}
        onLongPress={pressProps?.onLongPress}
        onPressOut={pressProps?.onPressOut}
        delayLongPress={pressProps?.delayLongPress}
        hitSlop={{ left: 4, right: 4 }}
        style={{ justifyContent: "center", ...padY }}
      >
        {chevron}
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={headerLabel}
        {...(touch ? null : reveal.handlers("heading"))}
        onPress={onOpenTopPress}
        {...pressProps}
        style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: HEADING_GAP, ...padY }}
      >
        {heading}
      </Pressable>
    </View>
  );
}

function NewWorkspaceRow({
  onPress,
  theme,
  metrics,
}: {
  onPress(): void;
  theme: PluginSidebarViewProps["theme"];
  metrics: ReturnType<typeof densityMetrics>;
}) {
  const t = useT();
  const [hovered, setHovered] = useState(false);
  const color = hovered ? theme.colors.foreground : theme.colors.foregroundMuted;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("common.newWorkspace")}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={{
        minHeight: metrics.rowMinHeight,
        paddingVertical: metrics.rowPaddingVertical,
        paddingRight: 12,
        paddingLeft: metrics.rowIndent,
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
      }}
    >
      <Icon name="Plus" color={color} size={metrics.secondaryFontSize} />
      <Text style={{ color, fontSize: metrics.secondaryFontSize, lineHeight: metrics.secondaryLineHeight }}>
        {t("common.newWorkspace")}
      </Text>
    </Pressable>
  );
}

/** A muted row under a capped section that reveals the workspaces the cap hides. */
function ShowMoreRow({
  count,
  onPress,
  theme,
  metrics,
}: {
  count: number;
  onPress(): void;
  theme: PluginSidebarViewProps["theme"];
  metrics: ReturnType<typeof densityMetrics>;
}) {
  const t = useT();
  const [hovered, setHovered] = useState(false);
  const color = hovered ? theme.colors.foreground : theme.colors.foregroundMuted;
  const label = t("common.showMore", { count });
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={{
        minHeight: metrics.rowMinHeight,
        paddingVertical: metrics.rowPaddingVertical,
        paddingRight: 12,
        paddingLeft: metrics.rowIndent,
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
      }}
    >
      <Icon name="ChevronDown" color={color} size={metrics.secondaryFontSize} />
      <Text style={{ color, fontSize: metrics.secondaryFontSize, lineHeight: metrics.secondaryLineHeight }}>
        {label}
      </Text>
    </Pressable>
  );
}

/**
 * The Pinned section heading: collapse chevron, Sidebar+ icon, title (tinted by its color), count, and a
 * ⋮ button (see `HeadingTrailing`): a menu with the Pinned icon and color editor on pointer layouts, the
 * editor itself on touch. Right-click (web) opens it too.
 */
function PinnedHeader({
  appearance,
  collapsed,
  count,
  onToggle,
  onMenu,
  menuOpen,
  touch,
  iconFold,
  theme,
  fontSize,
  lineHeight,
}: {
  appearance: Appearance;
  collapsed: boolean;
  count: number;
  onToggle(): void;
  /** Opens the Pinned menu, anchored to the ⋮ button or the right-click position. */
  onMenu(anchor: MenuAnchor | null): void;
  /** The Pinned menu is open: the heading stays highlighted with its ⋮ showing. */
  menuOpen: boolean;
  /** Touch layout: no hover, so the count and ⋮ always show. */
  touch: boolean;
  /** "Show icons instead of arrows": the Pinned icon takes the chevron's slot (see `HeadingFold`). */
  iconFold: boolean;
  theme: PluginSidebarViewProps["theme"];
  fontSize: number;
  lineHeight: number;
}) {
  const t = useT();
  const reveal = useHoverReveal(menuOpen);
  const contextMenuRef = useContextMenu(onMenu);
  return (
    <Pressable
      ref={contextMenuRef}
      accessibilityRole="button"
      accessibilityLabel={t(collapsed ? "a11y.expandPinned" : "a11y.collapsePinned")}
      accessibilityState={{ expanded: !collapsed }}
      {...(touch ? null : reveal.handlers("heading"))}
      onPress={onToggle}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: HEADING_GAP,
        paddingLeft: HEADING_INSET,
        paddingRight: 8,
        paddingTop: 8,
        paddingBottom: 4,
      }}
    >
      {/* Over the line and 4px around it, not the extra space above. */}
      <HoverFill visible={reveal.revealed} top={4} theme={theme} />
      <HeadingFold
        collapsed={collapsed}
        appearance={appearance}
        iconFold={iconFold}
        revealed={reveal.revealed}
        touch={touch}
        theme={theme}
        fontSize={fontSize}
      />
      <HeadingMark appearance={appearance} iconFold={iconFold} theme={theme} fontSize={fontSize} />
      <Text
        numberOfLines={1}
        style={{
          flex: 1,
          minWidth: 0,
          color: headingNameColor(appearance, theme, theme.colors.foregroundMuted),
          fontSize,
          lineHeight,
          fontWeight: "600",
        }}
      >
        {t("pinned.title")}
      </Text>
      <HeadingTrailing
        count={count}
        actions={[{ id: "menu", icon: "EllipsisVertical", label: t("pinned.edit"), onPress: onMenu }]}
        touch={touch}
        reveal={reveal}
        theme={theme}
      />
    </Pressable>
  );
}

/** A status or label section heading: chevron, status dot or tag icon, title, and count. */
function SectionHeader({
  title,
  indicator,
  collapsed,
  count,
  onToggle,
  touch,
  theme,
  fontSize,
  lineHeight,
}: {
  title: string;
  /** Status sections lead with their status dot; label sections with a tag icon. */
  indicator: WorkspaceIndicator | null;
  collapsed: boolean;
  count: number;
  onToggle(): void;
  /** Touch layout: no hover highlight, and counts line up with the always-shown counts of other headings. */
  touch: boolean;
  theme: PluginSidebarViewProps["theme"];
  fontSize: number;
  lineHeight: number;
}) {
  const t = useT();
  const reveal = useHoverReveal();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t(collapsed ? "a11y.expandSection" : "a11y.collapseSection", { name: title })}
      accessibilityState={{ expanded: !collapsed }}
      {...(touch ? null : reveal.handlers("heading"))}
      onPress={onToggle}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: HEADING_GAP,
        paddingLeft: HEADING_INSET,
        // Counts line up with the other headings' counts: in their ⋮ column on pointer layouts (where the
        // count shows until hover), before it on touch (where the ⋮ always shows).
        paddingRight: touch ? 8 + HEADING_BUTTON + 2 : 8,
        paddingTop: 8,
        paddingBottom: 4,
      }}
    >
      {/* Over the line and 4px around it, not the extra space above. */}
      <HoverFill visible={reveal.revealed} top={4} theme={theme} />
      <Icon name={collapsed ? "ChevronRight" : "ChevronDown"} color={theme.colors.foregroundMuted} size={fontSize} />
      {indicator ? (
        <View style={{ width: fontSize, alignItems: "center" }}>
          <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: indicatorColor(theme, indicator) }} />
        </View>
      ) : (
        <Icon name="Tag" color={theme.colors.foregroundMuted} size={fontSize} />
      )}
      <Text
        numberOfLines={1}
        style={{ flex: 1, minWidth: 0, color: theme.colors.foregroundMuted, fontSize, lineHeight, fontWeight: "600" }}
      >
        {title}
      </Text>
      <CountColumn count={count} theme={theme} />
    </Pressable>
  );
}

/** Paseo's filter empty state: shown when the filters hide every workspace, with a Clear filters button. */
function FilterEmptyState({ onClear, theme }: { onClear(): void; theme: PluginSidebarViewProps["theme"] }) {
  const t = useT();
  const [hovered, setHovered] = useState(false);
  return (
    <View
      style={{
        marginTop: 12,
        marginHorizontal: 8,
        padding: 16,
        borderWidth: 1,
        borderColor: theme.colors.border,
        borderRadius: 8,
      }}
    >
      <View style={{ gap: 4 }}>
        <Text style={{ color: theme.colors.foreground, fontSize: 13, lineHeight: 18 }}>{t("empty.title")}</Text>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, lineHeight: 18 }}>
          {t("empty.hint")}
        </Text>
      </View>
      <View style={{ flexDirection: "row", marginTop: 16 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("empty.clear")}
          onPress={onClear}
          onHoverIn={() => setHovered(true)}
          onHoverOut={() => setHovered(false)}
          style={({ pressed }) => ({
            paddingHorizontal: 10,
            paddingVertical: 5,
            borderRadius: 6,
            backgroundColor: theme.colors.surface2,
            borderWidth: 1,
            borderColor: pressed || hovered ? theme.colors.foregroundMuted : theme.colors.border,
          })}
        >
          <Text style={{ color: theme.colors.foreground, fontSize: 13, lineHeight: 18 }}>{t("empty.clear")}</Text>
        </Pressable>
      </View>
    </View>
  );
}

export function SidebarPlusView({ active, navigation, theme, layout }: PluginSidebarViewProps) {
  const t = useT();
  /**
   * No hover to reveal row and heading actions: native, or a compact (phone-sized) web layout. Their
   * buttons then always show, as before, and right-click menus do not apply.
   */
  const touch = Platform.OS !== "web" || layout.compact;
  const { state, filters: storedFilters, clearFilters } = useDisplaySettings();
  const settings = state.status === "ready" ? state.values : DEFAULT_SETTINGS;
  const { groups: groupsDoc, moveProject, reorderGroup, setProjectOrder: setProjectsOrder } = useGroups();
  const collapse = useCollapse();
  /** Search query, kept in memory only (not saved). */
  const [query, setQuery] = useState("");
  const search = normalizeQuery(query);
  const searching = search !== "";
  // Hiding the field drops its query, or the list stays filtered with no field left to clear it.
  useEffect(() => {
    if (!settings.showSearchField) setQuery("");
  }, [settings.showSearchField]);
  /** undefined: editor closed; null: creating; a group: editing it. */
  const [editing, setEditing] = useState<Group | null | undefined>(undefined);
  /** When creating (`editing` null): the top-level group the new group goes under, or null for a top-level group. */
  const [newGroupParentId, setNewGroupParentId] = useState<string | null>(null);
  const newGroup = (parentId: string | null = null) => {
    setNewGroupParentId(parentId);
    setEditing(null);
  };
  const [archivingMany, setArchivingMany] = useState<ProjectTarget | null>(null);
  const [projectMenu, setProjectMenu] = useState<ProjectMenuTarget | null>(null);
  const [groupMenuId, setGroupMenuId] = useState<string | null>(null);
  const [pinnedMenuOpen, setPinnedMenuOpen] = useState(false);
  /**
   * Where the open menu hangs from (one menu is open at a time). Kept after closing, so a sheet's Back
   * (bulk archive) reopens the project menu where it was.
   */
  const [menuAnchor, setMenuAnchor] = useState<MenuAnchor | null>(null);
  /** The workspace whose ⋮ actions menu is open, the page it opened on, and the row it opened from. */
  const [menuFor, setMenuFor] = useState<WorkspaceMenuRequest | null>(null);
  const rowMenus = useMemo(() => new RowMenuStore(), []);
  const openWorkspaceMenu = useCallback(
    (request: WorkspaceMenuRequest) => {
      setMenuAnchor(request.anchor);
      setMenuFor(request);
      rowMenus.setOwner(request.owner);
    },
    [rowMenus],
  );
  const closeWorkspaceMenu = () => {
    setMenuFor(null);
    rowMenus.setOwner(null);
  };
  /** The heading whose Sidebar+ icon and color are being edited, or null when the editor is closed. */
  const [editingAppearance, setEditingAppearance] = useState<{ kind: "project"; project: ProjectTarget } | { kind: "pinned" } | null>(null);
  const {
    state: appearanceState,
    projectAppearance,
    pinnedAppearance,
    setProjectAppearance,
    setPinnedAppearance,
  } = useAppearance();
  const hosts = useHosts();
  const hostAppearance = useHostAppearanceResolver(theme, settings.hostDisplay);
  const backgroundWhere = settings.showBackground ? undefined : hideBackground;
  const pinnedBackgroundWhere = settings.showBackground ? isPinned : isPinnedForeground;
  /** Before filters: the filter options, "were there workspaces at all", and full orders for drags made while filtered. */
  const unfiltered = useWorkspaces({ where: backgroundWhere, orderBy: SORTERS[settings.sort], groupBy: groupByProject });
  const unfilteredPinned = useWorkspaces({ where: pinnedBackgroundWhere, orderBy: byPinnedAt });
  const labelGroups = useWorkspaces({ where: backgroundWhere, groupBy: byLabel });
  /** Labels in use, deduplicated across hosts by label key. */
  const labelOptions = useMemo(() => {
    const byKey = new Map<string, string>();
    for (const group of labelGroups) {
      const key = labelKey(group.key);
      if (key && !byKey.has(key)) byKey.set(key, group.title ?? group.key);
    }
    return [...byKey].map(([key, name]) => ({ key, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [labelGroups]);
  const { filters, projectOptions } = useMemo(() => {
    const hostIds = new Set(hosts.map((host) => host.serverId));
    const activeHosts = storedFilters.hosts.filter((id) => hostIds.has(id));
    // As in Paseo, the project choices are narrowed by the host filter.
    const projectOptions: FilterOptions["projects"] = unfiltered
      .map((project) => ({ key: String(project.key), title: project.title ?? String(project.key), hostId: project.items[0]?.hostId ?? "" }))
      .filter((project) => activeHosts.length === 0 || activeHosts.includes(project.hostId))
      .sort((a, b) => a.title.localeCompare(b.title));
    const filters: Filters = resolveFilters(storedFilters, {
      hosts: hostIds,
      projects: new Set(projectOptions.map((project) => project.key)),
      labels: new Set(labelOptions.map((label) => label.key)),
    });
    return { filters, projectOptions };
  }, [hosts, storedFilters, unfiltered, labelOptions]);
  const hostLabels = useMemo(() => new Map(hosts.map((host) => [host.serverId, host.label])), [hosts]);
  const filtersActive = hasActiveFilters(filters);
  /** Filters or a search narrow the list. */
  const filtered = filtersActive || searching;
  // While searching or filtered, every section with matches starts expanded; collapsing then is in memory only,
  // and the stored collapse state applies again, untouched, once the search and filters are cleared.
  const viewCollapse = useViewCollapse(collapse, filtered);
  const matches = useMemo(
    () =>
      filtered
        ? (workspace: Snapshot) =>
            (!filtersActive || matchesFilters(workspace, filters)) &&
            matchesSearch(workspace, search, hostLabels.get(workspace.hostId) ?? workspace.hostId)
        : null,
    [filtered, filtersActive, filters, search, hostLabels],
  );
  const where = useMemo(
    () => (matches ? (workspace: Snapshot) => (!backgroundWhere || backgroundWhere(workspace)) && matches(workspace) : backgroundWhere),
    [matches, backgroundWhere],
  );
  const pinnedWhere = useMemo(
    () => (matches ? (workspace: Snapshot) => pinnedBackgroundWhere(workspace) && matches(workspace) : pinnedBackgroundWhere),
    [matches, pinnedBackgroundWhere],
  );
  const grouped = useWorkspaces({ where, orderBy: SORTERS[settings.sort], groupBy: groupByProject });
  const pinnedByTime = useWorkspaces({ where: pinnedWhere, orderBy: byPinnedAt });
  /** Visible workspaces by last activity; the first item is the latest one. */
  const latestOrder = useWorkspaces({ where, orderBy: SORTERS.lastActivity, groupBy: () => "latest" });
  const grouping = settings.grouping;
  const reveal = useSectionReveal(`${grouping}:${filtered}`);
  const now = useMinuteNow();
  const activity = useWorkspaceActivity(settings.showBackground ? undefined : hideBackground);
  /** Section caps are off while searching or filtering, and never apply to status sections. */
  const capLimits = useMemo(
    () => ({
      count: filtered || grouping === "status" ? 0 : settings.sectionRowLimit,
      cutoff: filtered || grouping === "status" ? null : cutoffOf(settings.sectionAgeLimitDays, now),
    }),
    [filtered, grouping, settings.sectionRowLimit, settings.sectionAgeLimitDays, now],
  );
  const activeKey = active.workspace?.key ?? null;
  /** The open workspace always shows, even past a section's cap. */
  const alwaysVisible = useMemo(() => new Set(activeKey ? [activeKey] : []), [activeKey]);
  /** Collapsing a section also drops its "Show more", so it opens capped again. */
  const collapseControls: CollapseControls = useMemo(
    () => ({
      ...viewCollapse,
      toggle: (kind, id) => {
        if (!viewCollapse.isCollapsed(kind, id)) reveal.conceal(id);
        return viewCollapse.toggle(kind, id);
      },
      setCollapsed: (kind, ids, value) => {
        if (value) for (const id of ids) reveal.conceal(id);
        return viewCollapse.setCollapsed(kind, ids, value);
      },
    }),
    [viewCollapse, reveal],
  );
  const { isCollapsed, toggle, pinnedCollapsed, togglePinned } = collapseControls;
  /** Status or label sections; matches nothing in project grouping. */
  const sectionGroups = useWorkspaces({
    where: grouping === "project" ? matchNone : where,
    orderBy: grouping === "status" ? byStatusTime : SORTERS[settings.sort],
    groupBy: grouping === "status" ? byStatusSection : byLabelSection,
  });
  const indicators = useWorkspaceIndicators(settings.showBackground ? undefined : hideBackground);
  const { order: pinnedOrder, setOrder: setPinnedOrder } = usePinnedOrder();
  const pinned = useMemo(
    () => applyStoredOrder(pinnedByTime, pinnedOrder, (reference) => reference.key),
    [pinnedByTime, pinnedOrder],
  );
  const manualSort = settings.manualOrder && grouping === "project";
  const { orders: workspaceOrders, setProjectOrder } = useWorkspaceOrder();
  /**
   * As in Paseo's sidebar, pinned workspaces move to the Pinned section and leave their project.
   * The project stays even when all its workspaces are pinned. With "Manual order", each project's
   * stored drag order applies first. While searching, projects whose matches are all pinned hide.
   * Projects follow the stored project order (shared across devices); unlisted ones go last.
   */
  const projects = useMemo(() => {
    const pinnedKeys = new Set(pinned.map((reference) => reference.key));
    const ordered = sortByProjectOrder(grouped, groupsDoc.projectOrder, (project) => String(project.key));
    if (pinnedKeys.size === 0 && !manualSort) return ordered;
    const all = ordered.map((project) => {
      const stored = manualSort ? workspaceOrders[String(project.key)] : undefined;
      const ordered = stored ? applyStoredOrder(project.items, stored, (reference) => reference.key) : project.items;
      const items = pinnedKeys.size > 0 ? ordered.filter((reference) => !pinnedKeys.has(reference.key)) : ordered;
      return items === project.items ? project : { ...project, items: [...items] };
    });
    return searching ? all.filter((project) => project.items.length > 0) : all;
  }, [grouped, groupsDoc.projectOrder, pinned, manualSort, workspaceOrders, searching]);
  /**
   * The rows each project shows with the cap applied. The view renders these, and drag targets use their
   * keys, so a drop index matches what is on screen rather than the full list with hidden rows mixed in.
   */
  const cappedProjects = useMemo(() => {
    const map = new Map<string, { items: readonly WorkspaceRef[]; keys: string[]; hidden: number }>();
    for (const project of projects) {
      const key = String(project.key);
      const capped = capSectionItems(project.items, (reference) => reference.key, {
        ...capLimits,
        activity,
        alwaysVisible,
        revealed: reveal.has(key),
      });
      map.set(key, { items: capped.visible, keys: capped.visible.map((reference) => reference.key), hidden: capped.hidden });
    }
    return map;
  }, [projects, capLimits, activity, alwaysVisible, reveal]);
  /**
   * As in Paseo, pinned workspaces stay in the Pinned section. Status sections follow Paseo's order;
   * label sections are alphabetical with Unlabelled last. Empty sections are left out.
   */
  const flatSections = useMemo(() => {
    if (grouping === "project") return [];
    const pinnedKeys = new Set(pinned.map((reference) => reference.key));
    const withItems = sectionGroups
      .map((group) => ({ ...group, items: group.items.filter((reference) => !pinnedKeys.has(reference.key)) }))
      .filter((group) => group.items.length > 0);
    if (grouping === "status") {
      return STATUS_SECTIONS.flatMap(({ indicator, title }) => {
        const group = withItems.find((entry) => entry.key === indicator);
        return group ? [{ key: `status:${indicator}`, title: t(title), indicator, items: group.items }] : [];
      });
    }
    return withItems
      .map((group) => ({
        key: group.key,
        title: group.key === UNLABELLED_SECTION ? t("common.unlabelled") : (group.title ?? group.key),
        indicator: null,
        items: group.items,
      }))
      .sort((a, b) =>
        a.key === UNLABELLED_SECTION ? 1 : b.key === UNLABELLED_SECTION ? -1 : a.title.localeCompare(b.title),
      );
  }, [grouping, sectionGroups, pinned, t]);
  /** The rows each flat section shows with the cap applied, keyed by section key. */
  const cappedSections = useMemo(() => {
    const map = new Map<string, CappedSection<WorkspaceRef>>();
    for (const section of flatSections)
      map.set(
        section.key,
        capSectionItems(section.items, (reference) => reference.key, {
          ...capLimits,
          activity,
          alwaysVisible,
          revealed: reveal.has(section.key),
        }),
      );
    return map;
  }, [flatSections, capLimits, activity, alwaysVisible, reveal]);
  /** Full orders, before filters, so a drag made while filtered keeps the hidden items' places. */
  const fullProjectOrder = (projectKey: string): string[] => {
    const project = unfiltered.find((entry) => String(entry.key) === projectKey);
    if (!project) return [];
    const pinnedKeys = new Set(unfilteredPinned.map((reference) => reference.key));
    const stored = workspaceOrders[projectKey];
    const ordered = stored ? applyStoredOrder(project.items, stored, (reference) => reference.key) : project.items;
    return ordered.map((reference) => reference.key).filter((key) => !pinnedKeys.has(key));
  };
  const fullPinnedOrder = () =>
    applyStoredOrder(unfilteredPinned, pinnedOrder, (reference) => reference.key).map((reference) => reference.key);
  /**
   * Top-level groups show in project grouping only; while filtered or searching, groups without a matching
   * project (directly or in a subgroup) are hidden.
   */
  const visibleGroups =
    grouping !== "project"
      ? []
      : filtered
        ? topLevelGroups(groupsDoc).filter((group) =>
            projects.some((project) => topGroupOfProject(groupsDoc, String(project.key))?.id === group.id),
          )
        : topLevelGroups(groupsDoc);
  /** A top-level group's subgroups as shown; while filtered or searching, subgroups without a matching project are hidden. */
  const visibleSubgroups = (groupId: string): Group[] =>
    filtered
      ? subgroupsOf(groupsDoc, groupId).filter((subgroup) =>
          projects.some((project) => groupOfProject(groupsDoc, String(project.key))?.id === subgroup.id),
        )
      : subgroupsOf(groupsDoc, groupId);
  /** Displayed projects of a group, directly in it (not in its subgroups). */
  const membersOf = (groupId: string) =>
    projects.filter((project) => groupOfProject(groupsDoc, String(project.key))?.id === groupId);
  /** Displayed projects of a top-level group, its subgroups included. */
  const allMembersOf = (groupId: string) =>
    projects.filter((project) => topGroupOfProject(groupsDoc, String(project.key))?.id === groupId);
  /** Project keys are host-qualified, so every workspace in a project shares one host. */
  const projectHost = (project: (typeof projects)[number]) => project.items[0]?.hostId ?? "";
  const multiHost = settings.showHosts && new Set(projects.map(projectHost)).size > 1;
  const ungrouped =
    grouping === "project" ? projects.filter((project) => !groupOfProject(groupsDoc, String(project.key))) : [];
  /** With several hosts, ungrouped projects cluster by host in configured order (unknown hosts last); sort is stable. */
  if (multiHost) {
    const order = new Map(hosts.map((host, index) => [host.serverId, index]));
    const rank = (project: (typeof projects)[number]) => order.get(projectHost(project)) ?? Number.MAX_SAFE_INTEGER;
    ungrouped.sort((a, b) => rank(a) - rank(b));
  }
  /** Displayed project keys of a group (null: ungrouped). */
  const containerProjectKeys = (groupId: string | null): string[] =>
    groupId === null
      ? ungrouped.map((project) => String(project.key))
      : projects
          .map((project) => String(project.key))
          .filter((key) => groupOfProject(groupsDoc, key)?.id === groupId);
  /** Full project order, before filters, keeping stored keys of projects not listed now (an offline host). */
  const fullProjectsOrder = (): string[] => {
    const stored = new Set(groupsDoc.projectOrder);
    const fresh = sortByProjectOrder(unfiltered, groupsDoc.projectOrder, (project) => String(project.key))
      .map((project) => String(project.key))
      .filter((key) => !stored.has(key));
    return [...groupsDoc.projectOrder, ...fresh];
  };
  const drag = useDragController({
    groupIds: visibleGroups.map((group) => group.id),
    subgroupIds: (groupId) =>
      isCollapsed("groups", groupId) ? [] : visibleSubgroups(groupId).map((subgroup) => subgroup.id),
    parentOf: (groupId) => {
      const group = groupsDoc.groups.find((entry) => entry.id === groupId);
      return group ? (parentOf(groupsDoc, group)?.id ?? null) : null;
    },
    pinnedKeys: pinned.map((reference) => reference.key),
    projectKeys: containerProjectKeys,
    workspaceKeys: (projectKey) => cappedProjects.get(projectKey)?.keys ?? [],
    onDrop: (item: DragItem, target: DropTarget) => {
      if (item.kind === "workspace" && target.kind === "position") {
        // Saves the displayed order (pinned rows excluded), which also drops archived workspaces.
        const keys = cappedProjects.get(item.projectKey)?.keys ?? [];
        void setProjectOrder(
          item.projectKey,
          mergeVisibleOrder(fullProjectOrder(item.projectKey), moveKey(keys, item.key, target.index)),
        );
      }
      if (item.kind === "pinned" && target.kind === "position") {
        const keys = pinned.map((reference) => reference.key);
        void setPinnedOrder(mergeVisibleOrder(fullPinnedOrder(), moveKey(keys, item.key, target.index)));
      }
      if (item.kind === "group" && target.kind === "position") {
        // The index is among visible groups; place the group among all groups, hidden ones keeping their places.
        const visibleIds = visibleGroups.map((group) => group.id);
        const merged = mergeVisibleOrder(
          groupsDoc.groups.map((group) => group.id),
          moveKey(visibleIds, item.id, target.index),
        );
        void reorderGroup(item.id, merged.indexOf(item.id));
      }
      if (item.kind === "subgroup" && target.kind === "position") {
        // The index is among the parent's visible subgroups; hidden groups keep their places.
        const visibleIds = visibleSubgroups(item.parentId).map((group) => group.id);
        const merged = mergeVisibleOrder(
          groupsDoc.groups.map((group) => group.id),
          moveKey(visibleIds, item.id, target.index),
        );
        void reorderGroup(item.id, merged.indexOf(item.id));
      }
      if (item.kind === "project" && target.kind === "position") {
        // The index is among the displayed siblings; their slots in the full order take the new order.
        const keys = containerProjectKeys(item.groupId);
        void setProjectsOrder(mergeVisibleOrder(fullProjectsOrder(), moveKey(keys, item.key, target.index)));
      }
      if (item.kind === "project" && target.kind === "group") void moveProject(item.key, target.groupId);
    },
  });
  const pressProps = dragPressProps(drag);
  /**
   * Where a workspace's row renders (the first label section in label grouping); null when it is not listed.
   * Used for the open workspace and for the latest one.
   */
  const spotOf = useMemo(
    () =>
      (key: string | null): WorkspaceSpot | null => {
        if (!key) return null;
        if (pinned.some((reference) => reference.key === key)) return { kind: "pinned" };
        if (grouping === "project") {
          const project = projects.find((entry) => entry.items.some((reference) => reference.key === key));
          if (!project) return null;
          const projectKey = String(project.key);
          // The project's group and, for a subgroup, its parent group.
          const group = groupOfProject(groupsDoc, projectKey);
          const parent = group ? parentOf(groupsDoc, group) : null;
          return { kind: "project", projectKey, groupIds: [group, parent].flatMap((entry) => (entry ? [entry.id] : [])) };
        }
        const section = flatSections.find((entry) => entry.items.some((reference) => reference.key === key));
        return section ? { kind: "section", sectionKey: section.key } : null;
      },
    [pinned, grouping, projects, groupsDoc, flatSections],
  );
  const activeSpot = spotOf(activeKey);
  /** Every section the list shows now, for the header's collapse-all button. */
  const shownTargets = useMemo(() => {
    const pinnedShowing = pinned.length > 0;
    // Sections own their rows in label and status grouping, so a bulk action there leaves the
    // projects' own fold state alone: switching back to project grouping must look unchanged.
    if (grouping !== "project")
      return {
        groups: [],
        projects: [],
        sections: flatSections.map((section) => section.key),
        pinned: pinnedShowing,
      };
    return {
      // Subgroups too: expanding a group must not leave a folded subgroup inside it. Only shown ones, so a
      // search does not fold subgroups it hides.
      groups: visibleGroups.flatMap((group) => [group.id, ...visibleSubgroups(group.id).map((subgroup) => subgroup.id)]),
      projects: projects.map((project) => String(project.key)),
      sections: [],
      pinned: pinnedShowing,
    };
  }, [grouping, visibleGroups, groupsDoc, projects, filtered, flatSections, pinned]);
  /**
   * What the list draws at its top level: groups and ungrouped projects, or status and label sections.
   * Folded groups hide their projects, so those do not decide whether everything on screen is folded.
   */
  const topLevel = useMemo(
    () =>
      grouping === "project"
        ? [
            ...visibleGroups.map((group) => ({ kind: "groups" as const, id: group.id })),
            ...ungrouped.map((project) => ({ kind: "projects" as const, id: String(project.key) })),
          ]
        : flatSections.map((section) => ({ kind: "sections" as const, id: section.key })),
    [grouping, visibleGroups, ungrouped, flatSections],
  );
  const pinnedShowing = pinned.length > 0;
  /** True when every section on screen is folded: the header button then expands instead. */
  const allCollapsed =
    (topLevel.length > 0 || pinnedShowing) &&
    topLevel.every((entry) => isCollapsed(entry.kind, entry.id)) &&
    (!pinnedShowing || pinnedCollapsed);
  /** The most recently prompted workspace on display. */
  const latestRef = latestOrder[0]?.items[0] ?? null;
  const latestKey = latestRef?.key ?? null;
  const latestSpot = spotOf(latestKey);
  /** Collapsed parents hiding a spot's row. */
  const collapsedParents = (spot: WorkspaceSpot | null): CollapsedParents | null => {
    if (!spot) return null;
    if (spot.kind === "pinned") return pinnedCollapsed ? { pinned: true } : null;
    if (spot.kind === "section")
      return isCollapsed("sections", spot.sectionKey) ? { sections: [spot.sectionKey] } : null;
    const groups = spot.groupIds.filter((id) => isCollapsed("groups", id));
    const projectIds = isCollapsed("projects", spot.projectKey) ? [spot.projectKey] : [];
    return groups.length > 0 || projectIds.length > 0 ? { groups, projects: projectIds } : null;
  };
  const activeCollapsed = collapsedParents(activeSpot);
  const latestCollapsed = collapsedParents(latestSpot);
  /** The project or section key whose cap hides the latest row behind "Show more"; null when it is not capped out. */
  const latestCappedBy = ((): string | null => {
    if (!latestKey || !latestSpot) return null;
    if (latestSpot.kind === "project")
      return cappedProjects.get(latestSpot.projectKey)?.keys.includes(latestKey) === false ? latestSpot.projectKey : null;
    if (latestSpot.kind === "section") {
      const capped = cappedSections.get(latestSpot.sectionKey);
      return capped && !capped.visible.some((reference) => reference.key === latestKey) ? latestSpot.sectionKey : null;
    }
    return null;
  })();
  const viewportRef = useRef<View>(null);
  const jump = useJumpToRow(drag.scrollRef, viewportRef, activeKey);
  const latestJump = useJumpToRow(drag.scrollRef, viewportRef, latestKey);
  /** Stuck headings take the sidebar's own background so rows scroll out of sight under them. */
  const surface = useSurfaceBehind(viewportRef, theme);
  /** Project headings inside a group stick just below the stuck group heading. */
  const [groupHeadingHeight, setGroupHeadingHeight] = useState(0);
  /** Scroll view and content widths; the difference is the scrollbar gutter (web, when scrollbars take space). */
  const [listWidths, setListWidths] = useState({ view: 0, content: 0 });
  const scrollbarGutter = listWidths.content > 0 ? Math.max(0, listWidths.view - listWidths.content) : 0;
  const showActiveJump =
    activeSpot !== null && drag.dragging === null && (activeCollapsed !== null || jump.offscreen !== null);
  const showLatestJump =
    latestKey !== null &&
    latestKey !== activeKey &&
    latestSpot !== null &&
    drag.dragging === null &&
    (latestCollapsed !== null || latestCappedBy !== null || latestJump.offscreen !== null);
  /** Expands collapsed parents and reveals a capped section first, then scrolls once the row renders. */
  const jumpTo = (tracker: JumpTracker, collapsed: CollapsedParents | null, cappedBy: string | null = null) => {
    if (collapsed || cappedBy) {
      tracker.jump(true);
      if (cappedBy) reveal.revealSection(cappedBy);
      if (collapsed) void viewCollapse.expand(collapsed);
    } else tracker.jump(false);
  };
  /** Wraps a tracked workspace row so its position can be measured for a jump. */
  const trackRow = (node: ReactNode, key: string, tracked: { active: boolean; latest: boolean }) => {
    if (!tracked.active && !tracked.latest) return node;
    let content: ReactNode = node;
    if (tracked.latest)
      content = (
        <View ref={latestJump.rowRef} collapsable={false} onLayout={latestJump.remeasure}>
          {content}
        </View>
      );
    if (tracked.active)
      content = (
        <View ref={jump.rowRef} collapsable={false} onLayout={jump.remeasure}>
          {content}
        </View>
      );
    return <View key={key}>{content}</View>;
  };
  const allProjects = useProjects();
  /** Workspace groups are keyed by the project ref key. */
  const projectRefs = useMemo(() => new Map(allProjects.map((reference) => [reference.key, reference])), [allProjects]);
  const metrics = useMemo(() => densityMetrics(settings), [settings]);
  const hostLabel = (hostId: string) => hostLabels.get(hostId) ?? hostId;
  const renderProject = (
    project: (typeof projects)[number],
    index: number,
    groupId: string | null,
    showHost = false,
  ) => {
    const key = String(project.key);
    const title = project.title ?? key;
    const collapsed = isCollapsed("projects", key);
    const capped = cappedProjects.get(key) ?? { items: project.items, keys: [], hidden: 0 };
    /** Top is the row nearest the project name: the first one the section shows, or the raw first when the age cap hides them all. */
    const topRef = capped.items[0] ?? project.items[0] ?? null;
    const onOpenTop = topRef
      ? () => {
          navigation.openWorkspace(topRef);
          // Always unfold: opening a row inside a folded project would hide what just opened.
          if (collapsed) void viewCollapse.expand({ projects: [key] });
        }
      : null;
    const item: DragItem = { kind: "project", key, groupId };
    const projectRef = projectRefs.get(key) ?? null;
    const rowDrag = manualSort;
    const header = (
      <ProjectHeader
        title={title}
        appearance={projectAppearance(key)}
        hostTag={showHost ? hostLabel(projectHost(project)) : null}
        hostColor={hostColorValue(settings.hostColors[projectHost(project)] ?? "accent", theme)}
        hostFill={(settings.hostColors[projectHost(project)] ?? "accent") !== "none"}
        collapsed={collapsed}
        count={project.items.length}
        status={collapsed ? mostUrgent(project.items, indicators) : null}
        tight={groupId !== null && index === 0}
        onToggle={() => void toggle("projects", key)}
        openTopMode={settings.openTopWorkspaceOn}
        onOpenTop={onOpenTop}
        onNewWorkspace={projectRef ? () => navigation.openProject(projectRef) : null}
        onMenu={(anchor) => {
          setMenuAnchor(anchor);
          setProjectMenu({ key, title, ref: projectRef });
        }}
        menuOpen={projectMenu?.key === key}
        onEdit={() => setEditingAppearance({ kind: "project", project: { key, title } })}
        pressProps={pressProps}
        touch={touch}
        iconFold={settings.iconInsteadOfChevron}
        theme={theme}
        fontSize={metrics.primaryFontSize}
        lineHeight={metrics.primaryLineHeight}
      />
    );
    const body = collapsed ? null : project.items.length === 0 ? (
      projectRef ? (
        <NewWorkspaceRow onPress={() => navigation.openProject(projectRef)} theme={theme} metrics={metrics} />
      ) : null
    ) : (
      <>
        {capped.items.map((reference) => {
          const row = (
            <WorkspaceRow
              key={reference.key}
              reference={reference}
              active={active.workspace?.key === reference.key}
              navigation={navigation}
              theme={theme}
              settings={settings}
              pressProps={rowDrag ? pressProps : undefined}
              touch={touch}
              onMenu={openWorkspaceMenu}
            />
          );
          const tracked = {
            active: activeSpot?.kind === "project" && activeSpot.projectKey === key && reference.key === activeKey,
            latest: latestSpot?.kind === "project" && latestSpot.projectKey === key && reference.key === latestKey,
          };
          if (!rowDrag) return trackRow(row, reference.key, tracked);
          const rowItem: DragItem = { kind: "workspace", key: reference.key, projectKey: key, groupId };
          return (
            <DragBlock
              key={reference.key}
              drag={drag}
              lifted={drag.isDragging(rowItem)}
              onLayout={drag.onWorkspaceLayout(reference.key)}
              theme={theme}
            >
              <DragHandle drag={drag} item={rowItem}>
                {trackRow(row, reference.key, tracked)}
              </DragHandle>
            </DragBlock>
          );
        })}
        {capped.hidden > 0 ? (
          <ShowMoreRow count={capped.hidden} onPress={() => reveal.revealSection(key)} theme={theme} metrics={metrics} />
        ) : null}
      </>
    );
    // Stuck headings sit at a different screen position than their measured layout slot, so drop
    // targets under them would be off. A drag turns sticking off for the whole list.
    const sticky = drag.dragging ? undefined : stickyStyle(groupId ? groupHeadingHeight : 0, surface, STICKY_PROJECT_Z);
    return (
      <DragBlock
        key={project.key}
        drag={drag}
        lifted={drag.isDragging(item)}
        raised={drag.containsDraggedWorkspace(key)}
        onLayout={drag.onProjectLayout(key)}
        theme={theme}
      >
        <DragHandle drag={drag} item={item} style={drag.isDragging(item) ? undefined : sticky}>
          {header}
        </DragHandle>
        {body}
      </DragBlock>
    );
  };
  /** Dashed placeholder for a group or subgroup with nothing to show. */
  const emptyGroup = (
    <View
      style={{
        minHeight: metrics.rowMinHeight,
        marginLeft: metrics.rowIndent,
        marginRight: 12,
        marginVertical: 4,
        borderRadius: 6,
        borderWidth: 1,
        borderStyle: "dashed",
        borderColor: theme.colors.border,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Text
        numberOfLines={1}
        style={{
          color: theme.colors.foregroundMuted,
          fontSize: metrics.secondaryFontSize,
          lineHeight: metrics.secondaryLineHeight,
        }}
      >
        {t("empty.group")}
      </Text>
    </View>
  );
  /**
   * Nested content shift. At large indentation a child's chevron lines up with its group's icon (after the
   * group's chevron and gap); smaller indentation options shrink the step in proportion.
   */
  const nestIndent = Math.round((metrics.primaryFontSize + HEADING_GAP) * metrics.indentScale);
  /** A subgroup inside its group body: heading (draggable among its siblings, not sticky yet), then its projects. */
  const renderSubgroup = (subgroup: Group, parentId: string, index: number) => {
    const members = membersOf(subgroup.id);
    const collapsed = isCollapsed("groups", subgroup.id);
    const item: DragItem = { kind: "subgroup", id: subgroup.id, parentId };
    return (
      <DragBlock
        key={`subgroup:${subgroup.id}`}
        drag={drag}
        lifted={drag.isDragging(item)}
        raised={drag.containsDragged(subgroup.id)}
        onLayout={drag.onSubgroupLayout(subgroup.id)}
        theme={theme}
      >
        <DragHandle drag={drag} item={item}>
          <GroupHeader
            group={subgroup}
            collapsed={collapsed}
            count={members.length}
            status={collapsed ? mostUrgent(members.flatMap((project) => project.items), indicators) : null}
            tight={index === 0}
            onToggle={() => void toggle("groups", subgroup.id)}
            onMenu={(anchor) => {
              setMenuAnchor(anchor);
              setGroupMenuId(subgroup.id);
            }}
            menuOpen={groupMenuId === subgroup.id}
            onEdit={() => setEditing(subgroup)}
            pressProps={pressProps}
            touch={touch}
            iconFold={settings.iconInsteadOfChevron}
            theme={theme}
            fontSize={metrics.primaryFontSize}
            lineHeight={metrics.primaryLineHeight}
          />
        </DragHandle>
        {collapsed ? null : members.length > 0 ? (
          <View onLayout={drag.onSubgroupBodyLayout(subgroup.id)} style={{ paddingLeft: nestIndent }}>
            {members.map((project, memberIndex) => renderProject(project, memberIndex, subgroup.id, multiHost))}
          </View>
        ) : (
          emptyGroup
        )}
      </DragBlock>
    );
  };
  const sections: ReactNode[] = visibleGroups.map((group) => {
    const members = membersOf(group.id);
    const subgroups = visibleSubgroups(group.id);
    /** Counts and the status dot roll up through subgroups. */
    const allMembers = allMembersOf(group.id);
    const collapsed = isCollapsed("groups", group.id);
    const item: DragItem = { kind: "group", id: group.id };
    return (
      <DragBlock
        key={`group:${group.id}`}
        drag={drag}
        lifted={drag.isDragging(item)}
        raised={drag.containsDragged(group.id)}
        onLayout={drag.onGroupLayout(group.id)}
        theme={theme}
      >
        <DragHandle
          drag={drag}
          item={item}
          style={drag.dragging ? undefined : stickyStyle(0, surface, STICKY_SECTION_Z)}
          onLayout={(event) => setGroupHeadingHeight(event.nativeEvent.layout.height)}
        >
          <GroupHeader
            group={group}
            collapsed={collapsed}
            count={allMembers.length}
            status={collapsed ? mostUrgent(allMembers.flatMap((project) => project.items), indicators) : null}
            onToggle={() => void toggle("groups", group.id)}
            onMenu={(anchor) => {
              setMenuAnchor(anchor);
              setGroupMenuId(group.id);
            }}
            menuOpen={groupMenuId === group.id}
            onEdit={() => setEditing(group)}
            pressProps={pressProps}
            touch={touch}
            iconFold={settings.iconInsteadOfChevron}
            theme={theme}
            fontSize={metrics.primaryFontSize}
            lineHeight={metrics.primaryLineHeight}
          />
        </DragHandle>
        {collapsed ? null : members.length > 0 || subgroups.length > 0 ? (
          // Shift nested subgroups and projects so their chevron lines up with the group icon.
          <View onLayout={drag.onGroupBodyLayout(group.id)} style={{ paddingLeft: nestIndent }}>
            {subgroups.map((subgroup, index) => renderSubgroup(subgroup, group.id, index))}
            {members.map((project, index) => renderProject(project, subgroups.length + index, group.id, multiHost))}
          </View>
        ) : (
          emptyGroup
        )}
      </DragBlock>
    );
  });
  const menuGroup = groupsDoc.groups.find((group) => group.id === groupMenuId) ?? null;
  const menuGroupParent = menuGroup ? parentOf(groupsDoc, menuGroup) : null;
  const menuGroupProjects = menuGroup
    ? (menuGroupParent ? membersOf(menuGroup.id) : allMembersOf(menuGroup.id)).map((project) => String(project.key))
    : [];
  return (
    <WorkspaceDescriptorFeed hosts={hosts}>
      <View style={{ flex: 1 }}>
        <ViewOptionsHeader
          theme={theme}
          settings={settings}
          filters={filters}
          filterOptions={{ projects: projectOptions, labels: labelOptions }}
          onNewGroup={() => newGroup()}
          search={settings.showSearchField ? <SearchBox value={query} onChange={setQuery} theme={theme} /> : null}
          rightInset={scrollbarGutter}
          collapseByDefault={collapse.collapsedByDefault}
          onCollapseByDefaultChange={(value) => {
            reveal.resetAll();
            void collapse.setDefaultCollapsed(value);
          }}
          allCollapsed={allCollapsed}
          onSetAllCollapsed={(value) => {
            reveal.resetAll();
            void collapseControls.setAllCollapsed(shownTargets, value);
          }}
        />
        <HostAppearanceContext.Provider value={hostAppearance}>
        <RowMenuContext.Provider value={rowMenus}>
          <View ref={viewportRef} collapsable={false} style={{ flex: 1 }}>
            <ScrollView
              ref={drag.scrollRef}
              style={{ flex: 1 }}
              // Always there, pills shown or not, so the list does not jump when they appear. Padding sits
              // after the last row, so rows keep their content offsets (drag geometry and jump measurement).
              contentContainerStyle={{ paddingBottom: jumpPillsClearance(metrics.secondaryLineHeight) }}
              scrollEnabled={!drag.locked}
              scrollEventThrottle={16}
              onScroll={(event) => {
                drag.onScroll(event);
                const offset = event.nativeEvent.contentOffset.y;
                jump.onScroll(offset);
                latestJump.onScroll(offset);
              }}
              onLayout={(event) => {
                drag.onViewportLayout(event);
                jump.remeasure();
                latestJump.remeasure();
                const view = event.nativeEvent.layout.width;
                setListWidths((current) => (current.view === view ? current : { ...current, view }));
              }}
              onContentSizeChange={(width, height) => {
                drag.onContentSizeChange(width, height);
                jump.remeasure();
                latestJump.remeasure();
              }}
            >
              {/* Measures the content width, which excludes the scrollbar gutter. */}
              <View
                onLayout={(event) => {
                  const content = event.nativeEvent.layout.width;
                  setListWidths((current) => (current.content === content ? current : { ...current, content }));
                }}
              />
              {filtered && unfiltered.length > 0 && grouped.length === 0 ? (
                <FilterEmptyState
                  onClear={() => {
                    setQuery("");
                    if (filtersActive) void clearFilters();
                  }}
                  theme={theme}
                />
              ) : null}
              {pinned.length > 0 ? (
                <View
                  onLayout={drag.onPinnedSectionLayout}
                  style={drag.dragging?.kind === "pinned" ? { paddingBottom: 4, zIndex: 10 } : { paddingBottom: 4 }}
                >
                  <View style={drag.dragging ? undefined : stickyStyle(0, surface, STICKY_SECTION_Z)}>
                    <PinnedHeader
                      appearance={pinnedAppearance}
                      collapsed={pinnedCollapsed}
                      count={pinned.length}
                      onToggle={() => void togglePinned()}
                      onMenu={(anchor) => {
                        // Touch: the editor is the menu's only action, so the ⋮ opens it directly.
                        if (touch) return setEditingAppearance({ kind: "pinned" });
                        setMenuAnchor(anchor);
                        setPinnedMenuOpen(true);
                      }}
                      menuOpen={pinnedMenuOpen}
                      touch={touch}
                      iconFold={settings.iconInsteadOfChevron}
                      theme={theme}
                      fontSize={metrics.primaryFontSize}
                      lineHeight={metrics.primaryLineHeight}
                    />
                  </View>
                  {pinnedCollapsed ? null : (
                    <>
                      <View onLayout={drag.onPinnedListLayout}>
                        {pinned.map((reference) => {
                          const item: DragItem = { kind: "pinned", key: reference.key };
                          return (
                            <DragBlock
                              key={reference.key}
                              drag={drag}
                              lifted={drag.isDragging(item)}
                              onLayout={drag.onPinnedLayout(reference.key)}
                              theme={theme}
                            >
                              <DragHandle drag={drag} item={item}>
                                {trackRow(
                                  <WorkspaceRow
                                    reference={reference}
                                    active={active.workspace?.key === reference.key}
                                    navigation={navigation}
                                    theme={theme}
                                    settings={settings}
                                    pinned
                                    // Lines up with the chevrons of projects nested under a group.
                                    indent={HEADING_INSET + nestIndent}
                                    pressProps={pressProps}
                                    touch={touch}
                                    onMenu={openWorkspaceMenu}
                                  />,
                                  reference.key,
                                  {
                                    active: activeSpot?.kind === "pinned" && reference.key === activeKey,
                                    latest: latestSpot?.kind === "pinned" && reference.key === latestKey,
                                  },
                                )}
                              </DragHandle>
                            </DragBlock>
                          );
                        })}
                      </View>
                    </>
                  )}
                </View>
              ) : null}
              {sections}
              {flatSections.map((section) => {
                const collapsed = isCollapsed("sections", section.key);
                const capped = cappedSections.get(section.key) ?? { visible: section.items, hidden: 0 };
                return (
                  <View key={section.key}>
                    <View style={drag.dragging ? undefined : stickyStyle(0, surface, STICKY_SECTION_Z)}>
                      <SectionHeader
                        title={section.title}
                        indicator={section.indicator}
                        collapsed={collapsed}
                        count={section.items.length}
                        onToggle={() => void toggle("sections", section.key)}
                        touch={touch}
                        theme={theme}
                        fontSize={metrics.primaryFontSize}
                        lineHeight={metrics.primaryLineHeight}
                      />
                    </View>
                    {collapsed ? null : (
                      <>
                        {capped.visible.map((reference) =>
                          trackRow(
                            <WorkspaceRow
                              key={reference.key}
                              reference={reference}
                              active={active.workspace?.key === reference.key}
                              navigation={navigation}
                              theme={theme}
                              settings={settings}
                              touch={touch}
                              onMenu={openWorkspaceMenu}
                            />,
                            reference.key,
                            {
                              active:
                                activeSpot?.kind === "section" &&
                                activeSpot.sectionKey === section.key &&
                                reference.key === activeKey,
                              latest:
                                latestSpot?.kind === "section" &&
                                latestSpot.sectionKey === section.key &&
                                reference.key === latestKey,
                            },
                          ),
                        )}
                        {capped.hidden > 0 ? (
                          <ShowMoreRow
                            count={capped.hidden}
                            onPress={() => reveal.revealSection(section.key)}
                            theme={theme}
                            metrics={metrics}
                          />
                        ) : null}
                      </>
                    )}
                  </View>
                );
              })}
              <View onLayout={drag.onUngroupedLayout} style={drag.containsDragged(null) ? { zIndex: 10 } : undefined}>
                {ungrouped.map((project, index) => renderProject(project, index, null, multiHost))}
                {drag.dragging?.kind === "project" && drag.dragging.groupId !== null && ungrouped.length === 0 ? (
                  // Drop zone for ungrouping when no project is ungrouped yet.
                  <View
                    style={{
                      minHeight: metrics.rowMinHeight,
                      marginLeft: metrics.rowIndent,
                      marginRight: 12,
                      marginTop: 16,
                      marginBottom: 4,
                      borderRadius: 6,
                      borderWidth: 1,
                      borderStyle: "dashed",
                      borderColor: theme.colors.border,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Text style={{ color: theme.colors.foregroundMuted, fontSize: metrics.secondaryFontSize, lineHeight: metrics.secondaryLineHeight }}>
                      {t("common.ungrouped")}
                    </Text>
                  </View>
                ) : null}
              </View>
              <DropIndicator drag={drag} theme={theme} />
            </ScrollView>
            {showActiveJump || showLatestJump ? (
              <JumpPills
                actions={[
                  ...(showActiveJump
                    ? [
                        {
                          id: "active",
                          label: t("jump.label"),
                          accessibilityLabel: t("jump.a11y"),
                          direction: activeCollapsed ? null : jump.offscreen,
                          onPress: () => jumpTo(jump, activeCollapsed),
                        },
                      ]
                    : []),
                  ...(showLatestJump
                    ? [
                        {
                          id: "latest",
                          label: t("jump.latestLabel"),
                          accessibilityLabel: t("jump.latestA11y"),
                          direction: latestCollapsed || latestCappedBy ? null : latestJump.offscreen,
                          onPress: () => jumpTo(latestJump, latestCollapsed, latestCappedBy),
                        },
                      ]
                    : []),
                ]}
                theme={theme}
                fontSize={metrics.secondaryFontSize}
                lineHeight={metrics.secondaryLineHeight}
              />
            ) : null}
          </View>
        </RowMenuContext.Provider>
        </HostAppearanceContext.Provider>
        <GroupEditorModal
          open={editing !== undefined}
          group={editing ?? null}
          parentId={newGroupParentId}
          onClose={() => setEditing(undefined)}
          theme={theme}
        />
        <GroupMenu
          group={menuGroup}
          parent={menuGroupParent}
          subgroupCount={menuGroup && !menuGroupParent ? subgroupsOf(groupsDoc, menuGroup.id).length : 0}
          projectKeys={menuGroupProjects}
          collapse={collapseControls}
          anchor={menuAnchor}
          touch={touch}
          onEdit={(group) => {
            setGroupMenuId(null);
            setEditing(group);
          }}
          onNewSubgroup={(group) => {
            setGroupMenuId(null);
            newGroup(group.id);
          }}
          onClose={() => setGroupMenuId(null)}
          theme={theme}
        />
        <ProjectMenu
          project={projectMenu}
          anchor={menuAnchor}
          touch={touch}
          onNewWorkspace={(reference) => navigation.openProject(reference)}
          onEdit={(target) => {
            setProjectMenu(null);
            setEditingAppearance({ kind: "project", project: target });
          }}
          onNewGroup={() => {
            setProjectMenu(null);
            newGroup();
          }}
          onArchiveMany={(target) => {
            setProjectMenu(null);
            setArchivingMany(target);
          }}
          onClose={() => setProjectMenu(null)}
          theme={theme}
        />
        <ActionMenu
          open={pinnedMenuOpen}
          touch={touch}
          anchor={menuAnchor}
          title={t("pinned.title")}
          onClose={() => setPinnedMenuOpen(false)}
          theme={theme}
        >
          <MenuItem
            label={t("pinned.editEllipsis")}
            icon="Pencil"
            onPress={() => {
              setPinnedMenuOpen(false);
              setEditingAppearance({ kind: "pinned" });
            }}
            theme={theme}
          />
        </ActionMenu>
        <BulkArchiveModal
          project={archivingMany}
          activeKey={activeKey}
          includeBackground={settings.showBackground}
          onBack={(target) => {
            setArchivingMany(null);
            setProjectMenu({ ...target, ref: projectRefs.get(target.key) ?? null });
          }}
          onClose={() => setArchivingMany(null)}
          theme={theme}
        />
        <AppearanceEditorModal
          open={editingAppearance !== null}
          title={
            editingAppearance?.kind === "project"
              ? t("projectMenu.editTitle", { name: editingAppearance.project.title })
              : t("pinned.edit")
          }
          value={
            editingAppearance?.kind === "project" ? projectAppearance(editingAppearance.project.key) : pinnedAppearance
          }
          ready={appearanceState.status === "ready"}
          saveError={appearanceState.saveError}
          note={editingAppearance?.kind === "project" ? t("editor.projectNote") : undefined}
          onSave={(next) =>
            editingAppearance?.kind === "project"
              ? setProjectAppearance(editingAppearance.project.key, next)
              : setPinnedAppearance(next)
          }
          onClose={() => setEditingAppearance(null)}
          theme={theme}
        />
        <WorkspaceActionsMenu
          reference={menuFor?.reference ?? null}
          initialPage={menuFor?.page}
          anchor={menuFor?.anchor ?? null}
          touch={touch}
          onRenameInline={
            // Pointer layouts edit the row title in place, as a double click does; a row titled by its
            // branch (or touch) renames on a page of the menu.
            menuFor && !touch && settings.title !== "branch"
              ? () => {
                  const owner = menuFor.owner;
                  // After the popover has gone and handed focus back, or the editor would lose it at once.
                  setTimeout(() => rowMenus.requestRename(owner), 0);
                }
              : null
          }
          onClose={closeWorkspaceMenu}
          theme={theme}
        />
      </View>
    </WorkspaceDescriptorFeed>
  );
}
