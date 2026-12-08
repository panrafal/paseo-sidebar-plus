import type { PluginWorkspaceSnapshot } from "@getpaseo/plugin";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import { useEffect, useRef } from "react";
import { type Group, type GroupsDocument, isProjectGroup, ownsWorkspace, subgroupsOf, topLevelGroups } from "../shared/groups";
import { messages } from "./i18n";

/**
 * The plugin's client context, kept by `contribute` so the mounted view can add Command Center items. The SDK
 * reads settings only through `useSettings` in a component, so the items that follow the groups document are
 * registered from the view while it is mounted (`useMoveCommands`).
 */
let commandClient: PluginClientContext | null = null;

export function setCommandClient(client: PluginClientContext | null): void {
  commandClient = client;
}

/** What a move command does once picked: the view's own placement, and its feedback. */
export interface MoveCommandHandlers {
  /** Places the workspace in the group, or back in its project (null). Resolves false when the save failed. */
  place(workspace: PluginWorkspaceSnapshot, groupId: string | null): Promise<boolean>;
  /** Shows a success toast. */
  confirm(message: string): void;
  translate(key: "commands.movedTo" | "commands.moveFailed" | "commands.movedBack", name?: string): string;
}

interface MoveCommand {
  id: string;
  /** Group id; null: back to its project. */
  groupId: string | null;
  /** The group's path as titled ("Parent / Name"), empty for back to its project. */
  name: string;
  icon: string;
  keywords: string[];
}

/** Group ids are generated (`g…`) but stored on the host: keep the item id to safe characters. */
const itemId = (groupId: string) => `move-workspace-to-${groupId.replace(/[^A-Za-z0-9_-]/g, "_")}`;

/** `parent`: the name of a subgroup's group, or of a project group's project. */
function commandOf(group: Group, parent: string | null): MoveCommand {
  const name = parent ? `${parent} / ${group.name}` : group.name;
  return {
    id: itemId(group.id),
    groupId: group.id,
    name,
    icon: group.icon?.kind === "lucide" ? group.icon.name : "FolderInput",
    keywords: parent ? [group.name, parent, "group", "move"] : [group.name, "group", "move"],
  };
}

/** The workspace on screen, as far as project groups need it. */
export interface CommandWorkspace {
  readonly projectKey: string;
  readonly projectName: string;
}

/**
 * One command per group and subgroup, in menu order, then the groups of the project of the workspace on screen
 * (`active`; another project's groups are not offered), then back to its project.
 */
function commandsOf(doc: GroupsDocument, active: CommandWorkspace | null): MoveCommand[] {
  const commands: MoveCommand[] = [];
  for (const group of topLevelGroups(doc)) {
    commands.push(commandOf(group, null));
    for (const subgroup of subgroupsOf(doc, group.id)) commands.push(commandOf(subgroup, group.name));
  }
  if (active)
    for (const group of doc.groups)
      if (isProjectGroup(group) && ownsWorkspace(group, active)) commands.push(commandOf(group, active.projectName));
  commands.push({
    id: "move-workspace-back-to-project",
    groupId: null,
    name: "",
    icon: "FolderOutput",
    keywords: ["project", "group", "move", "ungroup"],
  });
  return commands;
}

const signatureOf = (command: MoveCommand) => JSON.stringify([command.name, command.icon, command.keywords]);

/**
 * Command Center items "Move workspace to <group>" (one per group and subgroup, and one per group of the project of
 * the workspace on screen, titled "<project> / <group>") and "Move workspace back to its project", for the workspace
 * on screen, while the view is mounted with the groups document loaded. They follow the groups as they are created,
 * renamed and deleted, and the workspace on screen: only items whose id, title or icon changed are replaced. A
 * project group refuses a workspace of another project (`place` resolves false: an error toast).
 */
