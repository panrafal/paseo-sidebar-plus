import type { PluginTheme, PluginWorkspaceSnapshot } from "@getpaseo/plugin";
import type { WorkspaceRef } from "@getpaseo/plugin/client";
import { useHosts, usePaseo, useWorkspace, useWorkspaces } from "@getpaseo/plugin/client";
import { workspaceDetailsText } from "./workspace-details";
import { useWorkspaceDescriptor } from "./workspace-descriptors";
import { useFirstAgentTitle } from "./agent-titles";
import { Icon, copyText, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useState } from "react";
import { Text, View } from "react-native";
import { Button } from "./group-editor";
import { useWorkspaceLabelColors, workspaceReadMarks } from "./fork-sdk";
import { LabelBadge } from "./label-badge";
import { MoveWorkspaceChoices, type ProjectGroupChoice } from "./move-project";
import { useT } from "./i18n";
import {
  ActionMenu,
  type MenuAnchor,
  MenuBlock,
  MenuConfirm,
  MenuError,
  MenuItem,
  MenuSeparator,
  MenuTextField,
  menuRowMetrics,
  useMenuPresentation,
} from "./popover-menu";
import { normalizeIndicator } from "../shared/indicator";

type Page = "menu" | "rename" | "labels" | "archive" | "move";
/** Pages the menu can open on: the menu, or straight on the archive confirmation (a row's archive button). */
export type WorkspaceActionsPage = Extract<Page, "menu" | "archive">;

/** A row asking for its ⋮ menu. */
export interface WorkspaceMenuRequest {
  readonly reference: WorkspaceRef;
  readonly page: WorkspaceActionsPage;
  /** The pressed button or the right-click position; null centers the popover. */
  readonly anchor: MenuAnchor | null;
  /** The row instance that asked (see `RowMenuStore`). */
  readonly owner: string;
}

interface MenuTarget {
  title: string;
  /** The workspace has a title of its own (not its name standing in). */
  hasTitle: boolean;
  name: string;
  directory: string;
  branch: string | null;
  hostId: string;
  id: string;
  project: string;
  pinned: boolean;
  labels: readonly string[];
  indicator: PluginWorkspaceSnapshot["indicator"];
}

function selectTarget(workspace: PluginWorkspaceSnapshot): MenuTarget {
  return {
    title: workspace.title ?? workspace.name,
    hasTitle: workspace.title !== null,
    name: workspace.name,
    directory: workspace.directory,
    branch: workspace.branch,
    hostId: workspace.hostId,
    id: workspace.id,
    project: workspace.projectDisplayName,
    pinned: workspace.pinnedAt !== null,
    labels: workspace.labels,
    indicator: normalizeIndicator(workspace.indicator),
  };
}

function sameTarget(left: MenuTarget | null, right: MenuTarget | null): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  return (
    left.title === right.title &&
    left.name === right.name &&
    left.directory === right.directory &&
    left.branch === right.branch &&
    left.hostId === right.hostId &&
    left.hasTitle === right.hasTitle &&
    left.id === right.id &&
    left.project === right.project &&
    left.pinned === right.pinned &&
    left.indicator === right.indicator &&
    left.labels.join("\n") === right.labels.join("\n")
  );
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const byLabel = (workspace: PluginWorkspaceSnapshot) => workspace.labels;

/**
 * A workspace's ⋮ actions: copy path, copy branch name, rename, mark as unread / read (forked app), pin, pin to
 * its project, labels, move to group, hide / unhide, select (the list's selection mode), archive. Labels and the archive
 * confirmation open as pages inside the same menu (popover on pointer layouts, sheet on touch, see
 * `ActionMenu`). Rename edits the row title in place on pointer layouts (`onRenameInline`), and is a page with
 * a field otherwise. `initialPage` "archive" opens on the confirmation, whose Cancel then closes the menu. With
 * `onArchiveNow` Archive asks nothing (the view opens no confirmation for a row's archive button either).
 */
