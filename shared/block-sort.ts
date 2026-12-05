/**
 * Sorting one block of a group's items (its arranged content, its included workspaces, a virtual group's rows) by a
 * key, families kept together. Shared by the group menu's one-time sort (`shared/one-time-sort.ts`) and a group's
 * predefined order of its included workspaces (`GroupInclude.order`, see `shared/list-model.ts`), so both order
 * the same way.
 */

export type BlockSortKey = "name" | "project" | "lastActivity" | "created";

/** One item of a block, in its current order. */
export interface SortItem {
  readonly token: string;
  /** The item it is a child of, within the same block; null for a top-level item. */
  readonly parent: string | null;
  readonly name: string;
  /** Position of its project in the displayed project order; null keeps the item in its slot (a subgroup). */
  readonly projectRank: number | null;
  /** Epoch ms of its (or its most recent member's) last activity; null sorts last. */
  readonly last: number | null;
  /** Epoch ms of its (or its newest member's) creation; null sorts last. */
  readonly created: number | null;
}

/** Case-insensitive, numbers by value ("#9" before "#10"). */
const collator = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

/** Newest first; missing times last. */
const newestFirst = (a: number | null, b: number | null) => (a === null ? (b === null ? 0 : 1) : b === null ? -1 : b - a);

/** Epoch ms of an ISO time; null when missing or unreadable. */
export const epochOf = (value: string | null): number | null => {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
};

/** The latest of some times; null when none is known. */
export const latestOf = (values: readonly (number | null)[]): number | null =>
  values.reduce<number | null>((best, value) => (value !== null && (best === null || value > best) ? value : best), null);

/** A workspace's sort times: last activity is its last prompt, else its creation. */
export const workspaceTimes = (record: {
  readonly lastPromptAt: string | null;
  readonly createdAt: string | null;
}): { readonly last: number | null; readonly created: number | null } => {
  const created = epochOf(record.createdAt);
  return { last: epochOf(record.lastPromptAt) ?? created, created };
};

/** A sort name with its bucket's key name first (`<key name> - <title>`), so PR buckets sort by PR number. */
export const bucketedName = (keyName: string | null, title: string): string => (keyName ? `${keyName} - ${title}` : title);

/** Siblings in the new order: a stable sort, except that items without a project rank keep their slots under "Project". */
function sortSiblings(items: readonly SortItem[], key: BlockSortKey): SortItem[] {
  if (key === "project") {
    const movable = items.filter((item) => item.projectRank !== null);
    const sorted = [...movable].sort((a, b) => (a.projectRank ?? 0) - (b.projectRank ?? 0));
    let next = 0;
    return items.map((item) => (item.projectRank === null ? item : sorted[next++]));
  }
  const compare =
    key === "name"
      ? (a: SortItem, b: SortItem) => collator(a.name, b.name)
      : key === "lastActivity"
        ? (a: SortItem, b: SortItem) => newestFirst(a.last, b.last)
        : (a: SortItem, b: SortItem) => newestFirst(a.created, b.created);
  return [...items].sort(compare);
}

/**
 * A block's tokens after the sort, each family after its parent (depth first). With `rootsFirst` the top-level
 * items come first, then the children in that order (the shape of a group's included-workspaces list). Stable:
 * items that compare equal keep their current order.
 */
export function sortBlock(items: readonly SortItem[], key: BlockSortKey, rootsFirst = false): string[] {
  const byToken = new Map(items.map((item) => [item.token, item]));
  /** The parent within the block; null when it is not there, or when following parents loops. */
  const parentOf = (item: SortItem): string | null => {
    if (item.parent === null || !byToken.has(item.parent)) return null;
    const seen = new Set([item.token]);
    for (let current: string | null = item.parent; current !== null; current = byToken.get(current)?.parent ?? null) {
      if (seen.has(current)) return null;
      seen.add(current);
      if (!byToken.has(current)) break;
    }
    return item.parent;
  };
  const children = new Map<string | null, SortItem[]>();
  for (const item of items) {
    const parent = parentOf(item);
    const list = children.get(parent);
    if (list) list.push(item);
    else children.set(parent, [item]);
  }
  const roots = sortSiblings(children.get(null) ?? [], key);
  const descendants: string[] = [];
  const order: string[] = [];
  const visit = (item: SortItem, into: string[]) => {
    into.push(item.token);
    for (const child of sortSiblings(children.get(item.token) ?? [], key)) visit(child, into);
  };
  for (const root of roots) {
    if (!rootsFirst) {
      visit(root, order);
      continue;
    }
    const family: string[] = [];
    visit(root, family);
    descendants.push(...family.slice(1));
  }
  return rootsFirst ? [...roots.map((root) => root.token), ...descendants] : order;
}
