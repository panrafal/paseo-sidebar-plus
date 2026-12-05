import { resolveWorkspaceOrder } from "./project-identity";

/**
 * Workspaces pinned to their project (`GroupsDocument.projectPins`): a block at the top of the project, always in
 * its stored (manual) order, above a divider; the project's other workspaces follow in the selected order. This
 * is not Paseo's pin (the Pinned section): a workspace can be both, and then shows in both places.
 *
 * Storage: an ordered list of workspace keys per project key, host-scoped. As the other per-project entries (see
 * `shared/project-identity.ts`), a list is stored under the key of the grouping it was made in: `ProjectRef.key` in
 * "Project" grouping (and in status and label grouping, which have no project headings), `name:<name>` in
 * "Project name" grouping. Reading falls back: a merged project without its own list takes its member projects'
 * lists, concatenated in host order; a host project without one takes its name's list. Writing touches only the
 * current mode's key. Keys of archived workspaces (on hosts whose workspaces are loaded) are ignored, and every
 * list drops them on the next write.
 *
 * With "Group child workspaces", a child shows with its parent: under a pinned parent it is in the block (its
 * own pin then has no effect), under an unpinned one it is not. A child is pinned on its own only where its parent
 * does not show with it (it is then a top-level row of its project). A workspace placed in a group keeps its
 * project pin in storage; it shows again once the workspace is back in its project. *
 * A list also holds the project's pinned project groups (`g:<group id>`, see `projectGroupToken`), among its
 * workspaces: a project group pins and unpins like a workspace row. Reading keeps only the tokens of project groups
 * the project shows (see `projectGroupsOf`); a deleted group's token goes with the group.
 */

export type ProjectPins = Readonly<Record<string, readonly string[]>>;

/** The stored pinned list of a project node: its own entry, else its fallbacks' (see the module comment). */
export function resolveProjectPins(pins: ProjectPins, key: string, fallbackKeys: readonly string[]): readonly string[] {
  return resolveWorkspaceOrder(pins, key, fallbackKeys) ?? [];
}

/**
 * The pinned lists after storing `list` for the project `key` (the current grouping's key): every list drops
 * workspaces `isGone` (archived), and an empty list is stored only when a fallback would otherwise pin
 * workspaces again.
 */
export function withProjectPins(
  pins: ProjectPins,
  key: string,
  fallbackKeys: readonly string[],
  list: readonly string[],
  isGone: (workspaceKey: string) => boolean,
): Record<string, string[]> {
  const next: Record<string, string[]> = {};
  for (const [entry, keys] of Object.entries(pins)) {
    if (entry === key) continue;
    const kept = keys.filter((workspaceKey) => !isGone(workspaceKey));
    // A list emptied by archived workspaces goes rather than hide its fallbacks.
    if (kept.length > 0 || keys.length === 0) next[entry] = kept;
  }
  const own = [...new Set(list)].filter((workspaceKey) => !isGone(workspaceKey));
  if (own.length > 0 || resolveProjectPins(next, key, fallbackKeys).length > 0) next[key] = own;
  return next;
}

/** `list` with `workspaceKey` pinned: at `index` (into the list), or at the end; a pinned one moves there. */
export function withPin(list: readonly string[], workspaceKey: string, index?: number): string[] {
  const others = list.filter((entry) => entry !== workspaceKey);
  const at = index === undefined ? others.length : Math.max(0, Math.min(index, others.length));
  return [...others.slice(0, at), workspaceKey, ...others.slice(at)];
}

/** `list` without `workspaceKey`. */
export function withoutPin(list: readonly string[], workspaceKey: string): string[] {
  return list.filter((entry) => entry !== workspaceKey);
}
