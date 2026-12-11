import type { PluginTheme } from "@getpaseo/plugin";
import { useEffect, useState } from "react";
import type { Group } from "../shared/groups";
import type { OneTimeSort } from "../shared/one-time-sort";
import type { CollapseControls } from "./collapse";
import { useGroups } from "./groups";
import { useT } from "./i18n";
import { MoveGroupChoices } from "./move-project";
import { ActionMenu, type MenuAnchor, MenuConfirm, MenuError, MenuItem, MenuSeparator } from "./popover-menu";

type Page = "menu" | "move" | "sort" | "delete";

const SORT_CHOICES: readonly { key: OneTimeSort; label: "groupMenu.sortByName" | "groupMenu.sortByProject" | "groupMenu.sortByLastActivity" | "groupMenu.sortByCreated"; icon: string }[] = [
  { key: "name", label: "groupMenu.sortByName", icon: "ArrowDownAZ" },
  { key: "project", label: "groupMenu.sortByProject", icon: "Folder" },
  { key: "lastActivity", label: "groupMenu.sortByLastActivity", icon: "Clock" },
  { key: "created", label: "groupMenu.sortByCreated", icon: "CalendarPlus" },
];

/** A project group's menu context: its project, and its pin to the project. */
export interface ProjectGroupMenu {
  readonly projectTitle: string;
  readonly pinned: boolean;
  /** Pins the group to its project (at the end of the pinned block) or unpins it; resolves false when the save failed. */
  onPin(pinned: boolean): Promise<boolean>;
}

/**
 * A group's ⋮ actions. Top-level group: edit, new subgroup, move group (a page listing the other top-level groups
 * as its parent), collapse or expand all its projects (device-scoped, subgroups included), and delete with a confirm
 * page. Subgroup: edit, move group (a page: Top level and the other top-level groups), and delete with a confirm
 * page. Project group (`projectGroup`): edit, pin to or unpin from its project, collapse or expand it, and delete
 * with a confirm page (its workspaces go back to the project).
 * `projectKeys` are the group's projects as shown in the view. With "Manual order" on (`onSort`), every kind also
 * offers "Sort by" (a page: name, project, last activity, created), a one-time sort of the group's stored orders (see
 * `shared/one-time-sort.ts`). A popover on pointer layouts, a sheet on touch (see `ActionMenu`).
 */
