import { useCallback } from "react";
import { type ArrangedGrouping, arrangementKey, withGroupOrder } from "../shared/arrangement";
import {
  EMPTY_GROUPS,
  type Group,
  type GroupsDocument,
  groupsSettings,
  isProjectGroup,
  parentOf,
  projectGroupToken,
} from "../shared/groups";
import { withProjectMembership, withWorkspaceMembership } from "../shared/project-identity";
import { withProjectPins } from "../shared/project-pins";
import { useOptimisticSettings } from "./optimistic-settings";

/**
 * Editable group fields; the id is assigned on create and never changes, the parent changes by moving, and a
 * project group's project is set on create and never changes.
 */
export type GroupDraft = Omit<Group, "id" | "parentId" | "projectKey">;

function newGroupId(): string {
  return `g${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Host-scoped groups document (shared across devices) plus an atomic updater and group actions. Changes show
 * at once (`useOptimisticSettings`); `state` is the stored document's state (status, save error).
 */
export function useGroups() {
  const { stored: state, values, save } = useOptimisticSettings(groupsSettings);
  const groups = values ?? EMPTY_GROUPS;
  const update = useCallback(
    (patch: (doc: GroupsDocument) => GroupsDocument): Promise<boolean> =>
      values === null ? Promise.resolve(false) : save(patch(values)),
    [values, save],
  );
  /**
   * Appends a group at the end of the display order; with `parentId`, as the last subgroup of that top-level group;
   * with `projectKey` (a project node key), as a group inside that project (see `isProjectGroup`).
   */
  const createGroup = useCallback(
    (draft: GroupDraft, parentId: string | null = null, projectKey: string | null = null): Promise<boolean> =>
      update((doc) => ({
        ...doc,
        groups: [...doc.groups, { ...draft, id: newGroupId(), parentId: projectKey ? null : parentId, projectKey }],
      })),
    [update],
  );
  const updateGroup = useCallback(
    (id: string, draft: GroupDraft): Promise<boolean> =>
      update((doc) => ({
        ...doc,
        groups: doc.groups.map((entry) => (entry.id === id ? { ...entry, ...draft, id } : entry)),
      })),
    [update],
  );
  /**
   * Removes the group. A subgroup's projects move up to its parent group; a top-level group's projects
   * become ungrouped and its subgroups become top-level groups. A project group's workspaces go back to their
   * project, and its pin goes from the project's pinned lists.
   */
  const deleteGroup = useCallback(
    (id: string): Promise<boolean> =>
      update((doc) => {
        const target = doc.groups.find((entry) => entry.id === id);
        const parentId = target ? (parentOf(doc, target)?.id ?? null) : null;
        const token = projectGroupToken(id);
        const projectPins =
          target && isProjectGroup(target)
            ? Object.fromEntries(Object.entries(doc.projectPins).map(([key, list]) => [key, list.filter((entry) => entry !== token)]))
            : doc.projectPins;
        const reassign = (entries: Record<string, string>) => {
          const next: Record<string, string> = {};
          for (const [key, groupId] of Object.entries(entries)) {
            if (groupId !== id) next[key] = groupId;
            else if (parentId) next[key] = parentId;
          }
          return next;
        };
        // Its own arrangements go; its token in its parent's reads as stale until the next write there.
        const arrangement = Object.fromEntries(
          Object.entries(doc.arrangement).filter(([key]) => key.slice(key.indexOf(":") + 1) !== id),
        );
        return {
          ...doc,
          groups: doc.groups
            .filter((entry) => entry.id !== id)
            .map((entry) => (entry.parentId === id ? { ...entry, parentId: null } : entry)),
          membership: reassign(doc.membership),
          workspaceMembership: reassign(doc.workspaceMembership),
          arrangement,
          projectPins,
        };
      }),
    [update],
  );
  /**
   * Makes a group a subgroup of the top-level group `parentId` (last among its subgroups), or top-level
   * (last among top-level groups) when null. Only a group without subgroups can become a subgroup.
   */
  const moveGroup = useCallback(
    (id: string, parentId: string | null): Promise<boolean> =>
      update((doc) => {
        const moved = doc.groups.find((entry) => entry.id === id);
        // A project group stays in its project.
        if (!moved || moved.parentId === parentId || isProjectGroup(moved)) return doc;
        if (parentId !== null) {
          const parent = doc.groups.find((entry) => entry.id === parentId);
          if (!parent || parent.id === id || isProjectGroup(parent) || parentOf(doc, parent) !== null) return doc;
          if (doc.groups.some((entry) => entry.parentId === id && parentOf(doc, entry)?.id === id)) return doc;
        }
        const others = doc.groups.filter((entry) => entry.id !== id);
        return { ...doc, groups: [...others, { ...moved, parentId }] };
      }),
    [update],
  );
  /**
   * Moves a project (a project node key, see `shared/project-identity.ts`) into a group, or ungroups it when
   * `groupId` is null. Writes only the project's own key; `fallbackKeys` decide whether ungrouping must be
   * stored explicitly.
   */
  const moveProject = useCallback(
    (projectKey: string, groupId: string | null, fallbackKeys: readonly string[] = []): Promise<boolean> =>
      update((doc) => ({ ...doc, membership: withProjectMembership(doc, projectKey, groupId, fallbackKeys) })),
    [update],
  );
  /**
   * Places a workspace directly in a group, or back in its project when `groupId` is null (stored as "" when
   * `inherited`, the group it would otherwise follow its parent into, is set). Stale entries (deleted groups,
   * workspaces `isGone`) are dropped in the same save.
   */
  const moveWorkspace = useCallback(
    (
      workspaceKey: string,
      groupId: string | null,
      inherited: string | null,
      isGone: (workspaceKey: string) => boolean,
    ): Promise<boolean> =>
      update((doc) => ({
        ...doc,
        workspaceMembership: withWorkspaceMembership(doc, workspaceKey, groupId, inherited, isGone),
      })),
    [update],
  );
  /**
   * Places several workspaces at once (selection mode's Move), each as `moveWorkspace` does, in one save.
   */
  const moveWorkspaces = useCallback(
    (
      moves: readonly { readonly workspaceKey: string; readonly groupId: string | null; readonly inherited: string | null }[],
      isGone: (workspaceKey: string) => boolean,
    ): Promise<boolean> =>
      update((doc) =>
        moves.reduce(
          (next, move) => ({
            ...next,
            workspaceMembership: withWorkspaceMembership(next, move.workspaceKey, move.groupId, move.inherited, isGone),
          }),
          doc,
        ),
      ),
    [update],
  );
  /**
   * Stores the arrangement of the top level (null) or a group in `grouping` (see `shared/arrangement.ts`), after
   * `patch` (a project or workspace moving into it), in one save. The groups array takes the new order of the
   * groups in it, so menus listing groups follow the display.
   */
  const arrange = useCallback(
    (
      grouping: ArrangedGrouping,
      groupId: string | null,
      order: string[],
      patch?: (doc: GroupsDocument) => GroupsDocument,
    ): Promise<boolean> =>
      update((doc) => {
        const base = patch ? patch(doc) : doc;
        return {
          ...base,
          groups: withGroupOrder(base.groups, order),
          arrangement: { ...base.arrangement, [arrangementKey(grouping, groupId)]: order },
        };
      }),
    [update],
  );
  /**
   * Stores the workspaces pinned to a project (its node key in the current grouping, see `shared/project-pins.ts`),
   * in order. Archived workspaces (`isGone`) are dropped from every list in the same save.
   */
  const setProjectPins = useCallback(
    (
      projectKey: string,
      fallbackKeys: readonly string[],
      list: readonly string[],
      isGone: (workspaceKey: string) => boolean,
    ): Promise<boolean> =>
      update((doc) => ({ ...doc, projectPins: withProjectPins(doc.projectPins, projectKey, fallbackKeys, list, isGone) })),
    [update],
  );
  return {
    state,
    groups,
    update,
    createGroup,
    updateGroup,
    deleteGroup,
    moveGroup,
    moveProject,
    moveWorkspace,
    moveWorkspaces,
    arrange,
    setProjectPins,
  };
}
