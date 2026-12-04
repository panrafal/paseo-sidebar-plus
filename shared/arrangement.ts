import type { Grouping } from "./display-settings";

/**
 * Free arrangement of the project groupings: one mixed order per container, so groups and projects interleave at
 * the top level, and a group's placed workspaces, subgroups and projects interleave inside it.
 *
 * Stored in the groups document (`GroupsDocument.arrangement`), keyed by `arrangementKey(grouping, container)`:
 * a container is the top level (null) or a group or subgroup id; each project grouping keeps its own lists
 * (project tokens differ between them). A list holds typed tokens:
 * - `g:<group id>`: a top-level group (top level) or a subgroup (in its parent group);
 * - `p:<project node key>`: a project (`ProjectRef.key`, or `name:<name>` in project-name grouping);
 * - `w:<workspace key>`: a workspace placed in the group (every placed one, children too: a child's order among
 *   its siblings is its order here).
 *
 * Reading (`resolveArrangement`): a container without a list in the grouping reads the other grouping's list,
 * its project tokens translated (see `shared/project-identity.ts`); without either it shows the legacy order
 * (top level: groups in the groups array order, then ungrouped projects in the project order; in a group:
 * placed workspaces, then subgroups, then projects). Items a list does not name (new groups, projects or
 * placements, another device's additions) go right after the item that precedes them in that legacy order.
 * Tokens naming an item that now sits elsewhere are ignored, and dropped by the next write; tokens of items
 * not listed right now (an offline host's project, a pinned or background placed workspace) keep their slot.
 * The automatically included workspaces of a group are not part of it: they show after the arranged content.
 *
 * Sorting: the list is authoritative for every item it names, workspaces too, whatever "Manual order" says;
 * the display sort only orders items never written to it. A drag in a container writes its whole list, so
 * after the first drag there its placed workspaces keep the order they had (sorting does not move them).
 */

/** The project groupings, which keep arrangements. */
export type ArrangedGrouping = Extract<Grouping, "project" | "projectName">;

/** Key of a container's list in `GroupsDocument.arrangement`: the grouping, then the group id ("" for the top level). */
export function arrangementKey(grouping: ArrangedGrouping, groupId: string | null): string {
  return `${grouping}:${groupId ?? ""}`;
}

/** The other project grouping, whose lists a container falls back to. */
export function otherArrangedGrouping(grouping: ArrangedGrouping): ArrangedGrouping {
  return grouping === "project" ? "projectName" : "project";
}

export const groupToken = (groupId: string): string => `g:${groupId}`;
export const projectToken = (projectKey: string): string => `p:${projectKey}`;
export const workspaceToken = (workspaceKey: string): string => `w:${workspaceKey}`;

export type ArrangementItem =
  | { readonly kind: "group"; readonly key: string }
  | { readonly kind: "project"; readonly key: string }
  | { readonly kind: "workspace"; readonly key: string };

/** The item a token names; null for an unknown token kind. */
export function parseToken(token: string): ArrangementItem | null {
  const key = token.slice(2);
  if (key === "" || token[1] !== ":") return null;
  switch (token[0]) {
    case "g":
      return { kind: "group", key };
    case "p":
      return { kind: "project", key };
    case "w":
      return { kind: "workspace", key };
    default:
      return null;
  }
}

/**
 * The other grouping's list read in this one: project tokens become this grouping's project tokens
 * (`projectAliases`: none when the project is unknown, several when one name stands for projects on several
 * hosts); group and workspace tokens stay. Duplicates are left to `resolveArrangement`.
 */
export function translateArrangement(tokens: readonly string[], projectAliases: (key: string) => readonly string[]): string[] {
  return tokens.flatMap((token) => {
    const item = parseToken(token);
    if (!item) return [];
    return item.kind === "project" ? projectAliases(item.key).map(projectToken) : [token];
  });
}

/**
 * A container's full order. `legacy`: every item the container holds now (filters ignored), in the legacy order;
 * `stored`: its list (or the translated fallback), if any; `keep`: whether a stored token that is not in `legacy`
 * still holds a slot (an item away right now that still belongs here). Stored items keep their stored order;
 * every other item goes right after its predecessor in `legacy` (first when it has none).
 */
export function resolveArrangement(
  legacy: readonly string[],
  stored: readonly string[] | undefined,
  keep: (token: string) => boolean = () => false,
): string[] {
  if (!stored || stored.length === 0) return [...new Set(legacy)];
  const present = new Set(legacy);
  const result: string[] = [];
  const placed = new Set<string>();
  for (const token of stored) {
    if (placed.has(token) || !(present.has(token) || keep(token))) continue;
    placed.add(token);
    result.push(token);
  }
  let previous: string | null = null;
  for (const token of legacy) {
    if (!placed.has(token)) {
      placed.add(token);
      result.splice(previous === null ? 0 : result.indexOf(previous) + 1, 0, token);
    }
    previous = token;
  }
  return result;
}

/**
 * The full order after a drop: `visibleOrder` is the container's visible items in their new order (from a drag
 * among the visible siblings, the moved item possibly new to the container). Visible items already in `full`
 * take their slots in the new order; hidden ones keep theirs (as `mergeVisibleOrder`); a new item goes right
 * after the visible item before it (or before the one after it, when it leads).
 */
export function arrangeVisible(full: readonly string[], visibleOrder: readonly string[]): string[] {
  const inFull = new Set(full);
  const known = visibleOrder.filter((token) => inFull.has(token));
  const knownSet = new Set(known);
  let next = 0;
  const merged = full.map((token) => (knownSet.has(token) ? known[next++] : token));
  visibleOrder.forEach((token, index) => {
    if (inFull.has(token)) return;
    const before = visibleOrder[index - 1];
    if (before !== undefined && merged.includes(before)) {
      merged.splice(merged.indexOf(before) + 1, 0, token);
      return;
    }
    const after = visibleOrder.slice(index + 1).find((entry) => merged.includes(entry));
    merged.splice(after === undefined ? merged.length : merged.indexOf(after), 0, token);
  });
  return [...new Set(merged)];
}

/** The groups array with the groups named in `order` (tokens) swapped into their own slots in that order; others stay. */
export function withGroupOrder<T extends { readonly id: string }>(groups: readonly T[], order: readonly string[]): T[] {
  const ids = order.flatMap((token) => {
    const item = parseToken(token);
    return item?.kind === "group" ? [item.key] : [];
  });
  const byId = new Map(groups.map((group) => [group.id, group]));
  const ordered = [...new Set(ids)].filter((id) => byId.has(id));
  const listed = new Set(ordered);
  let next = 0;
  return groups.map((group) => (listed.has(group.id) ? (byId.get(ordered[next++]) as T) : group));
}
