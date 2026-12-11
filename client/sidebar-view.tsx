import type { WorkspaceIndicator } from "@getpaseo/plugin";
import type { PluginSidebarViewProps, WorkspaceRef } from "@getpaseo/plugin/client";
import { useHosts, usePaseo, useProjects } from "@getpaseo/plugin/client";
import { Fragment, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Icon, useToast } from "@getpaseo/plugin/client/ui";
import { Platform, Pressable, ScrollView, Text, View } from "react-native";
import {
  type DisplaySettings,
  LIST_INSET,
  type ProjectClickAction,
  densityMetrics,
  displaySettings,
  effectiveSettings,
  isWideSidebar,
} from "../shared/display-settings";
import { mergeVisibleOrder, normalizeQuery } from "../shared/filters";
import { type Group, isProjectGroup, ownsWorkspace, parentOf, projectGroupToken, subgroupsOf } from "../shared/groups";
import {
  type ContainerId,
  type GroupNode,
  PINNED_CONTAINER,
  type ProjectEntry,
  type ProjectNode,
  type RowContainer,
  type RowNode,
  type VirtualGroupNode,
  autoContainerId,
  groupContainerId,
  groupKeysOf,
  includeChoicesOf,
  projectKeysOf,
  projectContainerId,
  rowIdOf,
  sectionContainerId,
  virtualGroupContainerOf,
  type StatusCounts,
} from "../shared/list-model";
import { isProjectBucket } from "../shared/auto-include";
import type { AutoGroupBy } from "../shared/groups";
import type { CollapseKind, CollapseTargets } from "../shared/collapse";
import { type CollapseControls, useCollapse, useViewCollapse } from "./collapse";
import { useDoublePress } from "./double-press";
import { HeadingTrailing } from "./heading-actions";
import { HoverFill, useHoverReveal } from "./hover-reveal";
import {
  type ArrangedSlot,
  DragBlock,
  DragHandle,
  type DragItem,
  type DropTarget,
  DropIndicator,
  type RowDragItem,
  dragPressProps,
  element,
  useDragController,
} from "./drag";
import { useDisplaySettings } from "./display-settings";
import { type Appearance, NO_APPEARANCE } from "../shared/appearance";
import { useAppearance } from "./appearance";
import {
  AppearanceEditorModal,
  type EditorProject,
  GroupEditorModal,
  FOLD_SLOT_WIDTH,
  GroupHeader,
  HEADING_GAP,
  HeadingFold,
  HeadingMark,
  foldIconSize,
  groupColorValue,
  HeadingTitle,
  headingArrow,
  headingNameColor,
} from "./group-editor";
import { type MessageKey, useT } from "./i18n";
import { useGroups } from "./groups";
import { type HostAppearance, HostAppearanceContext, useHostAppearanceResolver } from "./host-field";
import { LabelBadge, LabelColorContext, useLabelColorResolver } from "./label-badge";
import { DefaultProjectIcon, type ProjectIconSource, RowSurfaceContext } from "./project-icon";
import { projectNameKey } from "../shared/project-identity";
import { GroupMenu, SectionMenu, type SectionMenuTarget } from "./group-menu";
import type { ProjectTarget } from "./move-project";
import { ActionMenu, type MenuAnchor, MenuItem } from "./popover-menu";
import { ProjectMenu, type ProjectMenuTarget } from "./project-menu";
import { isProjectGrouping, withProjectMembership, withWorkspaceMembership } from "../shared/project-identity";
import {
  type ArrangedGrouping,
  arrangeVisible,
  groupToken,
  projectToken,
  workspaceToken,
} from "../shared/arrangement";
import type { GroupsDocument } from "../shared/groups";
import { RowMenuContext, RowMenuStore } from "./row-menu";
import { BulkArchiveModal } from "./bulk-archive";
import { moveKey } from "../shared/pinned-order";
import { withPin, withoutPin } from "../shared/project-pins";
import { usePinnedOrder } from "./pinned-order";
import { useWorkspaceOrder } from "./workspace-order";
import { type OneTimeSort, planGroupSort } from "../shared/one-time-sort";
import { STATUS_SLOT_GAP, STATUS_TITLES, dividerTone, indicatorColor } from "./status-indicator";
import { ViewOptionsHeader } from "./view-options";
import { WorkspaceActionsMenu, type WorkspaceMenuRequest } from "./workspace-actions";
import { useHideCommands, useMoveCommands, useProjectPinCommands } from "./move-commands";
import { useHiddenWorkspaces } from "./hidden-workspaces";
import { workspaceReadMarks } from "./fork-sdk";
import { AgentTitlesContext } from "./agent-titles";
import { WorkspaceDescriptorFeed, descriptorKey, useDescriptorStore, usePullRequestIdentities } from "./workspace-descriptors";
import { type RowProject, type RowTree, WorkspaceRow } from "./workspace-row";
import { SearchBox } from "./search-box";
import { type HeadingCheck, type ModifierSelect, ModifierSelectContext, RowIdContext, type SelectMode, type SelectTarget, RowSelectionContext, checkStateOf, pressOrSelect } from "./selection-checkbox";
import { SelectionPanel } from "./selection-panel";
import { type JumpTracker, JumpPills, jumpPillsClearance, useJumpToRow } from "./jump-to-active";
import { useSectionReveal } from "./reveal";
import { useMinuteNow } from "./snapshot-fields";
import { cutoffOf } from "../shared/section-cap";
import { useListModel, useListSource } from "./use-list-model";
import { UNDO_BAR_GAP, UndoArchiveBar, useArchiveUndo } from "./archive-undo";
import { isRangeSelectPress, stickyStyle, useContextMenu, useSurfaceBehind } from "./web";

const DEFAULT_SETTINGS: DisplaySettings = displaySettings.schema.parse({});

/** Stacking of stuck headings: a group (or Pinned, or a section) heading covers a project heading sliding under it. */
const STICKY_SECTION_Z = 3;
const STICKY_PROJECT_Z = 2;
/** Left padding of every heading, before its chevron: the chevron starts under the search icon. */
const HEADING_INSET = LIST_INSET;

/**
 * A project heading: collapse chevron, Sidebar+ icon (else the project's default icon, as in Paseo's sidebar), name
 * (tinted by its color), optional host tag, workspace count, then + (new workspace)
 * and ⋮ (menu) buttons: on hover in place of the count on pointer layouts, always on touch (see `HeadingTrailing`).
 * Right-click (web) opens the menu. A double click (pointer layouts) opens the appearance editor; when a click
 * toggles, the second click toggles back first, so the heading keeps the state it had.
 */
function ProjectHeader({
  title,
  appearance,
  projectIcon,
  hostTag,
  collapsed,
  count,
  status,
  statusCounts = null,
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
  inset = 0,
  check = null,
  modifierSelect = null,
  theme,
  fontSize,
  lineHeight,
}: {
  /** Cmd/Ctrl+click (web): toggles the heading's workspaces in the selection, entering selection mode (see `pressOrSelect`). */
  modifierSelect?: ((mode: SelectMode) => void) | null;
  title: string;
  /** Sidebar+ icon and color for the project; none keeps the muted default. */
  appearance: Appearance;
  /** The project, for its default icon where it has no Sidebar++ icon. */
  projectIcon: ProjectIconSource;
  /** The host shown after the name when projects span several hosts (label, glyph, colors); null hides it. */
  hostTag: HostAppearance | null;
  collapsed: boolean;
  count: number;
  /** Shown while collapsed: the most urgent workspace status in the project. */
  status: WorkspaceIndicator | null;
  /** Shown while collapsed with "Count workspaces by status": a chip per status instead of the count; null: the count. */
  statusCounts?: StatusCounts | null;
  onToggle(): void;
  /** "off" toggles collapse on a click; "single" opens the top workspace; "double" opens it on a double click. */
  openTopMode: ProjectClickAction;
  /** Opens the project's top workspace; null when there is nothing to open, which falls back to "off". */
  onOpenTop: (() => void) | null;
  /**
   * Starts Paseo's new workspace flow for the project (or, for a merged project, asks for the host in a menu
   * anchored to the + button); null hides the + button.
   */
  onNewWorkspace: ((anchor: MenuAnchor | null) => void) | null;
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
  /** Nesting shift of the content (inside groups); the heading itself, and its hover fill, span the full width. */
  inset?: number;
  /**
   * Selection mode: a checkbox in the fold slot selects the project's workspaces; the name only folds (it opens
   * nothing), the arrow after it. No buttons, menu, editor or drag meanwhile.
   */
  check?: HeadingCheck | null;
  theme: PluginSidebarViewProps["theme"];
  fontSize: number;
  lineHeight: number;
}) {
  const t = useT();
  const reveal = useHoverReveal(menuOpen);
  const contextMenuRef = useContextMenu(check ? null : onMenu);
  /** Nothing to open (empty project or all rows pinned) falls back to plain toggling, chevron included. */
  const openMode = onOpenTop && !check ? openTopMode : "off";
  const onTogglePress = useDoublePress(onToggle, touch || check ? null : () => {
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
  const defaultIcon = (
    <DefaultProjectIcon
      project={projectIcon}
      size={fontSize + 1}
      color={appearance.color ? groupColorValue(appearance.color, theme) : undefined}
    />
  );
  const foldIcon = (
    <DefaultProjectIcon
      project={projectIcon}
      size={foldIconSize(fontSize)}
      color={appearance.color ? groupColorValue(appearance.color, theme) : undefined}
    />
  );
  const chevron = (
    <HeadingFold
      collapsed={collapsed}
      appearance={appearance}
      fallbackIcon={foldIcon}
      iconFold={iconFold}
      check={check}
      revealed={reveal.revealed}
      touch={touch}
      theme={theme}
      fontSize={fontSize}
    />
  );
  /** Everything after the chevron: mark, title, host tag, count (tinted by status while collapsed), and the row's own buttons. */
  const heading = (
    <>
      <HeadingMark appearance={appearance} fallbackIcon={defaultIcon} iconFold={iconFold && !check} theme={theme} fontSize={fontSize} />
      <HeadingTitle
        title={title}
        // A project's name reads as the row titles do unless a color is set.
        color={headingNameColor(appearance, theme, theme.colors.foreground)}
        fontSize={fontSize}
        lineHeight={lineHeight}
        // A project always has an icon (its own or the default one), so with the option it folds on it.
        arrow={headingArrow(check, iconFold, collapsed, reveal.revealed && !touch)}
      />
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
          {/* The host's ground (Paseo's tint, or the host color faded), behind the content. */}
          {hostTag.tagFill ? (
            <View
              style={{
                position: "absolute",
                top: 0,
                right: 0,
                bottom: 0,
                left: 0,
                backgroundColor: hostTag.tagFill.color,
                opacity: hostTag.tagFill.opacity,
              }}
            />
          ) : null}
          {hostTag.renderIcon(fontSize - 3, hostTag.tagColor)}
          <Text numberOfLines={1} style={{ flexShrink: 1, color: hostTag.tagColor, fontSize: fontSize - 2, lineHeight }}>
            {hostTag.label}
          </Text>
        </View>
      ) : null}
      <HeadingTrailing
        count={count}
        status={collapsed ? status : null}
        statusCounts={collapsed ? statusCounts : null}
        expanded={!collapsed}
        actions={[
          ...(onNewWorkspace
            ? [{ id: "new", icon: "Plus", label: t("a11y.newWorkspaceIn", { name: title }), onPress: onNewWorkspace }]
            : []),
          { id: "menu", icon: "EllipsisVertical", label: t("a11y.projectActions", { name: title }), onPress: onMenu },
        ]}
        inert={check !== null}
        touch={touch}
        reveal={reveal}
        countColumn={false}
        theme={theme}
      />
    </>
  );
  /** Vertical padding lives on the pressables, so in On mode the title and chevron cover the full row height. */
  const padY = { paddingTop: 16, paddingBottom: 4 };
  const rowStyle = {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: HEADING_GAP,
    paddingLeft: HEADING_INSET + inset,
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
        onPress={pressOrSelect(onTogglePress, modifierSelect)}
        {...(check ? null : pressProps)}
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
        onPress={pressOrSelect(onToggle, modifierSelect)}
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
        onPress={pressOrSelect(onOpenTopPress, modifierSelect)}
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
  inset = 0,
  theme,
  metrics,
}: {
  onPress(): void;
  /** Nesting shift of the content; the row spans the full width. */
  inset?: number;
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
        paddingLeft: metrics.rowIndent + inset,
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
  inset = 0,
  theme,
  metrics,
}: {
  count: number;
  onPress(): void;
  /** Nesting shift of the content; the row spans the full width. */
  inset?: number;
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
        paddingLeft: metrics.rowIndent + inset,
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
      }}
    >
      <Icon name="Ellipsis" color={color} size={metrics.secondaryFontSize} />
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
  statusCounts = null,
  onToggle,
  onMenu,
  menuOpen,
  touch,
  iconFold,
  check = null,
  modifierSelect = null,
  theme,
  fontSize,
  lineHeight,
}: {
  /** Cmd/Ctrl+click (web): toggles the heading's workspaces in the selection, entering selection mode (see `pressOrSelect`). */
  modifierSelect?: ((mode: SelectMode) => void) | null;
  appearance: Appearance;
  collapsed: boolean;
  count: number;
  /** Shown while collapsed with "Count workspaces by status": a chip per status instead of the count; null: the count. */
  statusCounts?: StatusCounts | null;
  onToggle(): void;
  /** Opens the Pinned menu, anchored to the ⋮ button or the right-click position. */
  onMenu(anchor: MenuAnchor | null): void;
  /** The Pinned menu is open: the heading stays highlighted with its ⋮ showing. */
  menuOpen: boolean;
  /** Touch layout: no hover, so the count and ⋮ always show. */
  touch: boolean;
  /** "Show icons instead of arrows": the Pinned icon takes the chevron's slot (see `HeadingFold`). */
  iconFold: boolean;
  /** Selection mode: a checkbox in the fold slot selects the pinned workspaces; no menu meanwhile. */
  check?: HeadingCheck | null;
  theme: PluginSidebarViewProps["theme"];
  fontSize: number;
  lineHeight: number;
}) {
  const t = useT();
  const reveal = useHoverReveal(menuOpen);
  const contextMenuRef = useContextMenu(check ? null : onMenu);
  return (
    <Pressable
      ref={contextMenuRef}
      accessibilityRole="button"
      accessibilityLabel={t(collapsed ? "a11y.expandPinned" : "a11y.collapsePinned")}
      accessibilityState={{ expanded: !collapsed }}
      {...(touch ? null : reveal.handlers("heading"))}
      onPress={pressOrSelect(onToggle, modifierSelect)}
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
        check={check}
        revealed={reveal.revealed}
        touch={touch}
        theme={theme}
        fontSize={fontSize}
      />
      <HeadingMark appearance={appearance} iconFold={iconFold && !check} theme={theme} fontSize={fontSize} />
      <HeadingTitle
        title={t("pinned.title")}
        color={headingNameColor(appearance, theme, theme.colors.foregroundMuted)}
        fontSize={fontSize}
        lineHeight={lineHeight}
        arrow={headingArrow(check, iconFold && appearance.icon !== null, collapsed, reveal.revealed && !touch)}
      />
      <HeadingTrailing
        count={count}
        statusCounts={collapsed ? statusCounts : null}
        expanded={!collapsed}
        actions={[{ id: "menu", icon: "EllipsisVertical", label: t("pinned.edit"), onPress: onMenu }]}
        inert={check !== null}
        touch={touch}
        reveal={reveal}
        theme={theme}
      />
    </Pressable>
  );
}