export function GroupMenu({
  group,
  parent,
  subgroupCount,
  projectKeys,
  projectGroup = null,
  collapse,
  onSort,
  onMarkRead = null,
  onSelect = null,
  anchor,
  touch,
  onEdit,
  onNewSubgroup,
  onMove,
  onClose,
  theme,
}: {
  group: Group | null;
  /** The parent group when `group` is a subgroup; null for a top-level group. */
  parent: Group | null;
  /** Number of subgroups of a top-level group. */
  subgroupCount: number;
  projectKeys: readonly string[];
  /** Set for a project group. */
  projectGroup?: ProjectGroupMenu | null;
  /** The view's collapse state (in memory while searching or filtered). */
  collapse: CollapseControls;
  /** "Manual order" is on: sorts the group's blocks once by a key; resolves false when a save failed. Null hides it. */
  onSort: ((key: OneTimeSort) => Promise<boolean>) | null;
  /** Marks every unread workspace under the group read; null hides the item (none unread, or the app cannot). */
  onMarkRead?: (() => Promise<boolean>) | null;
  /** Enters the list's selection mode with every workspace under the group selected; null hides the item. */
  onSelect?: (() => void) | null;
  anchor: MenuAnchor | null;
  touch: boolean;
  onEdit(group: Group): void;
  onNewSubgroup(group: Group): void;
  /** Moves a group under a top-level group, or to the top level (null); resolves false when the save failed. */
  onMove(groupId: string, parentId: string | null): Promise<boolean>;
  onClose(): void;
  theme: PluginTheme;
}) {
  const t = useT();
  const { state, deleteGroup } = useGroups();
  const { isCollapsed, setCollapsed, toggle } = collapse;
  const [page, setPage] = useState<Page>("menu");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setPage("menu");
    setBusy(false);
  }, [group?.id]);

  const run = async (action: () => Promise<boolean>) => {
    setBusy(true);
    const ok = await action();
    setBusy(false);
    if (ok) onClose();
  };

  const anyExpanded = projectKeys.some((key) => !isCollapsed("projects", key));
  const anyCollapsed = projectKeys.some((key) => isCollapsed("projects", key));
  const ready = state.status === "ready";

  const title =
    page === "delete"
      ? parent && !projectGroup
        ? t("groupMenu.deleteSubgroupTitle")
        : t("groupMenu.deleteGroupTitle")
      : page === "move" && group
        ? t("move.title", { name: group.name })
        : page === "sort"
          ? t("groupMenu.sortBy")
          : (group?.name ?? t("groupMenu.fallbackTitle"));
  const sortItem = onSort ? (
    <MenuItem label={t("groupMenu.sortBy")} icon="ArrowUpDown" disabled={busy || !ready} onPress={() => setPage("sort")} theme={theme} />
  ) : null;
  const moveItem = (
    <MenuItem label={t("groupMenu.moveGroup")} icon="FolderInput" disabled={busy || !ready} onPress={() => setPage("move")} theme={theme} />
  );
  const markReadItem = (
    <>
      {onMarkRead ? (
        <MenuItem label={t("common.markAllRead")} icon="CircleCheck" disabled={busy} onPress={() => void run(onMarkRead)} theme={theme} />
      ) : null}
      {onSelect ? <MenuItem label={t("selection.selectGroup")} icon="SquareCheck" disabled={busy} onPress={onSelect} theme={theme} /> : null}
    </>
  );

  return (
    <ActionMenu
      open={group !== null}
      touch={touch}
      anchor={anchor}
      title={title}
      onBack={page === "move" || page === "sort" ? () => setPage("menu") : undefined}
      onClose={onClose}
      theme={theme}
    >
      {group && page === "menu" && projectGroup ? (
        <>
          <MenuItem label={t("groupMenu.editGroup")} icon="Pencil" disabled={busy} onPress={() => onEdit(group)} theme={theme} />
          <MenuItem
            label={projectGroup.pinned ? t("workspaceMenu.unpinFromProject") : t("workspaceMenu.pinToProject")}
            icon={projectGroup.pinned ? "ArrowDownFromLine" : "ArrowUpToLine"}
            disabled={busy || !ready}
            onPress={() => void run(() => projectGroup.onPin(!projectGroup.pinned))}
            theme={theme}
          />
          <MenuItem
            label={isCollapsed("groups", group.id) ? t("groupMenu.expandGroup") : t("groupMenu.collapseGroup")}
            icon={isCollapsed("groups", group.id) ? "ChevronsUpDown" : "ChevronsDownUp"}
            disabled={busy}
            onPress={() => void run(() => toggle("groups", group.id))}
            theme={theme}
          />
          {sortItem}
          {markReadItem}
          <MenuSeparator theme={theme} />
          <MenuItem
            label={t("groupMenu.deleteGroup")}
            icon="Trash2"
            danger
            disabled={busy || !ready}
            onPress={() => setPage("delete")}
            theme={theme}
          />
        </>
      ) : null}

      {group && page === "menu" && parent && !projectGroup ? (
        <>
          <MenuItem label={t("groupMenu.editSubgroup")} icon="Pencil" disabled={busy} onPress={() => onEdit(group)} theme={theme} />
          {moveItem}
          {sortItem}
          {markReadItem}
          <MenuSeparator theme={theme} />
          <MenuItem
            label={t("groupMenu.deleteSubgroup")}
            icon="Trash2"
            danger
            disabled={busy || !ready}
            onPress={() => setPage("delete")}
            theme={theme}
          />
        </>
      ) : null}

      {group && page === "menu" && !parent && !projectGroup ? (
        <>
          <MenuItem label={t("groupMenu.editGroup")} icon="Pencil" disabled={busy} onPress={() => onEdit(group)} theme={theme} />
          <MenuItem
            label={t("groupMenu.newSubgroup")}
            icon="FolderPlus"
            disabled={busy}
            onPress={() => onNewSubgroup(group)}
            theme={theme}
          />
          {moveItem}
          <MenuItem
            label={t("groupMenu.collapseAll")}
            icon="ChevronsDownUp"
            disabled={busy || !anyExpanded}
            onPress={() => void run(() => setCollapsed("projects", projectKeys, true))}
            theme={theme}
          />
          <MenuItem
            label={t("groupMenu.expandAll")}
            icon="ChevronsUpDown"
            disabled={busy || !anyCollapsed}
            onPress={() => void run(() => setCollapsed("projects", projectKeys, false))}
            theme={theme}
          />
          {sortItem}
          {markReadItem}
          <MenuSeparator theme={theme} />
          <MenuItem
            label={t("groupMenu.deleteGroup")}
            icon="Trash2"
            danger
            disabled={busy || !ready}
            onPress={() => setPage("delete")}
            theme={theme}
          />
        </>
      ) : null}

      {group && page === "sort" && onSort
        ? SORT_CHOICES.map((choice) => (
            <MenuItem
              key={choice.key}
              label={t(choice.label)}
              icon={choice.icon}
              disabled={busy || !ready}
              onPress={() => void run(() => onSort(choice.key))}
              theme={theme}
            />
          ))
        : null}

      {group && page === "move" ? <MoveGroupChoices group={group} onMove={(parentId) => onMove(group.id, parentId)} onDone={onClose} theme={theme} /> : null}

      {group && page === "delete" ? (
        <MenuConfirm
          message={
            projectGroup
              ? t("groupMenu.deleteProjectGroupConfirm", { name: group.name, project: projectGroup.projectTitle })
              : parent
              ? t("groupMenu.deleteSubgroupConfirm", { name: group.name, parent: parent.name })
              : subgroupCount > 0
                ? t("groupMenu.deleteGroupWithSubgroupsConfirm", { name: group.name })
                : t("groupMenu.deleteGroupConfirm", { name: group.name })
          }
          confirmLabel={t("common.delete")}
          disabled={busy || !ready}
          onCancel={() => setPage("menu")}
          onConfirm={() => void run(() => deleteGroup(group.id))}
          theme={theme}
        />
      ) : null}

      {page !== "move" ? <MenuError message={state.saveError} theme={theme} /> : null}
    </ActionMenu>
  );
}