export function useMoveCommands(
  groups: GroupsDocument | null,
  active: CommandWorkspace | null,
  handlers: MoveCommandHandlers,
): void {
  const latest = useRef(handlers);
  latest.current = handlers;
  const registered = useRef(new Map<string, { signature: string; remove: () => void }>());

  useEffect(() => {
    const client = commandClient;
    if (!client) return;
    const wanted = groups ? commandsOf(groups, active) : [];
    const items = registered.current;
    const keep = new Set<string>();
    for (const command of wanted) {
      keep.add(command.id);
      const signature = signatureOf(command);
      const existing = items.get(command.id);
      if (existing?.signature === signature) continue;
      existing?.remove();
      const { groupId, name } = command;
      const remove = client.addCommandCenterItem({
        id: command.id,
        title:
          groupId === null
            ? messages.message("commands.moveBack")
            : messages.message("commands.moveTo", { name }),
        icon: command.icon,
        keywords: command.keywords,
        context: "workspace",
        async onSelect({ workspace }) {
          const { place, confirm, translate } = latest.current;
          // A pinned workspace is placed too: it then shows in Pinned and in its group.
          const ok = await place(workspace, groupId);
          // A rejected promise shows as an error toast.
          if (!ok) throw new Error(translate("commands.moveFailed"));
          confirm(groupId === null ? translate("commands.movedBack") : translate("commands.movedTo", name));
        },
      });
      items.set(command.id, { signature, remove });
    }
    for (const [id, item] of items)
      if (!keep.has(id)) {
        item.remove();
        items.delete(id);
      }
    // The workspace on screen by value: a new snapshot of the same project changes nothing.
  }, [groups, active?.projectKey, active?.projectName]);

  useEffect(
    () => () => {
      for (const item of registered.current.values()) item.remove();
      registered.current.clear();
    },
    [],
  );
}

/** What a project pin command does once picked: the view's own pin, and its feedback. */
export interface ProjectPinCommandHandlers {
  /** Pins the workspace to its project (true) or unpins it. Resolves false when the save failed. */
  pin(workspace: PluginWorkspaceSnapshot, pinned: boolean): Promise<boolean>;
  /** Shows a success toast. */
  confirm(message: string): void;
  translate(key: "commands.pinnedToProject" | "commands.unpinnedFromProject" | "commands.pinFailed"): string;
}

/**
 * Command Center items "Pin workspace to its project" and "Unpin workspace from its project" (the block at the top
 * of its project, see `shared/project-pins.ts`) for the workspace on screen, while the view is mounted.
 */
export function useProjectPinCommands(handlers: ProjectPinCommandHandlers): void {
  const latest = useRef(handlers);
  latest.current = handlers;
  useEffect(() => {
    const client = commandClient;
    if (!client) return;
    const item = (pinned: boolean) =>
      client.addCommandCenterItem({
        id: pinned ? "pin-workspace-to-project" : "unpin-workspace-from-project",
        title: messages.message(pinned ? "commands.pinToProject" : "commands.unpinFromProject"),
        icon: pinned ? "ArrowUpToLine" : "ArrowDownFromLine",
        keywords: pinned ? ["pin", "project", "top"] : ["unpin", "project"],
        context: "workspace",
        async onSelect({ workspace }) {
          const { pin, confirm, translate } = latest.current;
          // A rejected promise shows as an error toast.
          if (!(await pin(workspace, pinned))) throw new Error(translate("commands.pinFailed"));
          confirm(translate(pinned ? "commands.pinnedToProject" : "commands.unpinnedFromProject"));
        },
      });
    const removers = [item(true), item(false)];
    return () => {
      for (const remove of removers) remove();
    };
  }, []);
}

/** What a hide command does once picked: the view's own hide, and its feedback. */
export interface HideCommandHandlers {
  /** Hides the workspace (true) or unhides it. Resolves false when the save failed. */
  hide(workspace: PluginWorkspaceSnapshot, hidden: boolean): Promise<boolean>;
  /** Shows a success toast. */
  confirm(message: string): void;
  translate(key: "commands.hidden" | "commands.unhidden" | "commands.hideFailed"): string;
}

/**
 * Command Center items "Hide workspace" and "Unhide workspace" (behind its section's "Show more" until it has new
 * activity, see `shared/hidden-workspaces.ts`) for the workspace on screen, while the view is mounted.
 */
export function useHideCommands(handlers: HideCommandHandlers): void {
  const latest = useRef(handlers);
  latest.current = handlers;
  useEffect(() => {
    const client = commandClient;
    if (!client) return;
    const item = (hidden: boolean) =>
      client.addCommandCenterItem({
        id: hidden ? "hide-workspace" : "unhide-workspace",
        title: messages.message(hidden ? "commands.hide" : "commands.unhide"),
        icon: hidden ? "EyeOff" : "Eye",
        keywords: hidden ? ["hide", "show more", "clean up"] : ["unhide", "show"],
        context: "workspace",
        async onSelect({ workspace }) {
          const { hide, confirm, translate } = latest.current;
          // A rejected promise shows as an error toast.
          if (!(await hide(workspace, hidden))) throw new Error(translate("commands.hideFailed"));
          confirm(translate(hidden ? "commands.hidden" : "commands.unhidden"));
        },
      });
    const removers = [item(true), item(false)];
    return () => {
      for (const remove of removers) remove();
    };
  }, []);
}
