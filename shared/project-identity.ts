import type { Grouping } from "./display-settings";
import type { Group, GroupsDocument } from "./groups";

/**
 * Project identity in the two project groupings, and how placements made in one carry over to the other.
 *
 * "Project" grouping keys a project by its host-qualified `ProjectRef.key`. "Project name" grouping merges
 * projects with the same display name across hosts into one project keyed `name:<trimmed lower-cased name>`.
 * Group membership, project order, manual workspace order, appearance and collapse state are stored under
 * the key of the mode they were made in, in the same documents. Reading falls back to the other mode's
 * entries (`fallbackKeys`): in project-name mode a merged project's own `name:` entry wins, else the first
 * member project (in host order) that has one; in project mode a project's own entry wins, else the `name:`
 * entry of its display name. Writing touches only the mode's own key, so switching back never loses or
 * overwrites the other mode's placement.
 */

const NAME_PREFIX = "name:";

/** The key of the merged project for a display name. */
export function projectNameKey(displayName: string): string {
  return `${NAME_PREFIX}${displayName.trim().toLowerCase()}`;
}

export function isProjectNameKey(key: string): boolean {
  return key.startsWith(NAME_PREFIX);
}

/** Project and project-name grouping: projects, groups and subgroups. */
export function isProjectGrouping(grouping: Grouping): boolean {
  return grouping === "project" || grouping === "projectName";
}

/**
 * Membership value meaning "ungrouped on purpose". Written instead of removing an entry when a fallback
 * would otherwise place the project (or workspace) in a group again; reads as ungrouped everywhere.
 */
export const EXPLICITLY_UNGROUPED = "";

/** The first key, own key first, holding an entry. */
export function resolveEntry<T>(
  key: string,
  fallbackKeys: readonly string[],
  lookup: (key: string) => T | undefined,
): T | undefined {
  const own = lookup(key);
  if (own !== undefined) return own;
  for (const fallback of fallbackKeys) {
    const value = lookup(fallback);
    if (value !== undefined) return value;
  }
  return undefined;
}

/** A membership entry: a group that exists, or "ungrouped on purpose". Stale group ids read as no entry. */
export function membershipEntry(doc: GroupsDocument, key: string): Group | null | undefined {
  if (!Object.hasOwn(doc.membership, key)) return undefined;
  const groupId = doc.membership[key];
  if (groupId === EXPLICITLY_UNGROUPED) return null;
  return doc.groups.find((entry) => entry.id === groupId) ?? undefined;
}

/** The group a project shows in, after fallbacks; null when ungrouped. */
export function resolveProjectGroup(doc: GroupsDocument, key: string, fallbackKeys: readonly string[]): Group | null {
  return resolveEntry(key, fallbackKeys, (entry) => membershipEntry(doc, entry)) ?? null;
}

/** The membership after moving a project into a group (null: ungrouped), writing only its own key. */
export function withProjectMembership(
  doc: GroupsDocument,
  key: string,
  groupId: string | null,
  fallbackKeys: readonly string[],
): Record<string, string> {
  const { [key]: _previous, ...rest } = doc.membership;
  if (groupId) return { ...rest, [key]: groupId };
  // Ungrouping: drop the entry, unless a fallback would put the project back into a group.
  let fallback: Group | null | undefined;
  for (const entry of fallbackKeys) {
    fallback = membershipEntry(doc, entry);
    if (fallback !== undefined) break;
  }
  return fallback ? { ...rest, [key]: EXPLICITLY_UNGROUPED } : rest;
}

/**
 * The rank of a project in the stored project order: its own entry, else the earliest of its fallbacks;
 * unlisted projects rank last.
 */
export function projectRank(order: ReadonlyMap<string, number>, key: string, fallbackKeys: readonly string[]): number {
  const own = order.get(key);
  if (own !== undefined) return own;
  let best = Number.MAX_SAFE_INTEGER;
  for (const fallback of fallbackKeys) best = Math.min(best, order.get(fallback) ?? Number.MAX_SAFE_INTEGER);
  return best;
}

/**
 * The stored manual workspace order of a project: its own entry, else its fallbacks'. A merged project
 * without its own order combines its members' orders (workspace keys are unique across hosts).
 */
export function resolveWorkspaceOrder(
  orders: Readonly<Record<string, readonly string[]>>,
  key: string,
  fallbackKeys: readonly string[],
): readonly string[] | undefined {
  const own = orders[key];
  if (own) return own;
  if (isProjectNameKey(key)) {
    const combined = fallbackKeys.flatMap((fallback) => orders[fallback] ?? []);
    return combined.length > 0 ? combined : undefined;
  }
  return resolveEntry(key, fallbackKeys, (entry) => orders[entry]);
}

/**
 * The project order to store after a reorder made in `grouping`; `merged` is the mode's full project order
 * (see `ListModel.fullProjectOrder`) with the new visible order merged in. Project mode stores it as is (it
 * keeps every stored key); project-name mode stores the whole merged order as `name:` keys after the host
 * keys, so every merged project then ranks by its own entry.
 */
export function nextProjectOrder(grouping: Grouping, stored: readonly string[], merged: readonly string[]): string[] {
  if (grouping !== "projectName") return [...merged];
  return [...stored.filter((key) => !isProjectNameKey(key)), ...merged.filter(isProjectNameKey)];
}

/**
 * The workspace membership after placing a workspace in a group, or back in its project (`groupId` null). Back
 * in its project drops the entry, or stores "" when `inherited` (the group it would follow its parent into) is
 * set. Entries naming a deleted group, or a workspace `isGone` (archived), are dropped on the way.
 */
export function withWorkspaceMembership(
  doc: GroupsDocument,
  workspaceKey: string,
  groupId: string | null,
  inherited: string | null,
  isGone: (workspaceKey: string) => boolean,
): Record<string, string> {
  const groupIds = new Set(doc.groups.map((group) => group.id));
  const next: Record<string, string> = {};
  for (const [key, value] of Object.entries(doc.workspaceMembership)) {
    if (key === workspaceKey || isGone(key)) continue;
    if (value !== EXPLICITLY_UNGROUPED && !groupIds.has(value)) continue;
    next[key] = value;
  }
  if (groupId) next[workspaceKey] = groupId;
  else if (inherited) next[workspaceKey] = EXPLICITLY_UNGROUPED;
  return next;
}