/** What a section menu was opened on: a status or label section, or a virtual group (see `SectionMenu`). */
export interface SectionMenuTarget {
  readonly kind: "section" | "virtual";
  /** The heading's id in the "sections" collapse list. */
  readonly collapseId: string;
  readonly title: string;
  /** The workspaces under the heading, as the list holds them when the menu opened. */
  readonly keys: readonly string[];
}

/**
 * The ⋮ actions of a status or label section and of a virtual group (a sub-group of a group's included workspaces):
 * collapse or expand it, "Mark all as read" (when a workspace under it is unread and the app can mark), and select
 * its workspaces. A popover on pointer layouts, a sheet on touch (see `ActionMenu`).
 */
export function SectionMenu({
  target,
  collapsed,
  onToggle,
  onMarkRead,
  onSelect,
  anchor,
  touch,
  onClose,
  theme,
}: {
  target: SectionMenuTarget | null;
  collapsed: boolean;
  /** Folds or unfolds the heading; resolves false when the save failed. */
  onToggle(): Promise<boolean>;
  /** Marks every unread workspace under the heading read; null hides the item (none unread, or the app cannot). */
  onMarkRead: (() => Promise<boolean>) | null;
  /** Enters the list's selection mode with every workspace under the heading selected. */
  onSelect(): void;
  anchor: MenuAnchor | null;
  touch: boolean;
  onClose(): void;
  theme: PluginTheme;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  useEffect(() => setBusy(false), [target?.collapseId]);
  const run = async (action: () => Promise<boolean>) => {
    setBusy(true);
    const ok = await action();
    setBusy(false);
    if (ok) onClose();
  };
  const virtual = target?.kind === "virtual";
  return (
    <ActionMenu open={target !== null} touch={touch} anchor={anchor} title={target?.title ?? ""} onClose={onClose} theme={theme}>
      {target ? (
        <>
          <MenuItem
            label={
              virtual
                ? t(collapsed ? "groupMenu.expandGroup" : "groupMenu.collapseGroup")
                : t(collapsed ? "sectionMenu.expandSection" : "sectionMenu.collapseSection")
            }
            icon={collapsed ? "ChevronsUpDown" : "ChevronsDownUp"}
            disabled={busy}
            onPress={() => void run(onToggle)}
            theme={theme}
          />
          {onMarkRead ? (
            <MenuItem label={t("common.markAllRead")} icon="CircleCheck" disabled={busy} onPress={() => void run(onMarkRead)} theme={theme} />
          ) : null}
          <MenuItem
            label={virtual ? t("selection.selectGroup") : t("selection.selectSection")}
            icon="SquareCheck"
            disabled={busy || target.keys.length === 0}
            onPress={onSelect}
            theme={theme}
          />
        </>
      ) : null}
    </ActionMenu>
  );
}
