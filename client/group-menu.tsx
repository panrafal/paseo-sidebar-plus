import type { PluginTheme } from "@getpaseo/plugin";
import { useEffect, useState } from "react";
import type { Group } from "../shared/groups";
import type { CollapseControls } from "./collapse";
import { useGroups } from "./groups";
import { useT } from "./i18n";
import { MoveGroupChoices } from "./move-project";
import { ActionMenu, type MenuAnchor, MenuConfirm, MenuError, MenuItem, MenuSeparator } from "./popover-menu";

type Page = "menu" | "move" | "delete";

/**
 * A group's ⋮ actions. Top-level group: edit, new subgroup, collapse or expand all its projects
 * (device-scoped, subgroups included), and delete with a confirm page. Subgroup: edit, move to group (a page
 * listing the groups), and delete with a confirm page. `projectKeys` are the group's projects as shown in the
 * view. A popover on pointer layouts, a sheet on touch (see `ActionMenu`).
 */
export function GroupMenu({
  group,
  parent,
  subgroupCount,
  projectKeys,
  collapse,
  anchor,
  touch,
  onEdit,
  onNewSubgroup,
  onClose,
  theme,
}: {
  group: Group | null;
  /** The parent group when `group` is a subgroup; null for a top-level group. */
  parent: Group | null;
  /** Number of subgroups of a top-level group. */
  subgroupCount: number;
  projectKeys: readonly string[];
  /** The view's collapse state (in memory while searching or filtered). */
  collapse: CollapseControls;
  anchor: MenuAnchor | null;
  touch: boolean;
  onEdit(group: Group): void;
  onNewSubgroup(group: Group): void;
  onClose(): void;
  theme: PluginTheme;
}) {
  const t = useT();
  const { state, deleteGroup } = useGroups();
  const { isCollapsed, setCollapsed } = collapse;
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
      ? parent
        ? t("groupMenu.deleteSubgroupTitle")
        : t("groupMenu.deleteGroupTitle")
      : page === "move" && group
        ? t("move.title", { name: group.name })
        : (group?.name ?? t("groupMenu.fallbackTitle"));

  return (
    <ActionMenu
      open={group !== null}
      touch={touch}
      anchor={anchor}
      title={title}
      onBack={page === "move" ? () => setPage("menu") : undefined}
      onClose={onClose}
      theme={theme}
    >
      {group && page === "menu" && parent ? (
        <>
          <MenuItem label={t("groupMenu.editSubgroup")} icon="Pencil" disabled={busy} onPress={() => onEdit(group)} theme={theme} />
          <MenuItem label={t("common.moveToGroup")} icon="FolderInput" disabled={busy} onPress={() => setPage("move")} theme={theme} />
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

      {group && page === "menu" && !parent ? (
        <>
          <MenuItem label={t("groupMenu.editGroup")} icon="Pencil" disabled={busy} onPress={() => onEdit(group)} theme={theme} />
          <MenuItem
            label={t("groupMenu.newSubgroup")}
            icon="FolderPlus"
            disabled={busy}
            onPress={() => onNewSubgroup(group)}
            theme={theme}
          />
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

      {group && page === "move" ? <MoveGroupChoices group={group} onDone={onClose} theme={theme} /> : null}

      {group && page === "delete" ? (
        <MenuConfirm
          message={
            parent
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