/**
 * A status or label section heading, or a virtual group's (a sub-group of a group's included workspaces):
 * chevron, status dot or icon, title, count (tinted with the most urgent status inside while collapsed), and a ⋮
 * button (see `HeadingTrailing`) opening its menu (`SectionMenu`). Right-click (web) opens it too.
 * A label section shows its label as a badge, as on the rows, in place of the icon and title. With "Show
 * icons instead of arrows" an icon takes the chevron's slot as on other headings (see `HeadingFold`); a status
 * dot and a label badge are not icons and stay where they are, as a group's color dot does.
 */
function SectionHeader({
  title,
  indicator,
  label = null,
  icon = "Tag",
  status = null,
  statusCounts = null,
  collapsed,
  count,
  onToggle,
  onMenu,
  menuOpen,
  menuLabel,
  pressProps,
  touch,
  iconFold,
  inset = 0,
  small = false,
  project = null,
  check = null,
  modifierSelect = null,
  theme,
  fontSize,
  lineHeight,
}: {
  /** Cmd/Ctrl+click (web): toggles the heading's workspaces in the selection, entering selection mode (see `pressOrSelect`). */
  modifierSelect?: ((mode: SelectMode) => void) | null;
  title: string;
  /** Opens the heading's menu (see `SectionMenu`), anchored to the ⋮ button or the right-click position. */
  onMenu(anchor: MenuAnchor | null): void;
  /** The heading's menu is open: the heading stays highlighted with its ⋮ showing. */
  menuOpen: boolean;
  /** Names the ⋮ button for assistive tech. */
  menuLabel: string;
  /** Status sections lead with their status dot; label sections and virtual groups with `icon`. */
  indicator: WorkspaceIndicator | null;
  /** A label section's label name: drawn as its badge instead of the icon and plain title. */
  label?: string | null;
  icon?: string;
  /** Tints the count while collapsed: the most urgent workspace status inside. */
  status?: WorkspaceIndicator | null;
  /** Shown while collapsed with "Count workspaces by status": a chip per status instead of the count; null: the count. */
  statusCounts?: StatusCounts | null;
  collapsed: boolean;
  count: number;
  onToggle(): void;
  /** Long-press handling for the heading (drag arming on touch). */
  pressProps?: { onLongPress?(): void; onPressOut?(): void; delayLongPress?: number };
  /** Touch layout: no hover highlight, and counts line up with the always-shown counts of other headings. */
  touch: boolean;
  /** "Show icons instead of arrows": the icon takes the chevron's slot (see `HeadingFold`). */
  iconFold: boolean;
  /** Nesting shift of the content (a virtual group inside a group); the heading and its hover fill span the full width. */
  inset?: number;
  /** A virtual group: a fold-slot icon is drawn smaller than a top-level heading's (see `foldIconSize`). */
  small?: boolean;
  /**
   * A project's virtual group ("Group by" project): its icon (Sidebar++ icon, else its default one) instead of
   * `icon`, in the fold slot or before the name as a project heading's, and its name in the project's color.
   */
  project?: RowProject | null;
  /** Selection mode: a checkbox in the fold slot selects the section's workspaces; no drag meanwhile. */
  check?: HeadingCheck | null;
  theme: PluginSidebarViewProps["theme"];
  fontSize: number;
  lineHeight: number;
}) {
  const t = useT();
  const reveal = useHoverReveal(menuOpen);
  const contextMenuRef = useContextMenu(check ? null : onMenu);
  /** The icon as an appearance (muted, no color), for the fold slot; null where the heading has no icon. */
  const iconAppearance: Appearance | null = project
    ? project.appearance
    : label === null && !indicator
      ? { color: null, icon: { kind: "lucide", name: icon } }
      : null;
  const projectIcon = (size: number) =>
    project ? (
      <DefaultProjectIcon
        project={project.source}
        size={size}
        color={project.appearance.color ? groupColorValue(project.appearance.color, theme) : undefined}
      />
    ) : null;
  const foldsIcon = iconFold && iconAppearance !== null && !check;
  return (
    <Pressable
      ref={contextMenuRef}
      accessibilityRole="button"
      accessibilityLabel={t(collapsed ? "a11y.expandSection" : "a11y.collapseSection", { name: title })}
      accessibilityState={{ expanded: !collapsed }}
      {...(touch ? null : reveal.handlers("heading"))}
      onPress={pressOrSelect(onToggle, modifierSelect)}
      {...(check ? null : pressProps)}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: HEADING_GAP,
        paddingLeft: HEADING_INSET + inset,
        paddingRight: 8,
        paddingTop: 8,
        paddingBottom: 4,
      }}
    >
      {/* Over the line and 4px around it, not the extra space above. */}
      <HoverFill visible={reveal.revealed} top={4} theme={theme} />
      <HeadingFold
        collapsed={collapsed}
        appearance={iconAppearance ?? NO_APPEARANCE}
        fallbackIcon={projectIcon(foldIconSize(fontSize, small))}
        iconFold={iconFold}
        small={small}
        check={check}
        revealed={reveal.revealed}
        touch={touch}
        theme={theme}
        fontSize={fontSize}
      />
      {label !== null ? (
        <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center" }}>
          <LabelBadge name={label} hostId={null} theme={theme} fontSize={fontSize} lineHeight={lineHeight} accessible={false} />
        </View>
      ) : (
        <>
          {indicator ? (
            <View style={{ width: fontSize, alignItems: "center" }}>
              <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: indicatorColor(theme, indicator) }} />
            </View>
          ) : project ? (
            <HeadingMark appearance={project.appearance} fallbackIcon={projectIcon(fontSize)} iconFold={iconFold && !check} theme={theme} fontSize={fontSize} />
          ) : foldsIcon ? null : (
            <Icon name={icon} color={theme.colors.foregroundMuted} size={fontSize} />
          )}
          <HeadingTitle
            title={title}
            color={project ? headingNameColor(project.appearance, theme, theme.colors.foregroundMuted) : theme.colors.foregroundMuted}
            fontSize={fontSize}
            lineHeight={lineHeight}
            arrow={headingArrow(check, foldsIcon, collapsed, reveal.revealed && !touch)}
          />
        </>
      )}
      <HeadingTrailing
        count={count}
        status={collapsed ? status : null}
        statusCounts={collapsed ? statusCounts : null}
        expanded={!collapsed}
        actions={[{ id: "menu", icon: "EllipsisVertical", label: menuLabel, onPress: onMenu }]}
        inert={check !== null}
        touch={touch}
        reveal={reveal}
        theme={theme}
      />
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

/** The reveal ("Show more") keys of what a collapse toggle folds; collapsing drops their reveal. */
function revealKeysOf(kind: CollapseKind, id: string): ContainerId[] {
  if (kind === "projects") return [projectContainerId(id)];
  if (kind === "sections") return [virtualGroupContainerOf(id) ?? sectionContainerId(id)];
  if (kind === "groups") return [groupContainerId(id), autoContainerId(id)];
  // Folding a parent workspace's children leaves its container's cap alone.
  return [];
}

/** The icon of a virtual group heading, by its group's "Group by". */
const VIRTUAL_GROUP_ICONS: Record<AutoGroupBy, string> = {
  project: "Folder",
  none: "Folder",
  pullRequest: "GitPullRequest",
  pullRequestStack: "Layers",
  name: "Hash",
};

/** A virtual group's icon: a PR stack's (also under "Pull request", which groups stacks too), else its mode's. */
const virtualGroupIcon = (groupBy: AutoGroupBy, bucketKey: string): string =>
  bucketKey.startsWith("stack:") ? VIRTUAL_GROUP_ICONS.pullRequestStack : VIRTUAL_GROUP_ICONS[groupBy];

/**
 * The list's divider: between a group's arranged content and the workspaces it includes automatically, below a
 * project's pinned block, after an unindented nested group. A thin line in `dividerTone`, from the content's
 * leading inset, with some space above and below.
 */
function AutoDivider({ inset, theme }: { inset: number; theme: PluginSidebarViewProps["theme"] }) {
  const tone = dividerTone(theme);
  return (
    <View
      pointerEvents="none"
      style={{
        height: 1,
        marginLeft: HEADING_INSET + inset,
        marginRight: 12,
        marginTop: 6,
        marginBottom: 4,
        backgroundColor: tone.color,
        opacity: tone.opacity,
      }}
    />
  );
}

/** `selected` with every one of `keys` added, unless all are in it already, then with them all removed. */
function toggledIn(selected: ReadonlySet<string>, keys: readonly string[]): ReadonlySet<string> {
  const next = new Set(selected);
  const all = keys.length > 0 && keys.every((key) => selected.has(key));
  for (const key of keys) {
    if (all) next.delete(key);
    else next.add(key);
  }
  return next;
}

/** A row's descendants at every level, as its container lists them. */
function descendantCount(row: RowNode): number {
  return row.children.reduce((count, child) => count + 1 + descendantCount(child), 0);
}

/** The editor's view of a project a project group is in. */
const editorProjectOf = (project: ProjectNode): EditorProject => ({
  key: project.key,
  title: project.title,
  hosts: project.members.length > 1,
});

/** How a container's rows drag: their rows block, and whether they can move into groups. */
type RowDrag = Pick<RowDragItem, "scope" | "container" | "movable" | "groupId"> & {
  /** A project's rows: the project, and whether these are its pinned rows (see `RowDragItem.pin`). */
  readonly pin?: { readonly project: string; readonly pinned: boolean };
  /** A group's own rows: the group whose arranged entries their top-level rows move among. */
  readonly arranged?: string;
  /** Rows the group includes automatically: that group (see `RowDragItem.auto`). */
  readonly auto?: string;
};

