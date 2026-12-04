import type { PluginTheme } from "@getpaseo/plugin";
import { type ProjectRef, useProject } from "@getpaseo/plugin/client";
import { copyText, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { MoveProjectChoices, type ProjectTarget } from "./move-project";
import { useT } from "./i18n";
import { ActionMenu, type MenuAnchor, MenuError, MenuItem, MenuSeparator } from "./popover-menu";

export interface ProjectMenuTarget extends ProjectTarget {
  /** Null when the project is not in Paseo's project list (no new workspace or path). */
  ref: ProjectRef | null;
}

type Page = "menu" | "move";

function errorText(failure: unknown): string {
  return failure instanceof Error ? failure.message : String(failure);
}

/** Items that need the project snapshot; rendered only when the ref is known. */
function ProjectItems({
  reference,
  busy,
  onNewWorkspace,
  onCopyPath,
  theme,
}: {
  reference: ProjectRef;
  busy: boolean;
  onNewWorkspace(reference: ProjectRef): void;
  onCopyPath(path: string): void;
  theme: PluginTheme;
}) {
  const t = useT();
  const rootPath = useProject(reference, (project) => project.rootPath);
  return (
    <>
      <MenuItem
        label={t("common.newWorkspace")}
        icon="Plus"
        disabled={busy}
        onPress={() => onNewWorkspace(reference)}
        theme={theme}
      />
      <MenuItem
        label={t("common.copyPath")}
        icon="Copy"
        disabled={busy || !rootPath}
        onPress={() => rootPath && onCopyPath(rootPath)}
        theme={theme}
      />
    </>
  );
}

/**
 * A project's ⋮ actions: new workspace, copy path, edit (Sidebar++ icon and color), move to group (a page
 * listing the groups), archive workspaces (bulk sheet). A popover on pointer layouts, a sheet on touch (see
 * `ActionMenu`). Project settings, open in new window, open in file manager, and remove project are not
 * available to plugins.
 */
export function ProjectMenu({
  project,
  anchor,
  touch,
  onNewWorkspace,
  onEdit,
  onNewGroup,
  onArchiveMany,
  onClose,
  theme,
}: {
  project: ProjectMenuTarget | null;
  anchor: MenuAnchor | null;
  touch: boolean;
  onNewWorkspace(reference: ProjectRef): void;
  /** Opens the Sidebar++ project appearance editor (icon and color). */
  onEdit(project: ProjectTarget): void;
  /** "New group…" on the move page: opens the group editor. */
  onNewGroup(): void;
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
      : (project?.title ?? t("projectMenu.fallbackTitle"));

  return (
    <ActionMenu
      open={project !== null}
      touch={touch}
      anchor={anchor}
      title={title}
      onBack={page === "move" ? () => setPage("menu") : undefined}
      onClose={onClose}
      theme={theme}
    >
      {project && page === "menu" ? (
        <>
          {project.ref ? (
            <ProjectItems
              reference={project.ref}
              busy={busy}
              onNewWorkspace={(reference) => {
                onClose();
                onNewWorkspace(reference);
              }}
              onCopyPath={(path) => void copyPath(path)}
              theme={theme}
            />
          ) : null}
          {project.ref ? <MenuSeparator theme={theme} /> : null}
          <MenuItem
            label={t("projectMenu.editProject")}
            icon="Pencil"
            disabled={busy}
            onPress={() => onEdit({ key: project.key, title: project.title })}
            theme={theme}
          />
          <MenuItem
            label={t("common.moveToGroup")}
            icon="FolderInput"
            disabled={busy}
            onPress={() => setPage("move")}
            theme={theme}
          />
          <MenuSeparator theme={theme} />
          <MenuItem
            label={t("projectMenu.archiveWorkspaces")}
            icon="Archive"
            danger
            disabled={busy}
            onPress={() => onArchiveMany({ key: project.key, title: project.title })}
            theme={theme}
          />
        </>
      ) : null}
      {project && page === "move" ? (
        <MoveProjectChoices projectKey={project.key} onDone={onClose} onNewGroup={onNewGroup} theme={theme} />
      ) : null}
      <MenuError message={error} theme={theme} />
    </ActionMenu>
  );
}
