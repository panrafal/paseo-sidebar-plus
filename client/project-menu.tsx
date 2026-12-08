import type { PluginTheme } from "@getpaseo/plugin";
import { type ProjectRef, useProject } from "@getpaseo/plugin/client";
import { Icon, copyText, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { MoveProjectChoices, type ProjectTarget } from "./move-project";
import { useT } from "./i18n";
import { ActionMenu, type MenuAnchor, MenuError, MenuItem, MenuSeparator } from "./popover-menu";

/** A host project behind the menu's project. */
export interface ProjectMenuMember {
  /** `ProjectRef.key`. */
  key: string;
  /** Null when the project is not in Paseo's project list (no new workspace or path). */
  ref: ProjectRef | null;
  hostLabel: string;
}

export interface ProjectMenuTarget extends ProjectTarget {
  /**
   * The host projects behind it, in host order: one, or one per host for a merged project (project-name
   * grouping). Copy path and archive act on one concrete project and then ask for the host first.
   */
  members: readonly ProjectMenuMember[];
  /**
   * The project a new workspace starts from: the member last prompted in. Paseo's New workspace screen has its own
   * host choice, so the menu never asks; null when no member can start one.
   */
  newWorkspaceRef: ProjectRef | null;
}

type Page = "menu" | "move" | "pickCopy" | "pickArchive";

const PICK_TITLES = {
  pickCopy: "projectMenu.copyPathOf",
  pickArchive: "projectMenu.archiveWorkspacesOn",
} as const;

function errorText(failure: unknown): string {
  return failure instanceof Error ? failure.message : String(failure);
}

/** "Copy path" for one project: needs its snapshot, so it renders only when the ref is known. */
function CopyPathItem({
  reference,
  label,
  icon,
  busy,
  onCopyPath,
  theme,
}: {
  reference: ProjectRef;
  label: string;
  icon: string;
  busy: boolean;
  onCopyPath(path: string): void;
  theme: PluginTheme;
}) {
  const rootPath = useProject(reference, (project) => project.rootPath);
  return (
    <MenuItem
      label={label}
      icon={icon}
      disabled={busy || !rootPath}
      onPress={() => rootPath && onCopyPath(rootPath)}
      theme={theme}
    />
  );
}

/**
 * A project's ⋮ actions: new workspace, copy path, edit (Sidebar++ icon and color), move to group (a page
 * listing the groups), new group (a group inside the project), archive workspaces (bulk sheet). A merged project with members on several hosts asks
 * for the host on a page before new workspace, copy path and archive. A popover on pointer layouts, a sheet
 * on touch (see `ActionMenu`). Project settings, open in new window, open in file manager, and remove project
 * are not available to plugins.
 */
export function ProjectMenu({
  project,
  anchor,
  touch,
  onNewWorkspace,
  onEdit,
  onNewGroup,
  onNewProjectGroup,
  onArchiveMany,
  onMarkRead = null,
  onSelect = null,
  onClose,
  theme,
}: {
  project: ProjectMenuTarget | null;
  anchor: MenuAnchor | null;
  touch: boolean;
  onNewWorkspace(reference: ProjectRef): void;
  /** Marks every unread workspace under the project read; null hides the item (none unread, or the app cannot). */
  onMarkRead?: (() => Promise<boolean>) | null;
  /** Enters the list's selection mode with every workspace under the project selected; null hides the item. */
  onSelect?: (() => void) | null;
  /** Opens the Sidebar++ project appearance editor (icon and color). */
  onEdit(project: ProjectTarget): void;
  /** "New group…" on the move page: opens the group editor. */
  onNewGroup(): void;
  /** "New group…" in the menu: opens the group editor for a group inside this project. */
  onNewProjectGroup(project: ProjectMenuTarget): void;
  /** Opens the bulk archive sheet; nothing archives from the menu itself. */
  onArchiveMany(project: ProjectTarget): void;
  onClose(): void;
  theme: PluginTheme;
}) {
  const t = useT();
  const toast = useToast();
  const [page, setPage] = useState<Page>("menu");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setPage("menu");
    setBusy(false);
    setError(null);
  }, [project?.key]);

  const copyPath = async (path: string) => {
    setBusy(true);
    setError(null);
    try {
      await copyText(path);
      toast.show(t("common.copiedPath"), { variant: "success" });
      onClose();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  };

  const title =
    page === "move" && project
      ? t("move.title", { name: project.title })
      : page !== "menu" && page !== "move"
        ? t(PICK_TITLES[page])
        : (project?.title ?? t("projectMenu.fallbackTitle"));
  const members = project?.members ?? [];
  /** Members with a ref: the projects new workspace and copy path can act on. */
  const known = members.filter((member) => member.ref !== null);
  const single = members.length === 1 ? members[0] : null;
  const pick = members.length > 1;
  const chevron = <Icon name="ChevronRight" color={theme.colors.foregroundMuted} size={14} />;
  const newWorkspace = (reference: ProjectRef) => {
    onClose();
    onNewWorkspace(reference);
  };
  const archive = (member: ProjectMenuMember) =>
    project && onArchiveMany({ key: member.key, title: project.title });

  return (
    <ActionMenu
      open={project !== null}
      touch={touch}
      anchor={anchor}
      title={title}
      onBack={page !== "menu" ? () => setPage("menu") : undefined}
      onClose={onClose}
      theme={theme}
    >
      {project && page === "menu" ? (
        <>
          {pick && known.length > 0 ? (
            <>
              <MenuItem
                label={t("common.newWorkspace")}
                icon="Plus"
                disabled={busy || project.newWorkspaceRef === null}
                onPress={() => project.newWorkspaceRef && newWorkspace(project.newWorkspaceRef)}
                theme={theme}
              />
              <MenuItem
                label={t("common.copyPath")}
                icon="Copy"
                disabled={busy}
                onPress={() => setPage("pickCopy")}
                trailing={chevron}
                theme={theme}
              />
            </>
          ) : single?.ref ? (
            <>
              <MenuItem
                label={t("common.newWorkspace")}
                icon="Plus"
                disabled={busy}
                onPress={() => single.ref && newWorkspace(single.ref)}
                theme={theme}
              />
              <CopyPathItem
                reference={single.ref}
                label={t("common.copyPath")}
                icon="Copy"
                busy={busy}
                onCopyPath={(path) => void copyPath(path)}
                theme={theme}
              />
            </>
          ) : null}
          {known.length > 0 ? <MenuSeparator theme={theme} /> : null}
          <MenuItem
            label={t("projectMenu.editProject")}
            icon="Pencil"
            disabled={busy}
            onPress={() => onEdit({ key: project.key, title: project.title, fallbackKeys: project.fallbackKeys })}
            theme={theme}
          />
          <MenuItem
            label={t("common.moveToGroup")}
            icon="FolderInput"
            disabled={busy}
            onPress={() => setPage("move")}
            theme={theme}
          />
          <MenuItem
            label={t("common.newGroupEllipsis")}
            icon="FolderPlus"
            disabled={busy}
            onPress={() => onNewProjectGroup(project)}
            theme={theme}
          />
          {onMarkRead ? (
            <MenuItem
              label={t("common.markAllRead")}
              icon="CircleCheck"
              disabled={busy}
              onPress={() => {
                setBusy(true);
                void onMarkRead().then((ok) => {
                  setBusy(false);
                  if (ok) onClose();
                });
              }}
              theme={theme}
            />
          ) : null}
          {onSelect ? (
            <MenuItem label={t("selection.selectProject")} icon="SquareCheck" disabled={busy} onPress={onSelect} theme={theme} />
          ) : null}
          <MenuSeparator theme={theme} />
          <MenuItem
            label={t("projectMenu.archiveWorkspaces")}
            icon="Archive"
            danger
            disabled={busy || members.length === 0}
            onPress={() => (pick ? setPage("pickArchive") : single && archive(single))}
            trailing={pick ? chevron : undefined}
            theme={theme}
          />
        </>
      ) : null}
      {project && page === "move" ? (
        <MoveProjectChoices
          projectKey={project.key}
          fallbackKeys={project.fallbackKeys}
          onDone={onClose}
          onNewGroup={onNewGroup}
          theme={theme}
        />
      ) : null}
      {project && page === "pickCopy"
        ? known.map((member) =>
            member.ref ? (
              <CopyPathItem
                key={member.key}
                reference={member.ref}
                label={member.hostLabel}
                icon="Server"
                busy={busy}
                onCopyPath={(path) => void copyPath(path)}
                theme={theme}
              />
            ) : null,
          )
        : null}
      {project && page === "pickArchive"
        ? members.map((member) => (
            <MenuItem
              key={member.key}
              label={member.hostLabel}
              icon="Server"
              disabled={busy}
              onPress={() => archive(member)}
              theme={theme}
            />
          ))
        : null}
      <MenuError message={error} theme={theme} />
    </ActionMenu>
  );
}