export function SidebarPlusView({ active, navigation, theme, layout }: PluginSidebarViewProps) {
  const t = useT();
  /**
   * No hover to reveal row and heading actions: native, or a compact (phone-sized) web layout. Their
   * buttons then always show, as before, and right-click menus do not apply.
   */
  const touch = Platform.OS !== "web" || layout.compact;
  const { values: displayValues, filters: storedFilters, clearFilters } = useDisplaySettings();
  /** The stored preferences, as the preferences sheet shows them. */
  const storedSettings = displayValues ?? DEFAULT_SETTINGS;
  /** Scroll view and content widths; the difference is the scrollbar gutter (web, when scrollbars take space). */
  const [listWidths, setListWidths] = useState({ view: 0, content: 0 });
  /**
   * The view is wide enough for "Indent only when the sidebar is wide" (narrow until measured: Paseo's default
   * sidebar is narrower than the threshold, so the first layout does not jump).
   */
  const wideRef = useRef(false);
  const wide = isWideSidebar(listWidths.view, wideRef.current);
  wideRef.current = wide;
  /** The preferences the list lays out with (the indentation held back while the view is narrow). */
  const settings = useMemo(() => effectiveSettings(storedSettings, wide), [storedSettings, wide]);
  /** "Count workspaces by status": headings get their per-status counts (shown while collapsed). */
  const byStatus = settings.countByStatus;
  const { state: groupsState, groups: groupsDoc, moveGroup, moveProject, moveWorkspace, moveWorkspaces, arrange, setProjectPins } = useGroups();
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
  /**
   * The project a project group is created in (`editing` null) or that the edited project group shows under; null
   * for other groups.
   */
  const [editingProject, setEditingProject] = useState<EditorProject | null>(null);
  const newGroup = (parentId: string | null = null, project: EditorProject | null = null) => {
    setNewGroupParentId(parentId);
    setEditingProject(project);
    setEditing(null);
  };
  /** Opens the editor on a group; a project group's under the project it shows under. */
  const editGroup = (node: GroupNode) => {
    const project = node.projectKey ? model.projects.get(node.projectKey) : undefined;
    setEditingProject(project ? editorProjectOf(project) : null);
    setEditing(node.group);
  };
  const [archivingMany, setArchivingMany] = useState<ProjectTarget | null>(null);
  /** The project menu the bulk archive sheet opened from, for its Back. */
  const [archiveBack, setArchiveBack] = useState<ProjectMenuTarget | null>(null);
  const [projectMenu, setProjectMenu] = useState<ProjectMenuTarget | null>(null);
  const [groupMenuId, setGroupMenuId] = useState<string | null>(null);
  const [pinnedMenuOpen, setPinnedMenuOpen] = useState(false);
  /** The status or label section, or virtual group, whose ⋮ menu is open. */
  const [sectionMenu, setSectionMenu] = useState<SectionMenuTarget | null>(null);
  /**
   * Where the open menu hangs from (one menu is open at a time). Kept after closing, so a sheet's Back
   * (bulk archive) reopens the project menu where it was.
   */
  const [menuAnchor, setMenuAnchor] = useState<MenuAnchor | null>(null);
  /** The workspace whose ⋮ actions menu is open, the page it opened on, and the row it opened from. */
  const [menuFor, setMenuFor] = useState<WorkspaceMenuRequest | null>(null);
  const rowMenus = useMemo(() => new RowMenuStore(), []);
  /**
   * "Confirm before archiving" off: archives a workspace without asking, behind the undo bar (set once the list
   * source is known); null asks first.
   */
  const archiveWithoutAsking = useRef<((reference: WorkspaceRef) => void) | null>(null);
  const openWorkspaceMenu = useCallback(
    (request: WorkspaceMenuRequest) => {
      // A row's archive button opens the confirmation, unless archiving does not ask.
      const archiveNow = archiveWithoutAsking.current;
      if (request.page === "archive" && archiveNow) return archiveNow(request.reference);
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
  /**
   * Selection mode: the selected workspace keys, or null when the list is not selecting. In memory only (this device,
   * this view); leaving the mode drops it. One workspace shown in several places is one selection.
   */
  const [selection, setSelection] = useState<ReadonlySet<string> | null>(null);
  const selecting = selection !== null;
  /** Enters selection mode with `keys` selected (what the menu was opened on), closing every menu. */
  const enterSelection = (keys: readonly string[]) => {
    closeWorkspaceMenu();
    setGroupMenuId(null);
    setProjectMenu(null);
    setPinnedMenuOpen(false);
    setSectionMenu(null);
    setSelection(new Set(keys));
  };
  const exitSelection = useCallback(() => {
    selectionAnchor.current = null;
    setSelection(null);
  }, []);
  /**
   * Where a Shift+click range starts: the last item toggled (by checkbox, click in selection mode, or Cmd/Ctrl+click),
   * else the open workspace. Ranges run over `model.displayOrder`.
   */
  const selectionAnchor = useRef<{ key: string; at?: SelectTarget } | null>(null);
  /**
   * Shift+click on `keys` (a row, or a heading's workspaces): every workspace from the anchor to them, in display
   * order, is selected; when all of `keys` are selected already, the range is deselected instead (the anchor kept).
   * Without an anchor (nothing toggled yet, no open workspace), it toggles `keys` alone.
   */
  const rangeSelected = (current: ReadonlySet<string>, keys: readonly string[], at?: SelectTarget): ReadonlySet<string> => {
    const order = model.displayOrder;
    const anchor = selectionAnchor.current ?? (activeKey !== null ? { key: activeKey } : null);
    /** Positions in `displayOrder` of a place: a heading's first and last row, a row, else every place the keys show. */
    const placesOf = (placeKeys: readonly string[], place?: SelectTarget): number[] => {
      const span = place?.spanId !== undefined ? model.headingSpans.get(place.spanId) : undefined;
      if (span !== undefined && span[1] > span[0]) return [span[0], span[1] - 1];
      const row = place?.rowId !== undefined ? model.displayRowIds.indexOf(place.rowId) : -1;
      if (row >= 0) return [row];
      return order.flatMap((entry, position) => (placeKeys.includes(entry) ? [position] : []));
    };
    const targets = placesOf(keys, at);
    const anchors = anchor ? placesOf([anchor.key], anchor.at) : [];
    // The anchor stays where it is (as in file lists); of the places the two show, the closest pair bounds the range.
    let best: [number, number] | null = null;
    for (const a of anchors)
      for (const b of targets) if (best === null || Math.abs(a - b) < Math.abs(best[0] - best[1])) best = [a, b];
    const range = best === null ? [...keys] : [...new Set([...order.slice(Math.min(...best), Math.max(...best) + 1), ...keys])];
    const anchorKey = anchor?.key ?? null;
    const next = new Set(current);
    if (keys.every((key) => current.has(key))) {
      for (const key of range) if (key !== anchorKey) next.delete(key);
    } else for (const key of range) next.add(key);
    return next;
  };
  /** Selects every one of `keys` unless all are selected already, else deselects them all. */
  const toggleSelected = useCallback((keys: readonly string[], at?: SelectTarget) => {
    if (keys.length > 0) selectionAnchor.current = { key: keys[0], at };
    setSelection((current) => (current ? toggledIn(current, keys) : current));
  }, []);
  /**
   * Cmd/Ctrl+click on a row or heading (web): toggles its workspaces as its checkbox does, entering selection mode
   * first when the list is not selecting.
   */
  const selectByModifier = (keys: readonly string[], mode: SelectMode = "toggle", at?: SelectTarget) => {
    // A heading with no workspaces under it does not enter selection mode.
    if (keys.length === 0) return;
    if (mode === "range") {
      setSelection((current) => rangeSelected(current ?? new Set(), keys, at));
      return;
    }
    selectionAnchor.current = { key: keys[0], at };
    setSelection((current) => toggledIn(current ?? new Set(), keys));
  };
  /** `selectByModifier` behind a stable identity, so rows (memoised) do not re-render whenever the view does. */
  const latestSelectByModifier = useRef(selectByModifier);
  latestSelectByModifier.current = selectByModifier;
  const stableSelectByModifier = useCallback<ModifierSelect>((keys, mode, at) => latestSelectByModifier.current(keys, mode, at), []);
  /** A heading's Cmd/Ctrl+click, or Shift+click: toggles the workspaces under it (`keys`, as for `headingCheck`). */
  const modifierSelectOf = (keys: readonly string[], spanId?: string) => (mode: SelectMode) =>
    selectByModifier(keys, mode, { spanId });
  const deselect = useCallback(
    (keys: readonly string[]) =>
      setSelection((current) => {
        if (!current || !keys.some((key) => current.has(key))) return current;
        const next = new Set(current);
        for (const key of keys) next.delete(key);
        return next;
      }),
    [],
  );
  const rowSelection = useMemo(
    () => (selection ? { selected: selection, toggle: (key: string, rowId?: string) => toggleSelected([key], { rowId }) } : null),
    [selection, toggleSelected],
  );
  /**
   * A heading's checkbox in selection mode, over the workspaces under it (`keys`: what the list holds under it now,
   * filters and search applied, folded and capped ones included); null outside selection mode.
   */
  const headingCheck = (keys: readonly string[], name: string, spanId?: string): HeadingCheck | null =>
    selection
      ? {
          state: checkStateOf(keys, selection),
          onPress: (event?: unknown) =>
            isRangeSelectPress(event) ? selectByModifier(keys, "range", { spanId }) : toggleSelected(keys, { spanId }),
          label: t("selection.selectAllIn", { name }),
        }
      : null;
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
  const labelColors = useLabelColorResolver();
  const hostAppearance = useHostAppearanceResolver(theme, settings.hostDisplay, settings.hostColors);
  /** Workspaces archived without asking: hidden at once, archived when their undo bar runs out. */
  const archiveUndo = useArchiveUndo();
  const source = useListSource(settings, storedFilters, archiveUndo.hidden);
  const recordsByKey = useMemo(() => new Map(source.records.map((record) => [record.key, record])), [source.records]);
  /** Workspaces hidden from the ⋮ menu: behind "Show more" until they have new activity. */
  const { hidden: hiddenStamps, setHidden } = useHiddenWorkspaces(
    useCallback((workspaceKey: string) => recordsByKey.get(workspaceKey) ?? null, [recordsByKey]),
  );
  const { prune: pruneArchives } = archiveUndo;
  useEffect(() => pruneArchives(source.refs), [pruneArchives, source.refs]);
  // Archived (or otherwise gone) workspaces leave the selection.
  useEffect(() => {
    setSelection((current) => {
      if (!current || [...current].every((key) => source.refs.has(key))) return current;
      return new Set([...current].filter((key) => source.refs.has(key)));
    });
  }, [source.refs]);
  const { filters, filterOptions, hostLabels } = source;
  const filtersActive = source.filtersActive;
  /** Filters or a search narrow the list. */
  const filtered = filtersActive || searching;
  // While searching or filtered, every section with matches starts expanded (search results fold parent workspaces
  // by the query); collapsing then is in memory only, dropped when the query changes, and the stored collapse state
  // applies again, untouched, once the search and filters are cleared.
  const viewCollapse = useViewCollapse(collapse, filtered, search);
  const grouping = settings.grouping;
  const reveal = useSectionReveal(`${grouping}:${filtered}`);
  const now = useMinuteNow();
  /** Collapsing a section also drops its "Show more", so it opens capped again. */
  const collapseControls: CollapseControls = useMemo(
    () => ({
      ...viewCollapse,
      toggle: (kind, id) => {
        if (!viewCollapse.isCollapsed(kind, id)) for (const revealKey of revealKeysOf(kind, id)) reveal.conceal(revealKey);
        return viewCollapse.toggle(kind, id);
      },
      setCollapsed: (kind, ids, value) => {
        if (value) for (const id of ids) for (const revealKey of revealKeysOf(kind, id)) reveal.conceal(revealKey);
        return viewCollapse.setCollapsed(kind, ids, value);
      },
    }),
    [viewCollapse, reveal],
  );
  const { isCollapsed, toggle, setCollapsed, pinnedCollapsed, togglePinned, foldOverride } = collapseControls;
  const activeKey = active.workspace?.key ?? null;
  const { order: pinnedOrder, setOrder: setPinnedOrder } = usePinnedOrder();
  const { orders: workspaceOrders, setProjectOrder, setOrders } = useWorkspaceOrder();
  const descriptors = useDescriptorStore();
  /**
   * PR data feeds the list only while searching (PR numbers) or while a group sub-groups its included workspaces
   * by pull request or stack.
   */
  const needsPullRequests =
    searching ||
    (isProjectGrouping(settings.grouping) &&
    groupsDoc.groups.some(
      (group) => group.include.enabled && (group.include.groupBy === "pullRequest" || group.include.groupBy === "pullRequestStack"),
    ));
  const pullRequests = usePullRequestIdentities(descriptors, source.records, needsPullRequests);
  const model = useListModel(source, {
    settings,
    search,
    groups: groupsDoc,
    workspaceOrders,
    pinnedOrder,
    isCollapsed,
    foldOverride,
    pinnedCollapsed,
    isRevealed: reveal.has,
    activeKey,
    cutoff: cutoffOf(settings.sectionAgeLimitDays, now),
    hidden: hiddenStamps,
    pullRequests,
  });
  const { refs } = source;
  const includeChoices = useMemo(() => includeChoicesOf(source.records), [source.records]);
  const projectGrouping = isProjectGrouping(grouping);
  const metrics = useMemo(() => densityMetrics(settings), [settings]);
  /**
   * Nested content shift. At large indentation a child's chevron lines up with its group's icon or title (after
   * the group's fold slot and its gap); smaller indentation options shrink the step in proportion.
   */
  const nestIndent = Math.round((FOLD_SLOT_WIDTH + STATUS_SLOT_GAP) * metrics.indentScale);
  /** The element a group's, subgroup's or project group's arranged entries (its own rows too) sit in. */
  const bodyElementOf = (node: GroupNode) =>
    node.parentId || node.projectKey ? element.subgroupBody(node.id) : element.groupBody(node.id);
  /** The nesting shift of a project's content: none at the top level, one or two steps in a group or subgroup. */
  const projectInset = (project: ProjectNode): number => {
    const group = project.groupId ? model.groupNodes.get(project.groupId) : undefined;
    return group ? (group.parentId ? 2 : 1) * nestIndent : 0;
  };
  /** A project group's heading shift: its chevron lines up with its project's rows' status marks. */
  const projectGroupInset = (project: ProjectNode) => metrics.rowIndent - HEADING_INSET + projectInset(project);
  /**
   * A project group's block: it registers as a row of its project's pinned block or rest (its token's row id), so it
   * orders among the project's rows.
   */
  const projectGroupBlock = (project: ProjectNode, node: GroupNode) =>
    element.row(rowIdOf(node.pinned ? project.pins.id : project.rows.id, projectGroupToken(node.group.id)));
  /**
   * Arranged entries of the top level (null) or a group as rendered (none while folded or searching): their
   * tokens, and their drag geometry.
   */
  const arrangedSlots = (groupId: string | null): { token: string; slot: ArrangedSlot }[] => {
    if (!projectGrouping) return [];
    const node = groupId === null ? null : model.groupNodes.get(groupId);
    if (groupId !== null && (!node || node.collapsed)) return [];
    const entries = node ? node.entries : model.entries;
    return entries.map((entry) => {
      // Every heading has the same space above it, the first one inside a group included.
      const spaced = true;
      if (entry.kind === "group") {
        const id = entry.group.group.id;
        const block = entry.group.parentId ? element.subgroup(id) : element.group(id);
        return { token: entry.token, slot: { element: block, groupId: id, collapsed: entry.group.collapsed, spaced } };
      }
      if (entry.kind === "project")
        return { token: entry.token, slot: { element: element.project(entry.project.key), groupId: null, collapsed: false, spaced } };
      return { token: entry.token, slot: { element: element.row(entry.row.rowId), groupId: null, collapsed: false, spaced: false } };
    });
  };
  /** Rows of each draggable rows block (`RowDragItem.scope`), as rendered; children blocks included. */
  const rowScopes = useMemo(() => {
    const scopes = new Map<string, string[]>();
    const add = (scope: string, rows: readonly RowNode[]) => {
      scopes.set(scope, rows.map((row) => row.rowId));
      for (const row of rows) if (row.children.length > 0 && !row.collapsed) add(element.children(row.rowId), row.children);
    };
    if (model.pinned) add(element.pinnedList, model.pinned.rows.rows);
    /** A project's items: rows, and its project groups under their token's row id (see `projectGroupBlock`). */
    const itemIds = (entries: readonly ProjectEntry[], rows: RowContainer) =>
      entries.map((entry) => (entry.kind === "row" ? entry.row.rowId : rowIdOf(rows.id, entry.token)));
    for (const project of model.projects.values()) {
      add(element.projectPins(project.key), project.pins.rows);
      add(element.project(project.key), project.rows.rows);
      scopes.set(element.projectPins(project.key), itemIds(project.pinEntries, project.pins));
      scopes.set(element.project(project.key), itemIds(project.entries, project.rows));
    }
    for (const group of model.groupNodes.values()) {
      add(bodyElementOf(group), group.rows.rows);
      const auto = group.auto;
      if (!auto) continue;
      add(element.autoRows(group.id), auto.rows.rows);
      // Plain rows and virtual groups reorder among each other.
      scopes.set(
        element.autoRows(group.id),
        auto.entries.map((entry) => (entry.kind === "row" ? entry.row.rowId : rowIdOf(auto.rows.id, entry.group.token))),
      );
      for (const node of auto.virtualGroups) if (!node.collapsed) add(element.virtualRows(node.rows.id), node.rows.rows);
    }
    return scopes;
  }, [model]);
  /**
   * An archived workspace: on a host whose workspaces are loaded, but not among them. Its stale placement is
   * dropped on the next write (a host that is away keeps its placements).
   */
  const isGone = (workspaceKey: string): boolean => {
    if (refs.has(workspaceKey)) return false;
    try {
      const [hostId] = JSON.parse(workspaceKey) as [string];
      return source.records.some((record) => record.hostId === hostId);
    } catch {
      return false;
    }
  };
  /** The group can hold the workspace: any group but a project group of another project. */
  const canPlace = (workspaceKey: string, groupId: string): boolean => {
    const group = groupsDoc.groups.find((entry) => entry.id === groupId);
    const record = recordsByKey.get(workspaceKey);
    return group !== undefined && (!isProjectGroup(group) || (record !== undefined && ownsWorkspace(group, record)));
  };
  /**
   * Places a workspace in a group, or back in its project (null; kept there on purpose when its parent's group would
   * take it). A project group of another project refuses it (resolves false).
   */
  const placeWorkspace = (workspaceKey: string, groupId: string | null) =>
    groupId !== null && !canPlace(workspaceKey, groupId)
      ? Promise.resolve(false)
      : moveWorkspace(workspaceKey, groupId, model.inheritedGroupOf(workspaceKey), isGone);
  /** The group id of a group node (its instance id, see `GroupNode.id`). */
  const groupIdOf = (nodeId: string): string => model.groupNodes.get(nodeId)?.group.id ?? nodeId;
  /**
   * Makes a group a subgroup of the top-level group `parentId`, or top-level (null), last in that container (in the
   * project groupings, after its projects and placed workspaces too); see `withGroupMoved`.
   */
  const moveGroupTo = (id: string, parentId: string | null): Promise<boolean> => {
    if (!projectGrouping) return moveGroup(id, parentId);
    const token = groupToken(id);
    const order = [...model.arrangementOf(parentId).filter((entry) => entry !== token), token];
    return moveGroup(id, parentId, { grouping: grouping as ArrangedGrouping, order });
  };
  /**
   * Pins a workspace to its project (at the end of its pinned block), or unpins it, under its project's key in this
   * grouping (the host project's in status and label grouping). Resolves false when the save failed.
   */
  const pinToProject = (workspaceKey: string, pinned: boolean): Promise<boolean> => {
    const pin = model.projectPinOf(workspaceKey);
    if (!pin) return Promise.resolve(false);
    if (pin.pinned === pinned) return Promise.resolve(true);
    const list = model.projectPinsOf(pin.project);
    return setProjectPins(pin.project, pin.fallbackKeys, pinned ? withPin(list, workspaceKey) : withoutPin(list, workspaceKey), isGone);
  };
  // Command Center: pin the workspace on screen to its project, or unpin it, as the ⋮ menu does.
  useProjectPinCommands({
    pin: (workspace, pinned) => pinToProject(workspace.ref.key, pinned),
    confirm: (message) => toast.show(message, { variant: "success" }),
    translate: (key) => t(key),
  });
  /** Hides a workspace behind its sections' "Show more" (true) or unhides it. Resolves false when the save failed. */
  const hideWorkspace = (workspaceKey: string, hidden: boolean): Promise<boolean> =>
    hidden === model.hiddenKeys.has(workspaceKey) ? Promise.resolve(true) : setHidden(workspaceKey, hidden, isGone);
  // Command Center: hide the workspace on screen, or unhide it, as the ⋮ menu does.
  useHideCommands({
    hide: (workspace, hidden) => hideWorkspace(workspace.ref.key, hidden),
    confirm: (message) => toast.show(message, { variant: "success" }),
    translate: (key) => t(key),
  });
  /** Workspace keys of the rows of a rows block (`RowDragItem.scope`) of a container, as rendered. */
  const rowKeysIn = (scope: string, containerId: ContainerId) => {
    const prefix = rowIdOf(containerId, "");
    return (rowScopes.get(scope) ?? []).flatMap((rowId) => (rowId.startsWith(prefix) ? [rowId.slice(prefix.length)] : []));
  };
  const toast = useToast();
  // Command Center: "Move workspace to <group>" for the workspace on screen, the same placement as the ⋮ menu's.
  const activeRecord = activeKey ? source.records.find((record) => record.key === activeKey) : undefined;
  useMoveCommands(groupsState.status === "ready" ? groupsDoc : null, activeRecord ?? null, {
    place: (workspace, groupId) => placeWorkspace(workspace.ref.key, groupId),
    confirm: (message) => toast.show(message, { variant: "success" }),
    translate: (key, name) => (key === "commands.movedTo" ? t(key, { name: name ?? "" }) : t(key)),
  });
  /** A drop shows at once; when its save fails the list goes back to the stored arrangement, and says so. */
  const reportDrop = (saved: Promise<boolean>) =>
    void saved.then((ok) => {
      if (!ok) toast.show(t("common.dropFailed"), { variant: "error" });
    });
  const drag = useDragController({
    entries: (groupId) => arrangedSlots(groupId).map((entry) => entry.slot),
    groupElements: (groupId) => {
      const node = model.groupNodes.get(groupId);
      const project = node?.projectKey ? model.projects.get(node.projectKey) : undefined;
      if (node && project)
        return {
          block: projectGroupBlock(project, node),
          body: element.subgroupBody(groupId),
          inset: projectGroupInset(project) + nestIndent,
        };
      const group = node?.group ?? groupsDoc.groups.find((entry) => entry.id === groupId);
      return group && parentOf(groupsDoc, group)
        ? { block: element.subgroup(groupId), body: element.subgroupBody(groupId), inset: 2 * nestIndent }
        : { block: element.group(groupId), body: element.groupBody(groupId), inset: nestIndent };
    },
    projectGroups: () => {
      if (!projectGrouping) return [];
      /** The project shows its body: it and every group around it are expanded. */
      const open = (project: ProjectNode) => {
        if (project.collapsed) return false;
        for (let id = project.groupId; id !== null; ) {
          const group = model.groupNodes.get(id);
          if (!group || group.collapsed) return false;
          id = group.parentId;
        }
        return true;
      };
      return [...model.projects.values()].filter(open).flatMap((project) =>
        project.groups.map((node) => ({
          groupId: node.id,
          project: project.key,
          block: projectGroupBlock(project, node),
          body: element.subgroupBody(node.id),
          collapsed: node.collapsed,
          holds: (workspaceKey: string) => canPlace(workspaceKey, node.group.id),
        })),
      );
    },
    rowIds: (scope) => rowScopes.get(scope) ?? [],
    disabled: selecting,
    autoOnly: (groupId) => {
      const node = model.groupNodes.get(groupId);
      return (
        projectGrouping &&
        node !== undefined &&
        !node.collapsed &&
        node.entries.length === 0 &&
        node.rows.hidden === 0 &&
        (node.auto?.keys.length ?? 0) > 0
      );
    },
    onDrop: (item: DragItem, target: DropTarget) => {
      if (item.kind === "row" && target.kind === "position") {
        const rows = model.containers.get(item.containerId);
        if (!rows) return;
        // The index is among the row's siblings as rendered (`rowIds` of its scope): a container's top-level rows,
        // or its parent's children. Only their slots in the full order take the new order, so a child moves
        // among its siblings and a top-level row's family keeps its own order. Writing the full order also drops
        // archived workspaces.
        const siblings = rowKeysIn(item.scope, rows.id);
        if (!siblings.includes(item.key)) return;
        const moved = moveKey(siblings, item.key, target.index);
        if (rows.arrangedIn !== null && projectGrouping) {
          // A group's own rows: their order is the group's arrangement (children's among their siblings too).
          const groupId = rows.arrangedIn;
          const next = mergeVisibleOrder(model.arrangementOf(groupId), moved.map(workspaceToken));
          reportDrop(arrange(grouping as ArrangedGrouping, groupId, next));
        } else {
          // Children in a project's pinned block keep the project's order among their siblings.
          const full = model.fullOrderOf(rows.pinsOf !== null ? projectContainerId(rows.pinsOf) : rows.id);
          const next = mergeVisibleOrder(full, moved);
          if (rows.id === PINNED_CONTAINER) reportDrop(setPinnedOrder(next));
          else if (rows.orderKey) reportDrop(setProjectOrder(rows.orderKey, next));
        }
      }
      if ((item.kind === "row" || item.kind === "projectGroup") && (target.kind === "pin" || target.kind === "unpin")) {
        const project = model.projects.get(target.project);
        if (!project) return;
        // A row's token is its workspace key; a project group's is `g:<group id>`.
        const node = item.kind === "projectGroup" ? model.groupNodes.get(item.id) : undefined;
        if (item.kind === "projectGroup" && node?.projectKey !== project.key) return;
        const token = node ? projectGroupToken(node.group.id) : item.kind === "row" ? item.key : null;
        if (token === null) return;
        // The index is among the pinned items shown (rows and project groups); their slots in the full list take the
        // new order, hidden ones (filtered, offline hosts) keeping theirs. Unpinned with "Manual order", it takes the
        // dropped slot among the items below the divider in the same frame (a second document, saved alongside).
        const full = model.projectPinsOf(project.key);
        if (target.kind === "pin") {
          const visible = rowKeysIn(element.projectPins(project.key), project.pins.id);
          const next = arrangeVisible(full, moveKey(visible, token, target.index));
          reportDrop(setProjectPins(project.key, project.fallbackKeys, next, isGone));
        } else {
          if (full.includes(token))
            reportDrop(setProjectPins(project.key, project.fallbackKeys, withoutPin(full, token), isGone));
          if (target.index !== null && project.rows.orderKey) {
            const rest = rowKeysIn(element.project(project.key), project.rows.id);
            const next = arrangeVisible(model.fullOrderOf(project.rows.id), moveKey(rest, token, target.index));
            reportDrop(setProjectOrder(project.rows.orderKey, next));
          }
        }
      }
      if (target.kind === "slot" && projectGrouping && item.kind !== "projectGroup") {
        const { index } = target;
        // Slots are among a group node's entries; its arrangement and the membership are the group's.
        const groupId = target.groupId === null ? null : groupIdOf(target.groupId);
        if (item.kind === "row" && groupId !== null && !canPlace(item.key, groupId)) return;
        // The index is among the entries shown, the dragged one left out; their slots in the full arrangement take
        // the new order, hidden ones keeping theirs. Moving in from elsewhere changes the membership in the same save.
        const token =
          item.kind === "group" || item.kind === "subgroup"
            ? groupToken(item.id)
            : item.kind === "project"
              ? projectToken(item.key)
              : workspaceToken(item.key);
        const visible = arrangedSlots(target.groupId).map((entry) => entry.token);
        const next = arrangeVisible(model.arrangementOf(groupId), moveKey(visible, token, index));
        // A group or subgroup moving to another container: its parent and both containers' lists in one save.
        const from = item.kind === "subgroup" ? item.parentId : null;
        if ((item.kind === "group" || item.kind === "subgroup") && from !== groupId) {
          reportDrop(moveGroup(item.id, groupId, { grouping: grouping as ArrangedGrouping, order: next }));
          return;
        }
        let patch: ((doc: GroupsDocument) => GroupsDocument) | undefined;
        if (item.kind === "project" && item.groupId !== groupId) {
          const fallbackKeys = model.projects.get(item.key)?.fallbackKeys ?? [];
          patch = (doc) => ({ ...doc, membership: withProjectMembership(doc, item.key, groupId, fallbackKeys) });
        }
        if (item.kind === "row" && groupId !== null && item.groupId !== target.groupId) {
          const inherited = model.inheritedGroupOf(item.key);
          patch = (doc) => ({
            ...doc,
            workspaceMembership: withWorkspaceMembership(doc, item.key, groupId, inherited, isGone),
          });
        }
        reportDrop(arrange(grouping as ArrangedGrouping, groupId, next, patch));
      }
      if ((item.kind === "group" || item.kind === "subgroup") && target.kind === "group" && projectGrouping)
        reportDrop(moveGroupTo(item.id, groupIdOf(target.groupId)));
      if (item.kind === "row" && target.kind === "group") reportDrop(placeWorkspace(item.key, groupIdOf(target.groupId)));
      if (item.kind === "row" && target.kind === "home") reportDrop(placeWorkspace(item.key, null));
      if (item.kind === "project" && target.kind === "group")
        reportDrop(moveProject(item.key, target.groupId, model.projects.get(item.key)?.fallbackKeys ?? []));
    },
  });
  const pressProps = dragPressProps(drag);
  const activePlacement = model.placementOf(activeKey);
  const latestKey = model.latestKey;
  const latestPlacement = model.placementOf(latestKey);
  const viewportRef = useRef<View>(null);
  const jump = useJumpToRow(drag.scrollRef, viewportRef, activePlacement?.rowId ?? null);
  const latestJump = useJumpToRow(drag.scrollRef, viewportRef, latestPlacement?.rowId ?? null);
  /** Stuck headings take the sidebar's own background so rows scroll out of sight under them. */
  const surface = useSurfaceBehind(viewportRef, theme);
  /** Project headings inside a group stick just below the stuck group heading. */
  const [groupHeadingHeight, setGroupHeadingHeight] = useState(0);
  const scrollbarGutter = listWidths.content > 0 ? Math.max(0, listWidths.view - listWidths.content) : 0;
  const showActiveJump =
    activePlacement !== null && drag.dragging === null && (activePlacement.collapsed !== null || jump.offscreen !== null);
  const showLatestJump =
    latestKey !== null &&
    latestKey !== activeKey &&
    latestPlacement !== null &&
    drag.dragging === null &&
    (latestPlacement.collapsed !== null || latestPlacement.cappedBy !== null || latestJump.offscreen !== null);
  /** Expands collapsed parents and reveals a capped section first, then scrolls once the row renders. */
  const jumpTo = (tracker: JumpTracker, collapsed: CollapseTargets | null, cappedBy: string | null = null) => {
    if (collapsed || cappedBy) {
      tracker.jump(true);
      if (cappedBy) reveal.revealSection(cappedBy);
      if (collapsed) void viewCollapse.expand(collapsed);
    } else tracker.jump(false);
  };
  /** Wraps a tracked row instance so its position can be measured for a jump. */
  const trackRow = (node: ReactNode, rowId: string) => {
    let content: ReactNode = node;
    if (latestPlacement?.rowId === rowId)
      content = (
        <View ref={latestJump.rowRef} collapsable={false} onLayout={latestJump.remeasure}>
          {content}
        </View>
      );
    if (activePlacement?.rowId === rowId)
      content = (
        <View ref={jump.rowRef} collapsable={false} onLayout={jump.remeasure}>
          {content}
        </View>
      );
    return content;
  };
  const allProjects = useProjects();
  /** Workspace groups are keyed by the project ref key. */
  const projectRefs = useMemo(() => new Map(allProjects.map((reference) => [reference.key, reference])), [allProjects]);
  const hostLabel = (hostId: string) => hostLabels.get(hostId) ?? hostId;
  /** A project's menu target: the node, and the host projects behind it. */
  /**
   * The project a new workspace starts from. A merged project (several hosts) uses the member last prompted in
   * (else the newest workspace's, else the first in host order): Paseo's New workspace screen has its own host
   * choice, so Sidebar++ does not ask.
   */
  const newWorkspaceRefOf = (project: ProjectNode) => {
    const candidates = project.members.flatMap((member) => {
      const ref = projectRefs.get(member.key);
      return ref ? [{ key: member.key, ref }] : [];
    });
    if (candidates.length <= 1) return candidates[0]?.ref ?? null;
    const stamp = (value: string | null) => (value ? Date.parse(value) || 0 : 0);
    const latest = new Map<string, { prompted: number; created: number }>();
    for (const record of source.records) {
      const seen = latest.get(record.projectKey) ?? { prompted: 0, created: 0 };
      latest.set(record.projectKey, {
        prompted: Math.max(seen.prompted, stamp(record.lastPromptAt)),
        created: Math.max(seen.created, stamp(record.createdAt)),
      });
    }
    let best = candidates[0];
    for (const candidate of candidates) {
      const a = latest.get(candidate.key) ?? { prompted: 0, created: 0 };
      const b = latest.get(best.key) ?? { prompted: 0, created: 0 };
      if (a.prompted > b.prompted || (a.prompted === b.prompted && a.created > b.created)) best = candidate;
    }
    return best.ref;
  };
  const menuTargetOf = (project: ProjectNode): ProjectMenuTarget => ({
    key: project.key,
    title: project.title,
    fallbackKeys: project.fallbackKeys,
    members: project.members.map((member) => ({
      key: member.key,
      ref: projectRefs.get(member.key) ?? null,
      hostLabel: hostLabel(member.hostId),
    })),
    newWorkspaceRef: newWorkspaceRefOf(project),
  });
  /**
   * Indentation of a child row per level with "Group child workspaces": none with indentation "None" (tree lines
   * then share the leading column), else a step that grows with the indentation option.
   */
  const childStep = settings.indentation === "none" ? 0 : Math.max(8, Math.round(24 * metrics.indentScale));
  /**
   * With indentation "None" a nested group's rows line up with the rows around it, so where an expanded group (a
   * subgroup, or a project group) ends and its container's own workspace rows resume cannot be seen: the group at
   * `index` then ends with a divider when the next item shown is a workspace row.
   */
  const endsBeforeRow = (entries: readonly { readonly kind: string }[], index: number): boolean =>
    settings.indentation === "none" && entries[index + 1]?.kind === "row";
  archiveWithoutAsking.current = settings.confirmArchive
    ? null
    : (reference) => {
        const record = recordsByKey.get(reference.key);
        archiveUndo.archiveLater(reference, record ? (record.title ?? record.name) : reference.key);
      };
  /** The undo bar's height while it shows, so the jump pills stack above it and the last rows scroll clear of it. */
  const [undoBarHeight, setUndoBarHeight] = useState(0);
  const bottomClearance =
    jumpPillsClearance(metrics.secondaryLineHeight) + (undoBarHeight > 0 ? undoBarHeight + UNDO_BAR_GAP : 0);
  /**
   * A row's project, for the icon that leads it outside its project's heading: the project node it belongs to in
   * the project groupings (a merged project in "Project name"), else its own project; appearance resolves as on
   * its heading, so a Sidebar++ icon set in either project grouping shows.
   */
  const rowProjectOf = (workspaceKey: string): RowProject | null => {
    const record = recordsByKey.get(workspaceKey);
    if (!record) return null;
    const homeKey = model.homeProjectOf(workspaceKey);
    const node = homeKey ? model.projects.get(homeKey) : undefined;
    const nodeKey = node?.key ?? (grouping === "projectName" ? projectNameKey(record.projectName) : record.projectKey);
    const fallbackKeys = node?.fallbackKeys ?? (grouping === "projectName" ? [record.projectKey] : [projectNameKey(record.projectName)]);
    return {
      source: { name: record.projectName, ref: projectRefs.get(node?.members[0]?.key ?? record.projectKey) ?? null },
      appearance: projectAppearance(nodeKey, fallbackKeys),
    };
  };
  /** The workspace's parent is in the same project (the same project name in "Project name" grouping). */
  const sameProjectAsParent = (workspaceKey: string): boolean => {
    const record = recordsByKey.get(workspaceKey);
    const parent = record?.parentKey ? recordsByKey.get(record.parentKey) : undefined;
    if (!record || !parent) return false;
    return grouping === "projectName"
      ? projectNameKey(record.projectName) === projectNameKey(parent.projectName)
      : record.projectKey === parent.projectKey;
  };
  /**
   * The rows of a container. `rowDrag`: how they drag (reorder with "Manual order", Pinned always; in project
   * groupings, into groups and back); null leaves them still. Children render beneath their parent, inside its
   * block, so dragging a parent moves its family.
   */
  const renderRows = (
    rows: RowContainer,
    rowDrag: RowDrag | null,
    options: { outsideProject?: boolean; indent?: number; projectIcons?: boolean } = {},
  ) => {
    const baseIndent = options.indent ?? metrics.rowIndent;
    const draggable = rowDrag !== null && (rows.reorderable || rowDrag.movable);
    const renderRow = (row: RowNode, scope: string): ReactNode => {
      const reference = refs.get(row.key);
      if (!reference) return null;
      // A group can nest children with the display preference off (and the reverse): a row in a tree is one.
      const tree: RowTree | undefined = settings.showChildWorkspaces || row.depth > 0 || row.children.length > 0
        ? {
            depth: row.depth,
            guides: row.guides,
            last: row.last,
            baseIndent,
            step: childStep,
            children:
              row.children.length > 0
                ? {
                    count: descendantCount(row),
                    collapsed: row.collapsed,
                    urgent: row.childUrgent,
                    // Set from the row's own state: in search results a parent's fold defaults by the query.
                    onToggle: () => void setCollapsed("workspaces", [row.key], !row.collapsed),
                  }
                : null,
          }
        : undefined;
      // A child of the same project as its parent reads as part of the parent's project: the plain status mark
      // and no project field, as children under a project heading show.
      const sameProject = row.depth > 0 && sameProjectAsParent(row.key);
      const content = trackRow(
        <RowIdContext.Provider value={row.rowId}>
        <WorkspaceRow
          reference={reference}
          active={activeKey === row.key}
          navigation={navigation}
          theme={theme}
          settings={settings}
          outsideProject={options.outsideProject && !sameProject}
          indent={row.depth > 0 ? baseIndent + row.depth * childStep : options.indent}
          tree={tree}
          titlePrefix={row.titlePrefix}
          hidden={model.hiddenKeys.has(row.key)}
          project={options.projectIcons && !sameProject ? rowProjectOf(row.key) : null}
          pressProps={draggable ? pressProps : undefined}
          touch={touch}
          onMenu={openWorkspaceMenu}
        />
        </RowIdContext.Provider>,
        row.rowId,
      );
      const childScope = element.children(row.rowId);
      const children =
        row.children.length > 0 && !row.collapsed ? (
          <View onLayout={draggable ? drag.onLayout(childScope, element.row(row.rowId)) : undefined}>
            {row.children.map((child) => renderRow(child, childScope))}
          </View>
        ) : null;
      if (!rowDrag || !draggable)
        return children ? (
          <View key={row.rowId}>
            {content}
            {children}
          </View>
        ) : (
          <Fragment key={row.rowId}>{content}</Fragment>
        );
      // An included row is placed like any workspace row: by the group it is placed in, if any.
      const groupId = rowDrag.auto !== undefined ? model.workspaceGroupNodeOf(row.key) : rowDrag.groupId;
      const home = groupId !== null ? model.homeProjectOf(row.key) : null;
      const item: DragItem = {
        kind: "row",
        rowId: row.rowId,
        key: row.key,
        containerId: rows.id,
        // A pinned block's children keep the project's order: they reorder with "Manual order" only.
        reorder: rows.pinsOf !== null && row.depth > 0 ? settings.manualOrder : rows.reorderable,
        ...rowDrag,
        groupId,
        auto: rowDrag.auto ?? null,
        pin: rowDrag.pin && row.depth === 0 ? { ...rowDrag.pin, manual: settings.manualOrder } : null,
        // Children reorder among their siblings only.
        scope,
        home: home && model.projects.has(home) ? element.project(home) : null,
        arranged: row.depth === 0 ? (rowDrag.arranged ?? null) : null,
        project: model.homeProjectOf(row.key),
      };
      return (
        <DragBlock
          key={row.rowId}
          drag={drag}
          lifted={drag.isDragging(item)}
          raised={drag.raised(element.row(row.rowId))}
          onLayout={drag.onLayout(element.row(row.rowId), scope)}
          theme={theme}
        >
          <DragHandle drag={drag} item={item}>
            {content}
          </DragHandle>
          {children}
        </DragBlock>
      );
    };
    return rows.rows.map((row) => renderRow(row, rowDrag?.scope ?? ""));
  };
  /**
   * The workspaces a group includes automatically, after its arranged entries. They reorder among themselves with
   * "Manual order" (below the divider) unless the group has a predefined order (`GroupInclude.order`); dragged above
   * it, or to another group, they are placed there like any workspace row. A virtual group's heading only reorders.
   */
  const renderGroupAuto = (node: GroupNode, parent: string, inset: number) => {
    const auto = node.auto;
    if (!auto || auto.keys.length === 0) return null;
    const groupId = node.id;
    const scope = element.autoRows(groupId);
    // A project group's rows are inside their project's heading: they read as project rows.
    const outside = node.projectKey === null;
    const plain = renderRows(
      auto.rows,
      { scope, container: scope, movable: projectGrouping, groupId: null, auto: groupId },
      { outsideProject: outside, indent: HEADING_INSET + inset, projectIcons: outside },
    );
    const plainOf = new Map(auto.rows.rows.map((row, index) => [row.key, plain[index]]));
    /** A virtual group: a heading that folds, then its rows; with "Manual order" it moves among the plain rows. */
    const renderVirtualGroup = (group: VirtualGroupNode) => {
      const rowId = rowIdOf(auto.rows.id, group.token);
      const reorderable = auto.rows.reorderable;
      const item: DragItem = {
        kind: "row",
        rowId,
        key: group.token,
        containerId: auto.rows.id,
        scope,
        container: scope,
        reorder: reorderable,
        movable: false,
        groupId,
        auto: groupId,
        home: null,
        arranged: null,
        pin: null,
        project: null,
      };
      const rowsScope = element.virtualRows(group.rows.id);
      // A project's virtual group heads its rows as their project heading does: they read as inside it.
      const projectBucket = isProjectBucket(group.key);
      const bucketProject = projectBucket && group.rows.keys.length > 0 ? rowProjectOf(group.rows.keys[0]) : null;
      const rowsOutside = outside && !projectBucket;
      const header = (
        <SectionHeader
          title={group.name}
          indicator={null}
          project={bucketProject}
          icon={virtualGroupIcon(node.group.include.groupBy, group.key)}
          status={group.collapsed ? group.urgent : null}
          statusCounts={byStatus ? group.statusCounts : null}
          collapsed={group.collapsed}
          count={group.rows.keys.length}
          onToggle={() => void toggle("sections", group.collapseId)}
          onMenu={(anchor) => {
            setMenuAnchor(anchor);
            setSectionMenu({ kind: "virtual", collapseId: group.collapseId, title: group.name, keys: group.rows.keys });
          }}
          menuOpen={sectionMenu?.collapseId === group.collapseId}
          menuLabel={t("a11y.groupActions", { name: group.name })}
          pressProps={reorderable ? pressProps : undefined}
          check={headingCheck(group.rows.keys, group.name, group.collapseId)}
          modifierSelect={modifierSelectOf(group.rows.keys, group.collapseId)}
          touch={touch}
          iconFold={settings.iconInsteadOfChevron}
          inset={inset}
          small
          theme={theme}
          fontSize={metrics.primaryFontSize}
          lineHeight={metrics.primaryLineHeight}
        />
      );
      const body = group.collapsed ? null : (
        <View onLayout={drag.onLayout(rowsScope, element.row(rowId))} style={{ paddingBottom: 4 }}>
          {renderRows(
            group.rows,
            { scope: rowsScope, container: rowsScope, movable: projectGrouping, groupId: null, auto: groupId },
            { outsideProject: rowsOutside, indent: metrics.rowIndent + inset, projectIcons: rowsOutside },
          )}
          {group.rows.hidden > 0 ? (
            <ShowMoreRow
              count={group.rows.hidden}
              onPress={() => reveal.revealSection(group.rows.id)}
              inset={inset}
              theme={theme}
              metrics={metrics}
            />
          ) : null}
        </View>
      );
      return (
        <DragBlock
          key={rowId}
          drag={drag}
          lifted={drag.isDragging(item)}
          raised={drag.raised(element.row(rowId))}
          onLayout={drag.onLayout(element.row(rowId), scope)}
          theme={theme}
        >
          {reorderable ? (
            <DragHandle drag={drag} item={item}>
              {header}
            </DragHandle>
          ) : (
            header
          )}
          {body}
        </DragBlock>
      );
    };
    return (
      <View onLayout={drag.onLayout(scope, parent)}>
        {auto.entries.map((entry) => (entry.kind === "row" ? plainOf.get(entry.row.key) : renderVirtualGroup(entry.group)))}
        {auto.rows.hidden > 0 ? (
          <ShowMoreRow
            count={auto.rows.hidden}
            onPress={() => reveal.revealSection(auto.rows.id)}
            inset={inset}
            theme={theme}
            metrics={metrics}
          />
        ) : null}
      </View>
    );
  };
  /** The group or subgroup shows something in its body. */
  const hasContent = (node: GroupNode) =>
    node.entries.length > 0 || node.rows.keys.length > 0 || (node.auto?.keys.length ?? 0) > 0;
  /**
   * A group's or subgroup's body content: its arranged entries (its own rows, subgroups and projects, in their
   * arranged order), "Show more" for its capped rows, then the workspaces it includes automatically. `inset`: the
   * content's nesting shift, applied by each row and heading to its own content, so their hover and selected
   * fills span the full width.
   */
  const renderGroupBody = (node: GroupNode, body: string, inset: number) => {
    const groupId = node.id;
    const rows = node.rows;
    // A project group's rows are inside their project's heading: they read as project rows.
    const outside = node.projectKey === null;
    const rendered = renderRows(
      rows,
      { scope: body, container: body, movable: true, groupId, arranged: groupId },
      // The status dot lines up with the chevrons of the group's projects.
      { outsideProject: outside, indent: HEADING_INSET + inset, projectIcons: outside },
    );
    const rowOf = new Map(rows.rows.map((row, index) => [row.key, rendered[index]]));
    return (
      <>
        {node.entries.map((entry, index) =>
          entry.kind === "row"
            ? rowOf.get(entry.row.key)
            : entry.kind === "group"
              ? renderSubgroup(entry.group, groupId, index, inset, endsBeforeRow(node.entries, index))
              : renderProject(entry.project, index, groupId, inset),
        )}
        {rows.hidden > 0 ? (
          <ShowMoreRow
            key="more"
            count={rows.hidden}
            onPress={() => reveal.revealSection(rows.id)}
            inset={inset}
            theme={theme}
            metrics={metrics}
          />
        ) : null}
        {(node.entries.length > 0 || rows.hidden > 0) && (node.auto?.keys.length ?? 0) > 0 ? (
          <AutoDivider key="autoDivider" inset={inset} theme={theme} />
        ) : null}
        {renderGroupAuto(node, body, inset)}
      </>
    );
  };
  const renderProject = (project: ProjectNode, index: number, groupId: string | null, inset = 0) => {
    const key = project.key;
    const title = project.title;
    const collapsed = project.collapsed;
    const rows = project.rows;
    const pins = project.pins;
    const count = project.count;
    /**
     * Top is the row nearest the project name: the first pinned one, else the first one the section shows, or the
     * raw first when the age cap hides them all.
     */
    const topKey = pins.rows[0]?.key ?? rows.rows[0]?.key ?? rows.keys[0] ?? null;
    const topRef = topKey ? (refs.get(topKey) ?? null) : null;
    const onOpenTop = topRef
      ? () => {
          navigation.openWorkspace(topRef);
          // Always unfold: opening a row inside a folded project would hide what just opened.
          if (collapsed) void viewCollapse.expand({ projects: [key] });
        }
      : null;
    const item: DragItem = { kind: "project", key, groupId };
    const menuTarget = menuTargetOf(project);
    /** New workspace: straight into Paseo's flow, which has its own host choice (see `newWorkspaceRefOf`). */
    const newWorkspaceRef = menuTarget.newWorkspaceRef;
    const onNewWorkspace = newWorkspaceRef ? () => navigation.openProject(newWorkspaceRef) : null;
    const header = (
      <ProjectHeader
        title={title}
        appearance={projectAppearance(key, project.fallbackKeys)}
        projectIcon={{ name: title, ref: menuTarget.members.find((member) => member.ref)?.ref ?? null }}
        hostTag={model.multiHost ? { ...hostAppearance(project.hostId), label: hostLabel(project.hostId) } : null}
        collapsed={collapsed}
        count={count}
        status={collapsed ? project.urgent : null}
        statusCounts={byStatus ? project.statusCounts : null}
        onToggle={() => void toggle("projects", key)}
        openTopMode={settings.openTopWorkspaceOn}
        onOpenTop={onOpenTop}
        onNewWorkspace={onNewWorkspace}
        onMenu={(anchor) => {
          setMenuAnchor(anchor);
          setProjectMenu(menuTarget);
        }}
        menuOpen={projectMenu?.key === key}
        onEdit={() => setEditingAppearance({ kind: "project", project: { key, title, fallbackKeys: project.fallbackKeys } })}
        pressProps={pressProps}
        check={headingCheck(projectKeysOf(project), title, project.key)}
        modifierSelect={modifierSelectOf(projectKeysOf(project), project.key)}
        touch={touch}
        iconFold={settings.iconInsteadOfChevron}
        inset={inset}
        theme={theme}
        fontSize={metrics.primaryFontSize}
        lineHeight={metrics.primaryLineHeight}
      />
    );
    // Pinned rows and project groups on top, then (below a divider, when both show) the others; see
    // `shared/project-pins.ts`.
    const pinsScope = element.projectPins(key);
    const restScope = element.project(key);
    /** A block's items: its rows (rendered together, for their drag order) and its project groups, in display order. */
    const renderItems = (entries: readonly ProjectEntry[], container: RowContainer, scope: string, pinned: boolean) => {
      const rendered = renderRows(
        container,
        { scope, container: element.project(key), movable: projectGrouping, groupId: null, pin: { project: key, pinned } },
        { indent: metrics.rowIndent + inset },
      );
      const rowOf = new Map(container.rows.map((row, index) => [row.key, rendered[index]]));
      return entries.map((entry, index) =>
        entry.kind === "row"
          ? rowOf.get(entry.row.key)
          : renderProjectGroup(project, entry.group, scope, endsBeforeRow(entries, index), inset),
      );
    };
    const restShows = project.entries.length > 0 || rows.hidden > 0;
    const body = collapsed ? null : count === 0 && project.groups.length === 0 ? (
      onNewWorkspace ? (
        <NewWorkspaceRow onPress={onNewWorkspace} inset={inset} theme={theme} metrics={metrics} />
      ) : null
    ) : (
      <>
        {project.pinEntries.length > 0 ? (
          <View onLayout={drag.onLayout(pinsScope, element.project(key))}>
            {renderItems(project.pinEntries, pins, pinsScope, true)}
            {restShows ? (
              // From the rows' leading inset, as a group's divider starts at its content's.
              <AutoDivider inset={metrics.rowIndent - HEADING_INSET + inset} theme={theme} />
            ) : null}
          </View>
        ) : null}
        {renderItems(project.entries, rows, restScope, false)}
        {rows.hidden > 0 ? (
          <ShowMoreRow
            count={rows.hidden}
            onPress={() => reveal.revealSection(rows.id)}
            inset={inset}
            theme={theme}
            metrics={metrics}
          />
        ) : null}
      </>
    );
    // Stuck headings sit at a different screen position than their measured layout slot, so drop
    // targets under them would be off. A drag turns sticking off for the whole list.
    const sticky = drag.dragging ? undefined : stickyStyle(groupId ? groupHeadingHeight : 0, surface, STICKY_PROJECT_Z);
    return (
      <DragBlock
        key={`project:${key}`}
        drag={drag}
        lifted={drag.isDragging(item)}
        raised={drag.raised(element.project(key))}
        onLayout={drag.onLayout(element.project(key), drag.entryParent(groupId))}
        theme={theme}
      >
        <DragHandle drag={drag} item={item} style={drag.isDragging(item) ? undefined : sticky}>
          {header}
        </DragHandle>
        {body}
      </DragBlock>
    );
  };
  /**
   * A project group among its project's rows (`scope`: the project's pinned block or rest, whose rows it orders
   * among): a nested group heading lined up with the project's rows (⋮ menu, double click edits), then its body as a
   * group's, one step further in; its rows read as the project's rows.
   */
  const renderProjectGroup = (project: ProjectNode, node: GroupNode, scope: string, endDivider = false, projectInset = 0) => {
    const group = node.group;
    const collapsed = node.collapsed;
    const block = projectGroupBlock(project, node);
    const inset = projectGroupInset(project);
    const body = element.subgroupBody(node.id);
    // It moves like a project's row: among the pins and the rest of its project, never out of it.
    const item: DragItem = {
      kind: "projectGroup",
      id: node.id,
      block,
      project: project.key,
      pinned: node.pinned,
      manual: settings.manualOrder,
    };
    return (
      <DragBlock
        key={`projectGroup:${node.id}`}
        drag={drag}
        lifted={drag.isDragging(item)}
        raised={drag.raised(block)}
        onLayout={drag.onLayout(block, scope)}
        theme={theme}
      >
        <DragHandle drag={drag} item={item}>
          <GroupHeader
            group={group}
            collapsed={collapsed}
            count={node.count}
            status={collapsed ? node.urgent : null}
            statusCounts={byStatus ? node.statusCounts : null}
            onToggle={() => void toggle("groups", group.id)}
            onMenu={(anchor) => {
              setMenuAnchor(anchor);
              setGroupMenuId(node.id);
            }}
            menuOpen={groupMenuId === node.id}
            onEdit={() => editGroup(node)}
            pressProps={pressProps}
            check={headingCheck(groupKeysOf(node), group.name, node.id)}
            modifierSelect={modifierSelectOf(groupKeysOf(node), node.id)}
            touch={touch}
            iconFold={settings.iconInsteadOfChevron}
            inset={inset}
            small
            theme={theme}
            fontSize={metrics.primaryFontSize}
            lineHeight={metrics.primaryLineHeight}
          />
        </DragHandle>
        {collapsed ? null : hasContent(node) ? (
          <View onLayout={drag.onLayout(body, block)}>{renderGroupBody(node, body, inset + nestIndent)}</View>
        ) : (
          emptyGroup(node, inset)
        )}
        {endDivider && !collapsed ? <AutoDivider inset={metrics.rowIndent - HEADING_INSET + projectInset} theme={theme} /> : null}
      </DragBlock>
    );
  };
  /** Dashed placeholder for a group or subgroup with nothing to show; `inset`: its heading's nesting shift. */
  const emptyGroup = (node: GroupNode, inset: number) => (
    <View
      style={{
        minHeight: metrics.rowMinHeight,
        marginLeft: metrics.rowIndent + inset,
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
        {node.auto ? t("empty.noMatches") : node.projectKey ? t("empty.projectGroup") : t("empty.group")}
      </Text>
    </View>
  );
  /** A subgroup inside its group body: heading (draggable among its siblings, not sticky yet), then its projects. */
  const renderSubgroup = (node: GroupNode, parentId: string, index: number, inset: number, endDivider = false) => {
    const subgroup = node.group;
    const collapsed = node.collapsed;
    const item: DragItem = { kind: "subgroup", id: subgroup.id, parentId };
    return (
      <DragBlock
        key={`subgroup:${subgroup.id}`}
        drag={drag}
        lifted={drag.isDragging(item)}
        raised={drag.raised(element.subgroup(subgroup.id))}
        onLayout={drag.onLayout(element.subgroup(subgroup.id), element.groupBody(parentId))}
        theme={theme}
      >
        <DragHandle drag={drag} item={item}>
          <GroupHeader
            group={subgroup}
            collapsed={collapsed}
            count={node.count}
            status={collapsed ? node.urgent : null}
            statusCounts={byStatus ? node.statusCounts : null}
            onToggle={() => void toggle("groups", subgroup.id)}
            onMenu={(anchor) => {
              setMenuAnchor(anchor);
              setGroupMenuId(subgroup.id);
            }}
            menuOpen={groupMenuId === subgroup.id}
            onEdit={() => editGroup(node)}
            pressProps={pressProps}
            check={headingCheck(groupKeysOf(node), subgroup.name, node.id)}
            modifierSelect={modifierSelectOf(groupKeysOf(node), node.id)}
            touch={touch}
            iconFold={settings.iconInsteadOfChevron}
            inset={inset}
            small
            theme={theme}
            fontSize={metrics.primaryFontSize}
            lineHeight={metrics.primaryLineHeight}
          />
        </DragHandle>
        {collapsed ? null : hasContent(node) ? (
          <View onLayout={drag.onLayout(element.subgroupBody(subgroup.id), element.subgroup(subgroup.id))}>
            {renderGroupBody(node, element.subgroupBody(subgroup.id), inset + nestIndent)}
          </View>
        ) : (
          emptyGroup(node, inset)
        )}
        {endDivider && !collapsed ? <AutoDivider inset={inset} theme={theme} /> : null}
      </DragBlock>
    );
  };
  const renderGroupSection = (node: GroupNode) => {
    const group = node.group;
    const collapsed = node.collapsed;
    const item: DragItem = { kind: "group", id: group.id, parent: subgroupsOf(groupsDoc, group.id).length > 0 };
    return (
      <DragBlock
        key={`group:${group.id}`}
        drag={drag}
        lifted={drag.isDragging(item)}
        raised={drag.raised(element.group(group.id))}
        onLayout={drag.onLayout(element.group(group.id), null)}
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
            count={node.count}
            status={collapsed ? node.urgent : null}
            statusCounts={byStatus ? node.statusCounts : null}
            onToggle={() => void toggle("groups", group.id)}
            onMenu={(anchor) => {
              setMenuAnchor(anchor);
              setGroupMenuId(group.id);
            }}
            menuOpen={groupMenuId === group.id}
            onEdit={() => editGroup(node)}
            pressProps={pressProps}
            check={headingCheck(groupKeysOf(node), group.name, node.id)}
            modifierSelect={modifierSelectOf(groupKeysOf(node), node.id)}
            touch={touch}
            iconFold={settings.iconInsteadOfChevron}
            theme={theme}
            fontSize={metrics.primaryFontSize}
            lineHeight={metrics.primaryLineHeight}
          />
        </DragHandle>
        {collapsed ? null : hasContent(node) ? (
          // Shift nested rows, subgroups and projects so their chevron lines up with the group icon.
          <View onLayout={drag.onLayout(element.groupBody(group.id), element.group(group.id))}>
            {renderGroupBody(node, element.groupBody(group.id), nestIndent)}
          </View>
        ) : (
          emptyGroup(node, 0)
        )}
      </DragBlock>
    );
  };
  const menuGroupNode = groupMenuId ? model.groupNodes.get(groupMenuId) : undefined;
  const paseo = usePaseo();
  /**
   * "Mark all as read" of a heading's menu: marks every unread (or failed) workspace among `keys` read, however
   * deep under the heading. Null when none is unread, or when the app's workspace handle cannot mark (stock Paseo).
   */
  /**
   * "Mark all as read" of a parent workspace's menu: the workspace and every child workspace under it, however
   * deep, wherever they show (children detached from it by a group's "parent" exclusion left out). Null unless one of its children is unread or failed.
   */
  const markFamilyRead = (key: string): (() => Promise<boolean>) | null => {
    const childrenOf = new Map<string, string[]>();
    // A child a group took out of its parent's tree ("parent" exclusion) no longer shows under it.
    for (const record of source.records)
      if (record.parentKey && !model.detachedFromParent.has(record.key))
        childrenOf.set(record.parentKey, [...(childrenOf.get(record.parentKey) ?? []), record.key]);
    const descendants: string[] = [];
    const seen = new Set([key]);
    for (let queue = childrenOf.get(key) ?? []; queue.length > 0; ) {
      const next: string[] = [];
      for (const child of queue) {
        if (seen.has(child)) continue;
        seen.add(child);
        descendants.push(child);
        next.push(...(childrenOf.get(child) ?? []));
      }
      queue = next;
    }
    const unread = (entry: string) => {
      const indicator = recordsByKey.get(entry)?.indicator;
      return indicator === "attention" || indicator === "failed";
    };
    return descendants.some(unread) ? markAllRead([key, ...descendants]) : null;
  };
  const markAllRead = (keys: readonly string[]): (() => Promise<boolean>) | null => {
    const unread = [...new Set(keys)].flatMap((key) => {
      const indicator = recordsByKey.get(key)?.indicator;
      const reference = source.refs.get(key);
      return reference && (indicator === "attention" || indicator === "failed") ? [reference] : [];
    });
    if (unread.length === 0) return null;
    const marks = unread.map((reference) => {
      try {
        return workspaceReadMarks(paseo.workspaces.ref(reference));
      } catch {
        // An offline host has no handle.
        return null;
      }
    });
    if (marks.every((mark) => mark === null)) return null;
    return async () => {
      const results = await Promise.allSettled(marks.map((mark) => mark?.markRead()));
      const failed = results.find((result): result is PromiseRejectedResult => result.status === "rejected");
      if (failed) toast.error(failed.reason instanceof Error ? failed.reason.message : String(failed.reason));
      return !failed;
    };
  };
  /**
   * The group menu's one-time sort (see `shared/one-time-sort.ts`): the group's arrangement in one save of the
   * groups document, its included workspaces' lists in one save of the workspace order.
   */
  const sortGroup = async (node: GroupNode, key: OneTimeSort): Promise<boolean> => {
    const plan = planGroupSort(
      {
        model,
        records: new Map(source.records.map((record) => [record.key, record])),
        showChildren: settings.showChildWorkspaces,
        groupName: (id) => groupsDoc.groups.find((group) => group.id === id)?.name ?? id,
      },
      node,
      key,
    );
    const saves: Promise<boolean>[] = [];
    if (plan.arrangement) saves.push(arrange(grouping as ArrangedGrouping, node.group.id, plan.arrangement));
    if (Object.keys(plan.orders).length > 0) saves.push(setOrders(plan.orders));
    const results = await Promise.all(saves);
    return results.every(Boolean);
  };
  const menuGroup = menuGroupNode?.group ?? groupsDoc.groups.find((group) => group.id === groupMenuId) ?? null;
  const menuGroupParent = menuGroup ? parentOf(groupsDoc, menuGroup) : null;
  /** The project of a project group whose menu is open. */
  const menuGroupProject = menuGroupNode?.projectKey ? model.projects.get(menuGroupNode.projectKey) : undefined;
  /** Pins a project group to the project it shows under (at the end of its pinned block), or unpins it. */
  const pinProjectGroup = (node: GroupNode, pinned: boolean): Promise<boolean> => {
    const project = node.projectKey ? model.projects.get(node.projectKey) : undefined;
    if (!project) return Promise.resolve(false);
    if (node.pinned === pinned) return Promise.resolve(true);
    const token = projectGroupToken(node.group.id);
    const list = model.projectPinsOf(project.key);
    return setProjectPins(project.key, project.fallbackKeys, pinned ? withPin(list, token) : withoutPin(list, token), isGone);
  };
  /** The project groups a workspace can be placed in: its own project's, titled "<project> / <group>". */
  const projectGroupChoices = (workspaceKey: string) => {
    const record = recordsByKey.get(workspaceKey);
    return record
      ? groupsDoc.groups
          .filter((group) => isProjectGroup(group) && ownsWorkspace(group, record))
          .map((group) => ({ group, title: `${record.projectName} / ${group.name}` }))
      : [];
  };
  const menuGroupProjects = menuGroupNode
    ? menuGroupParent
      ? menuGroupNode.projects.map((project) => project.key)
      : [...menuGroupNode.allProjectKeys]
    : [];
  const pinned = model.pinned;
  /** The selected workspaces the host lists, in list order (gone ones drop out of the selection, see above). */
  const selectedEntries = useMemo(
    () =>
      selection
        ? source.records.flatMap((record) => {
            const reference = source.refs.get(record.key);
            return reference && selection.has(record.key) ? [{ record, reference }] : [];
          })
        : [],
    [selection, source.records, source.refs],
  );
  /** Selection mode's Move: the groups, and the project groups when every selected workspace is of one project. */
  const selectionMove = (() => {
    if (!selecting || !projectGrouping) return null;
    const places = selectedEntries.map(({ record }) => model.workspaceGroupOf(record.key));
    const current = places.length > 0 && places.every((place) => place === places[0]) ? places[0] : undefined;
    const first = selectedEntries[0]?.record;
    const projectGroups = first
      ? groupsDoc.groups
          .filter((group) => isProjectGroup(group) && selectedEntries.every(({ record }) => ownsWorkspace(group, record)))
          .map((group) => ({ group, title: `${first.projectName} / ${group.name}` }))
      : [];
    return {
      current,
      anyPlaced: places.some((place) => place !== null),
      projectGroups,
      onMove: async (groupId: string | null) => {
        const moves = selectedEntries
          .filter(({ record }) => groupId === null || canPlace(record.key, groupId))
          .map(({ record }) => ({ workspaceKey: record.key, groupId, inherited: model.inheritedGroupOf(record.key) }));
        const ok = moves.length > 0 && (await moveWorkspaces(moves, isGone));
        if (!ok) toast.error(t("commands.moveFailed"));
        return ok;
      },
    };
  })();
  return (
    <WorkspaceDescriptorFeed hosts={hosts} store={descriptors}>
      <LabelColorContext.Provider value={labelColors}>
      <View style={{ flex: 1 }}>
        <ViewOptionsHeader
          theme={theme}
          settings={storedSettings}
          filters={filters}
          filterOptions={filterOptions}
          onNewGroup={() => newGroup()}
          search={settings.showSearchField ? <SearchBox value={query} onChange={setQuery} theme={theme} /> : null}
          rightInset={scrollbarGutter}
          collapseByDefault={collapse.collapsedByDefault}
          onCollapseByDefaultChange={(value) => {
            reveal.resetAll();
            void collapse.setDefaultCollapsed(value);
          }}
          allCollapsed={model.allCollapsed}
          // Search results have no sections to fold.
          canCollapseAll={!searching}
          onSetAllCollapsed={(value) => {
            reveal.resetAll();
            void collapseControls.setAllCollapsed(model.shownTargets, value);
          }}
        />
        <HostAppearanceContext.Provider value={hostAppearance}>
        <RowSurfaceContext.Provider value={surface}>
        <RowMenuContext.Provider value={rowMenus}>
        <RowSelectionContext.Provider value={rowSelection}>
        <AgentTitlesContext.Provider value={source.agentTitles}>
        <ModifierSelectContext.Provider value={stableSelectByModifier}>
          <View ref={viewportRef} collapsable={false} style={{ flex: 1 }}>
            <ScrollView
              ref={drag.scrollRef}
              style={{ flex: 1 }}
              // Always there, pills shown or not, so the list does not jump when they appear. Padding sits
              // after the last row, so rows keep their content offsets (drag geometry and jump measurement).
              // The undo bar adds its height while it shows.
              contentContainerStyle={{ paddingBottom: bottomClearance }}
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
              {model.empty ? (
                <FilterEmptyState
                  onClear={() => {
                    setQuery("");
                    if (filtersActive) void clearFilters();
                  }}
                  theme={theme}
                />
              ) : null}
              {pinned ? (
                <View
                  onLayout={drag.onLayout(element.pinnedSection, null)}
                  style={drag.raised(element.pinnedSection) ? { paddingBottom: 4, zIndex: 10 } : { paddingBottom: 4 }}
                >
                  <View style={drag.dragging ? undefined : stickyStyle(0, surface, STICKY_SECTION_Z)}>
                    <PinnedHeader
                      appearance={pinnedAppearance}
                      collapsed={pinnedCollapsed}
                      count={pinned.rows.keys.length}
                      statusCounts={byStatus ? pinned.statusCounts : null}
                      onToggle={() => void togglePinned()}
                      onMenu={(anchor) => {
                        // Touch: the editor is the menu's only action, so the ⋮ opens it directly.
                        if (touch) return setEditingAppearance({ kind: "pinned" });
                        setMenuAnchor(anchor);
                        setPinnedMenuOpen(true);
                      }}
                      menuOpen={pinnedMenuOpen}
                      check={headingCheck(pinned.rows.keys, t("pinned.title"), PINNED_CONTAINER)}
                      modifierSelect={modifierSelectOf(pinned.rows.keys, PINNED_CONTAINER)}
                      touch={touch}
                      iconFold={settings.iconInsteadOfChevron}
                      theme={theme}
                      fontSize={metrics.primaryFontSize}
                      lineHeight={metrics.primaryLineHeight}
                    />
                  </View>
                  {pinnedCollapsed ? null : (
                    <View onLayout={drag.onLayout(element.pinnedList, element.pinnedSection)}>
                      {renderRows(
                        pinned.rows,
                        // In project groupings a pinned row can also be placed in a group (it stays pinned).
                        { scope: element.pinnedList, container: element.pinnedList, movable: projectGrouping, groupId: null },
                        {
                        outsideProject: true,
                        projectIcons: true,
                        // Lines up with the chevrons of projects nested under a group.
                        indent: HEADING_INSET + nestIndent,
                        },
                      )}
                    </View>
                  )}
                </View>
              ) : null}
              {model.searchResults ? (
                // Search results: one flat list, no headings; rows lead with their project icon.
                <View style={{ paddingTop: 4 }}>
                  {renderRows(model.searchResults, null, { outsideProject: true, projectIcons: true, indent: HEADING_INSET })}
                </View>
              ) : null}
              {/* Project groupings: groups and ungrouped projects, in their arranged order. */}
              {model.entries.map((entry, index) =>
                entry.kind === "group"
                  ? renderGroupSection(entry.group)
                  : entry.kind === "project"
                    ? renderProject(entry.project, index, null)
                    : null,
              )}
              {model.sections.map((section) => {
                const collapsed = section.collapsed;
                const rows = section.rows;
                const title = section.indicator
                  ? t(STATUS_TITLES[section.indicator])
                  : (section.label ?? t("common.unlabelled"));
                return (
                  <View key={section.key}>
                    <View style={drag.dragging ? undefined : stickyStyle(0, surface, STICKY_SECTION_Z)}>
                      <SectionHeader
                        title={title}
                        indicator={section.indicator}
                        label={section.label}
                        collapsed={collapsed}
                        count={rows.keys.length}
                        statusCounts={byStatus ? section.statusCounts : null}
                        onToggle={() => void toggle("sections", section.key)}
                        onMenu={(anchor) => {
                          setMenuAnchor(anchor);
                          setSectionMenu({ kind: "section", collapseId: section.key, title, keys: rows.keys });
                        }}
                        menuOpen={sectionMenu?.collapseId === section.key}
                        menuLabel={t("a11y.sectionActions", { name: title })}
                        check={headingCheck(rows.keys, title, section.key)}
                        modifierSelect={modifierSelectOf(rows.keys, section.key)}
                        touch={touch}
                        iconFold={settings.iconInsteadOfChevron}
                        theme={theme}
                        fontSize={metrics.primaryFontSize}
                        lineHeight={metrics.primaryLineHeight}
                      />
                    </View>
                    {collapsed ? null : (
                      <>
                        {renderRows(rows, null, { projectIcons: true })}
                        {rows.hidden > 0 ? (
                          <ShowMoreRow
                            count={rows.hidden}
                            onPress={() => reveal.revealSection(rows.id)}
                            theme={theme}
                            metrics={metrics}
                          />
                        ) : null}
                      </>
                    )}
                  </View>
                );
              })}
              <DropIndicator drag={drag} theme={theme} />
            </ScrollView>
            {showActiveJump || showLatestJump ? (
              <JumpPills
                actions={[
                  ...(showActiveJump && activePlacement
                    ? [
                        {
                          id: "active",
                          label: t("jump.label"),
                          accessibilityLabel: t("jump.a11y"),
                          direction: activePlacement.collapsed ? null : jump.offscreen,
                          onPress: () => jumpTo(jump, activePlacement.collapsed),
                        },
                      ]
                    : []),
                  ...(showLatestJump && latestPlacement
                    ? [
                        {
                          id: "latest",
                          label: t("jump.latestLabel"),
                          accessibilityLabel: t("jump.latestA11y"),
                          direction: latestPlacement.collapsed || latestPlacement.cappedBy ? null : latestJump.offscreen,
                          onPress: () => jumpTo(latestJump, latestPlacement.collapsed, latestPlacement.cappedBy),
                        },
                      ]
                    : []),
                ]}
                theme={theme}
                fontSize={metrics.secondaryFontSize}
                lineHeight={metrics.secondaryLineHeight}
                lift={undoBarHeight > 0 ? undoBarHeight + UNDO_BAR_GAP : 0}
              />
            ) : null}
            <UndoArchiveBar
              archives={archiveUndo}
              theme={theme}
              fontSize={metrics.primaryFontSize}
              lineHeight={metrics.primaryLineHeight}
              onHeight={setUndoBarHeight}
            />
          </View>
          {selecting ? (
            // Docked under the list rather than floating over it: the list (and the undo bar and jump pills at its
            // bottom) ends above it, so it never covers the last rows.
            <SelectionPanel
              selected={selectedEntries}
              records={source.records}
              confirmArchive={settings.confirmArchive}
              archiveLater={archiveUndo.archiveLater}
              move={selectionMove}
              hiddenKeys={model.hiddenKeys}
              onHide={(keys) => setHidden(keys, true, isGone)}
              hostLabel={hostLabel}
              pullRequestOf={(record) => {
                const pr = descriptors.get(descriptorKey(record.hostId, record.id))?.githubRuntime?.pullRequest;
                return pr ? { number: pr.number ?? null, url: pr.url || null } : null;
              }}
              onDeselect={deselect}
              onExit={exitSelection}
              touch={touch}
              theme={theme}
              fontSize={metrics.primaryFontSize}
              lineHeight={metrics.primaryLineHeight}
            />
          ) : null}
        </ModifierSelectContext.Provider>
        </AgentTitlesContext.Provider>
        </RowSelectionContext.Provider>
        </RowMenuContext.Provider>
        </RowSurfaceContext.Provider>
        </HostAppearanceContext.Provider>
        <GroupEditorModal
          open={editing !== undefined}
          group={editing ?? null}
          parentId={newGroupParentId}
          project={editingProject}
          includeChoices={includeChoices}
          touch={touch}
          onClose={() => setEditing(undefined)}
          theme={theme}
        />
        <GroupMenu
          group={menuGroup}
          parent={menuGroupParent}
          subgroupCount={menuGroup && !menuGroupParent ? subgroupsOf(groupsDoc, menuGroup.id).length : 0}
          projectKeys={menuGroupProjects}
          projectGroup={
            menuGroupNode && menuGroupProject
              ? {
                  projectTitle: menuGroupProject.title,
                  pinned: menuGroupNode.pinned,
                  onPin: (pinned) => pinProjectGroup(menuGroupNode, pinned),
                }
              : null
          }
          collapse={collapseControls}
          onSort={projectGrouping && settings.manualOrder && menuGroupNode ? (key) => sortGroup(menuGroupNode, key) : null}
          onMarkRead={menuGroupNode ? markAllRead(groupKeysOf(menuGroupNode)) : null}
          onSelect={menuGroupNode ? () => enterSelection(groupKeysOf(menuGroupNode)) : null}
          anchor={menuAnchor}
          touch={touch}
          onEdit={(group) => {
            setGroupMenuId(null);
            if (menuGroupNode) editGroup(menuGroupNode);
            else setEditing(group);
          }}
          onNewSubgroup={(group) => {
            setGroupMenuId(null);
            newGroup(group.id);
          }}
          onMove={moveGroupTo}
          onClose={() => setGroupMenuId(null)}
          theme={theme}
        />
        <ProjectMenu
          project={projectMenu}
          anchor={menuAnchor}
          touch={touch}
          onNewWorkspace={(reference) => navigation.openProject(reference)}
          onMarkRead={(() => {
            const node = projectMenu ? model.projects.get(projectMenu.key) : undefined;
            return node ? markAllRead(projectKeysOf(node)) : null;
          })()}
          onSelect={(() => {
            const node = projectMenu ? model.projects.get(projectMenu.key) : undefined;
            return node ? () => enterSelection(projectKeysOf(node)) : null;
          })()}
          onEdit={(target) => {
            setProjectMenu(null);
            setEditingAppearance({ kind: "project", project: target });
          }}
          onNewGroup={() => {
            setProjectMenu(null);
            newGroup();
          }}
          onNewProjectGroup={(target) => {
            setProjectMenu(null);
            const project = model.projects.get(target.key);
            newGroup(null, project ? editorProjectOf(project) : { key: target.key, title: target.title, hosts: target.members.length > 1 });
          }}
          onArchiveMany={(target) => {
            // The sheet lists the project's workspaces: those waiting out the undo bar go to the host first, so it
            // does not offer them again.
            archiveUndo.commitAll();
            setArchiveBack(projectMenu);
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
          {pinned ? (
            <MenuItem
              label={t("selection.selectPinned")}
              icon="SquareCheck"
              onPress={() => enterSelection(pinned.rows.keys)}
              theme={theme}
            />
          ) : null}
        </ActionMenu>
        <SectionMenu
          target={sectionMenu}
          collapsed={sectionMenu ? isCollapsed("sections", sectionMenu.collapseId) : false}
          onToggle={() => (sectionMenu ? toggle("sections", sectionMenu.collapseId) : Promise.resolve(false))}
          onMarkRead={sectionMenu ? markAllRead(sectionMenu.keys) : null}
          onSelect={() => (sectionMenu ? enterSelection(sectionMenu.keys) : undefined)}
          anchor={menuAnchor}
          touch={touch}
          onClose={() => setSectionMenu(null)}
          theme={theme}
        />
        <BulkArchiveModal
          project={archivingMany}
          activeKey={activeKey}
          includeBackground={settings.showBackground}
          onBack={() => {
            setArchivingMany(null);
            if (archiveBack) setProjectMenu(archiveBack);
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
            editingAppearance?.kind === "project"
              ? projectAppearance(editingAppearance.project.key, editingAppearance.project.fallbackKeys)
              : pinnedAppearance
          }
          ready={appearanceState.status === "ready"}
          saveError={appearanceState.saveError}
          note={editingAppearance?.kind === "project" ? t("editor.projectNote") : undefined}
          onSave={(next) =>
            editingAppearance?.kind === "project"
              ? setProjectAppearance(editingAppearance.project.key, next, editingAppearance.project.fallbackKeys)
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
          placement={
            menuFor && projectGrouping ? { groupId: model.workspaceGroupOf(menuFor.reference.key) } : null
          }
          onPlace={(groupId) => (menuFor ? placeWorkspace(menuFor.reference.key, groupId) : Promise.resolve(false))}
          projectGroups={menuFor && projectGrouping ? projectGroupChoices(menuFor.reference.key) : []}
          projectPin={menuFor ? model.projectPinOf(menuFor.reference.key) : null}
          onMarkAllRead={menuFor ? markFamilyRead(menuFor.reference.key) : null}
          onSelect={menuFor ? () => enterSelection([menuFor.reference.key]) : null}
          onProjectPin={(pinned) => (menuFor ? pinToProject(menuFor.reference.key, pinned) : Promise.resolve(false))}
          hide={menuFor ? { hidden: model.hiddenKeys.has(menuFor.reference.key) } : null}
          onHide={(hidden) => (menuFor ? hideWorkspace(menuFor.reference.key, hidden) : Promise.resolve(false))}
          onArchiveNow={
            menuFor && archiveWithoutAsking.current
              ? () => archiveWithoutAsking.current?.(menuFor.reference)
              : null
          }
          onClose={closeWorkspaceMenu}
          theme={theme}
        />
      </View>
      </LabelColorContext.Provider>
    </WorkspaceDescriptorFeed>
  );
}