export function WorkspaceActionsMenu({
  reference,
  initialPage = "menu",
  anchor,
  touch,
  onRenameInline,
  placement,
  onPlace,
  projectGroups = [],
  projectPin,
  onProjectPin,
  hide = null,
  onHide,
  onArchiveNow = null,
  onMarkAllRead = null,
  onSelect = null,
  onClose,
  theme,
}: {
  reference: WorkspaceRef | null;
  initialPage?: WorkspaceActionsPage;
  anchor: MenuAnchor | null;
  touch: boolean;
  /**
   * Project groupings: the group the workspace sits in directly (null: its project), for "Move to group…";
   * null hides the item (other groupings).
   */
  placement: { groupId: string | null } | null;
  /** Places the workspace in a group, or back in its project (null). */
  onPlace(groupId: string | null): Promise<boolean>;
  /** Its own project's groups, offered on the "Move to group…" page after the other groups. */
  projectGroups?: readonly ProjectGroupChoice[];
  /**
   * Whether the workspace is pinned to its project (the block at the top of the project, see
   * `shared/project-pins.ts`); null hides the item (a workspace the list does not show).
   */
  projectPin: { readonly pinned: boolean } | null;
  /** A parent with unread child workspaces: marks it and all of them read. Null hides the item. */
  onMarkAllRead?: (() => Promise<boolean>) | null;
  /** Pins the workspace to its project (true, at the end of its pinned block) or unpins it; false when the save failed. */
  onProjectPin(pinned: boolean): Promise<boolean>;
  /**
   * Whether the workspace is hidden behind "Show more" (see `shared/hidden-workspaces.ts`): "Unhide" then, else
   * "Hide". Null leaves the item out.
   */
  hide?: { readonly hidden: boolean } | null;
  /** Hides the workspace (true) or unhides it; false when the save failed. */
  onHide(hidden: boolean): Promise<boolean>;
  /**
   * "Confirm before archiving" off: Archive skips the confirmation and hands the workspace to the view, which hides
   * it and archives it after its undo bar (see `client/archive-undo.tsx`). Null keeps the confirmation page.
   */
  onArchiveNow?: (() => void) | null;
  /** Enters the list's selection mode with this workspace selected; null hides the item. */
  onSelect?: (() => void) | null;
  /** Starts the row's inline title editor; null keeps rename as a page of the menu. */
  onRenameInline: (() => void) | null;
  onClose(): void;
  theme: PluginTheme;
}) {
  const t = useT();
  const paseo = usePaseo();
  const toast = useToast();
  // A hook needs a ref every render; the snapshot of an unknown ref is null.
  const ownTarget = useWorkspace(reference ?? "", selectTarget, sameTarget);
  // Without a title of its own, the menu names it by its first agent's title, as its row does.
  const agentTitle = useFirstAgentTitle(reference?.key ?? "");
  const target = useMemo(
    () => (ownTarget && !ownTarget.hasTitle && agentTitle ? { ...ownTarget, title: agentTitle } : ownTarget),
    [ownTarget, agentTitle],
  );
  const [page, setPage] = useState<Page>("menu");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");

  useEffect(() => {
    setPage(initialPage);
    setBusy(false);
    setError(null);
    setQuery("");
  }, [reference, initialPage]);

  // The host's labels: its catalog where the app shares it (forked Paseo), so labels no workspace carries yet can
  // be assigned too; plus the labels in use on the host, which is all stock Paseo lets a plugin see.
  const catalog = useWorkspaceLabelColors();
  const labelGroups = useWorkspaces({
    where: (workspace) => workspace.hostId === target?.hostId,
    groupBy: byLabel,
  });
  const knownLabels = useMemo(() => {
    const names = new Set(labelGroups.map((group) => group.key));
    for (const label of target?.labels ?? []) names.add(label);
    for (const label of catalog ?? []) if (label.hostId === target?.hostId) names.add(label.name);
    return [...names].sort((a, b) => a.localeCompare(b));
  }, [labelGroups, target?.labels, target?.hostId, catalog]);

  const open = reference !== null && target !== null;
  const handle = () => paseo.workspaces.ref(reference!);
  /**
   * Paseo's mark unread / mark read (forked app), as in its menu: unread for a finished workspace, read for one
   * that is ready to review or failed. Hidden when the handle lacks them.
   */
  const readMarks = reference ? workspaceReadMarks(paseo.workspaces.ref(reference)) : null;
  const readAction =
    !readMarks || !target
      ? null
      : target.indicator === "done"
        ? { label: t("workspaceMenu.markUnread"), icon: "Circle", run: readMarks.markUnread }
        : target.indicator === "attention" || target.indicator === "failed"
          ? { label: t("workspaceMenu.markRead"), icon: "CircleCheck", run: readMarks.markRead }
          : null;
  const goTo = (next: Page) => {
    setError(null);
    setPage(next);
  };

  const run = async (action: () => Promise<unknown>, closeAfter: boolean) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      if (closeAfter) onClose();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  };

  const hosts = useHosts();
  const descriptor = useWorkspaceDescriptor(reference ?? { kind: "workspace", hostId: "", id: "", key: "" });
  const pullRequest = reference ? (descriptor?.githubRuntime?.pullRequest ?? null) : null;
  const copy = (text: string, message: string) =>
    void run(async () => {
      await copyText(text);
      toast.show(message, { variant: "success" });
    }, true);

  const saveTitle = () => {
    if (busy) return;
    const title = draft.trim();
    void run(() => handle().setTitle(title.length > 0 ? title : null), true);
  };

  const toggleLabel = (label: string) => {
    if (busy || !target) return;
    void run(() => handle().setLabel(label, { assigned: !target.labels.includes(label) }), false);
  };

  const createLabel = (name: string) => {
    if (busy) return;
    void run(async () => {
      await handle().setLabel(name, { assigned: true });
      setQuery("");
    }, false);
  };

  // Search filters the labels; a name with no exact (case-insensitive) match can be created.
  const search = query.trim();
  const needle = search.toLowerCase();
  const matches = needle ? knownLabels.filter((label) => label.toLowerCase().includes(needle)) : knownLabels;
  const exact = knownLabels.find((label) => label.toLowerCase() === needle) ?? null;
  const canCreate = search.length > 0 && exact === null;
  const submitQuery = () => {
    if (exact) toggleLabel(exact);
    else if (canCreate) createLabel(search);
  };

  const title =
    page === "rename"
      ? t("workspaceMenu.renameTitle")
      : page === "labels"
        ? t("workspaceMenu.labels")
        : page === "archive"
          ? t("workspaceMenu.archiveTitle")
          : (target?.title ?? t("workspaceMenu.fallbackTitle"));
  // The labels list goes back to the menu from its header; rename and archive have their own Back and Cancel.
  const onBack = page === "labels" ? () => goTo("menu") : undefined;

  return (
    <ActionMenu open={open} touch={touch} anchor={anchor} title={title} onBack={onBack} onClose={onClose} theme={theme}>
      {target && page === "menu" ? (
        <>
          <MenuItem
            label={t("common.copyPath")}
            icon="Copy"
            disabled={busy}
            onPress={() => copy(target.directory, t("common.copiedPath"))}
            theme={theme}
          />
          <MenuItem
            label={t("workspaceMenu.copyDetails")}
            icon="ClipboardList"
            disabled={busy}
            onPress={() =>
              copy(
                workspaceDetailsText({
                  name: target.title,
                  project: target.project,
                  host: hosts.find((host) => host.serverId === target.hostId)?.label ?? target.hostId,
                  path: target.directory,
                  pullRequest: pullRequest
                    ? { number: pullRequest.number ?? null, url: pullRequest.url || null }
                    : null,
                  id: target.id,
                }),
                t("workspaceMenu.copiedDetails"),
              )
            }
            theme={theme}
          />
          {target.branch ? (
            <MenuItem
              label={t("workspaceMenu.copyBranch")}
              icon="Copy"
              disabled={busy}
              onPress={() => copy(target.branch!, t("workspaceMenu.copiedBranch"))}
              theme={theme}
            />
          ) : null}
          <MenuItem
            label={t("workspaceMenu.rename")}
            icon="Pencil"
            disabled={busy}
            onPress={() => {
              if (onRenameInline) {
                onClose();
                onRenameInline();
                return;
              }
              setDraft(target.title);
              goTo("rename");
            }}
            theme={theme}
          />
          {readAction ? (
            <MenuItem
              label={readAction.label}
              icon={readAction.icon}
              disabled={busy}
              onPress={() => void run(readAction.run, true)}
              theme={theme}
            />
          ) : null}
          {onMarkAllRead ? (
            <MenuItem
              label={t("common.markAllRead")}
              icon="CheckCheck"
              disabled={busy}
              onPress={() => void run(onMarkAllRead, true)}
              theme={theme}
            />
          ) : null}
          <MenuItem
            label={target.pinned ? t("workspaceMenu.unpin") : t("workspaceMenu.pin")}
            icon={target.pinned ? "PinOff" : "Pin"}
            disabled={busy}
            onPress={() => void run(() => handle().setPinned(!target.pinned), true)}
            theme={theme}
          />
          {projectPin ? (
            <MenuItem
              label={projectPin.pinned ? t("workspaceMenu.unpinFromProject") : t("workspaceMenu.pinToProject")}
              icon={projectPin.pinned ? "ArrowDownFromLine" : "ArrowUpToLine"}
              disabled={busy}
              onPress={() =>
                void run(async () => {
                  if (!(await onProjectPin(!projectPin.pinned))) throw new Error(t("commands.pinFailed"));
                }, true)
              }
              theme={theme}
            />
          ) : null}
          <MenuItem
            label={t("workspaceMenu.labels")}
            icon="Tag"
            disabled={busy}
            onPress={() => goTo("labels")}
            trailing={<Icon name="ChevronRight" color={theme.colors.foregroundMuted} size={14} />}
            theme={theme}
          />
          {/* A pinned workspace can be placed too: it then shows in Pinned and in its group. */}
          {placement ? (
            <MenuItem
              label={t("common.moveToGroup")}
              icon="FolderInput"
              disabled={busy}
              onPress={() => goTo("move")}
              theme={theme}
            />
          ) : null}
          {hide ? (
            <MenuItem
              label={hide.hidden ? t("workspaceMenu.unhide") : t("workspaceMenu.hide")}
              icon={hide.hidden ? "Eye" : "EyeOff"}
              disabled={busy}
              onPress={() =>
                void run(async () => {
                  if (!(await onHide(!hide.hidden))) throw new Error(t("commands.hideFailed"));
                }, true)
              }
              theme={theme}
            />
          ) : null}
          {onSelect ? (
            <MenuItem label={t("selection.selectWorkspace")} icon="SquareCheck" disabled={busy} onPress={onSelect} theme={theme} />
          ) : null}
          <MenuSeparator theme={theme} />
          <MenuItem
            label={onArchiveNow ? t("workspaceMenu.archive") : t("workspaceMenu.archiveEllipsis")}
            icon="Archive"
            danger
            disabled={busy}
            onPress={() => {
              if (!onArchiveNow) return goTo("archive");
              onClose();
              onArchiveNow();
            }}
            theme={theme}
          />
        </>
      ) : null}

      {target && page === "rename" ? (
        <RenamePage
          draft={draft}
          placeholder={target.name}
          busy={busy}
          onChange={setDraft}
          onSave={saveTitle}
          onBack={() => goTo("menu")}
          theme={theme}
        />
      ) : null}

      {target && page === "labels" ? (
        <>
          <MenuTextField
            value={query}
            onChangeText={setQuery}
            onSubmitEditing={submitQuery}
            placeholder={t("workspaceMenu.labelSearch")}
            accessibilityLabel={t("workspaceMenu.labelSearch")}
            maxLength={64}
            theme={theme}
          />
          {knownLabels.length === 0 && !canCreate ? <EmptyLabels theme={theme} /> : null}
          {matches.map((label) => {
            const assigned = target.labels.includes(label);
            return (
              <MenuItem
                key={label}
                label={label}
                content={
                  <LabelBadge name={label} hostId={target.hostId} theme={theme} fontSize={13} lineHeight={18} accessible={false} />
                }
                icon={assigned ? "SquareCheck" : "Square"}
                iconColor={assigned ? theme.colors.foreground : theme.colors.foregroundMuted}
                role="checkbox"
                checked={assigned}
                disabled={busy}
                onPress={() => toggleLabel(label)}
                theme={theme}
              />
            );
          })}
          {canCreate ? (
            <MenuItem
              label={t("workspaceMenu.createLabel", { name: search })}
              icon="Plus"
              disabled={busy}
              onPress={() => createLabel(search)}
              theme={theme}
            />
          ) : null}
        </>
      ) : null}

      {target && page === "move" && placement ? (
        <MoveWorkspaceChoices
          current={placement.groupId}
          projectGroups={projectGroups}
          onChoose={onPlace}
          onDone={onClose}
          theme={theme}
        />
      ) : null}

      {target && page === "archive" ? (
        <MenuConfirm
          message={t("workspaceMenu.archiveConfirm", { name: target.title })}
          confirmLabel={t("workspaceMenu.archive")}
          disabled={busy}
          // Opened straight on this page: there is no menu to go back to.
          onCancel={() => (initialPage === "archive" ? onClose() : goTo("menu"))}
          onConfirm={() => void run(() => handle().archive(), true)}
          theme={theme}
        />
      ) : null}

      <MenuError message={error} theme={theme} />
    </ActionMenu>
  );
}

function EmptyLabels({ theme }: { theme: PluginTheme }) {
  const t = useT();
  const row = menuRowMetrics(useMenuPresentation());
  return (
    <Text
      style={{
        color: theme.colors.foregroundMuted,
        fontSize: 13,
        lineHeight: 18,
        paddingHorizontal: row.marginHorizontal + row.paddingHorizontal,
        paddingVertical: 6,
      }}
    >
      {t("workspaceMenu.noLabels")}
    </Text>
  );
}

/** Rename page (touch, or a row titled by its branch): the title field, a hint, Back and Save. */
function RenamePage({
  draft,
  placeholder,
  busy,
  onChange,
  onSave,
  onBack,
  theme,
}: {
  draft: string;
  placeholder: string;
  busy: boolean;
  onChange(text: string): void;
  onSave(): void;
  onBack(): void;
  theme: PluginTheme;
}) {
  const t = useT();
  return (
    <>
      <MenuTextField
        value={draft}
        onChangeText={onChange}
        onSubmitEditing={onSave}
        placeholder={placeholder}
        accessibilityLabel={t("workspaceMenu.titleInput")}
        maxLength={200}
        selectTextOnFocus
        theme={theme}
      />
      <MenuBlock>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, lineHeight: 16 }}>
          {t("workspaceMenu.renameHint")}
        </Text>
        <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
          <Button label={t("common.back")} onPress={onBack} theme={theme} />
          <Button label={t("common.save")} tone="primary" disabled={busy} onPress={onSave} theme={theme} />
        </View>
      </MenuBlock>
    </>
  );
}
