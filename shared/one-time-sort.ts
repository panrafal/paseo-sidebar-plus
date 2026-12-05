import { parseToken } from "./arrangement";
import {
  type GroupNode,
  type ListModel,
  type WorkspaceRecord,
  autoContainerId,
  virtualGroupContainerId,
} from "./list-model";

/**
 * A group's one-time sort (the group ⋮ menu's "Sort by", with "Manual order" on): rewrites the stored manual orders
 * of the group's blocks once, so the user keeps dragging from the sorted state. Each block sorts on its own: the
 * group's arranged content (placed workspaces, subgroups and projects; a project group's placed workspaces), its
 * included workspaces (plain rows and virtual groups mixed), and the rows inside each virtual group. Children sort
 * among their siblings by the same key, and families move with their parent.
 *
 * The sort is stable: items that compare equal keep their current order, so sorting by name and then by project
 * orders by project, then name. It reads every item of a block (the full orders, filters and caps ignored), so
 * items a filter hides take sorted slots too.
 */

export type OneTimeSort = "name" | "project" | "lastActivity" | "created";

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

const collator = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

/** Newest first; missing times last. */
const newestFirst = (a: number | null, b: number | null) => (a === null ? (b === null ? 0 : 1) : b === null ? -1 : b - a);

/** Siblings in the new order: a stable sort, except that items without a project rank keep their slots under "Project". */
function sortSiblings(items: readonly SortItem[], key: OneTimeSort): SortItem[] {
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
 * items come first, then the children in that order (the shape of a group's included-workspaces list).
 */
export function sortBlock(items: readonly SortItem[], key: OneTimeSort, rootsFirst = false): string[] {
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

/** What a group's sort reads besides the model. */
export interface GroupSortContext {
  readonly model: Pick<ListModel, "arrangementOf" | "fullOrderOf" | "homeProjectOf" | "autoBucketOf" | "projects" | "groupNodes">;
  readonly records: ReadonlyMap<string, WorkspaceRecord>;
  /** "Group child workspaces": children sort among their siblings, under their parent. */
  readonly showChildren: boolean;
  /** A group's name by id (subgroups in the arranged content). */
  groupName(groupId: string): string;
}

/**
 * The new stored orders: the group's arrangement (null when it has no arranged content or keeps its order) and the
 * workspace-order lists that change.
 */
export interface GroupSortPlan {
  readonly arrangement: string[] | null;
  readonly orders: Record<string, string[]>;
}

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((token, index) => token === b[index]);

const time = (value: string | null): number | null => {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
};
const latestOf = (values: readonly (number | null)[]): number | null =>
  values.reduce<number | null>((best, value) => (value !== null && (best === null || value > best) ? value : best), null);

/** The one-time sort of a group node's blocks by `key` (see the module comment). */
export function planGroupSort(context: GroupSortContext, node: GroupNode, key: OneTimeSort): GroupSortPlan {
  const { model, records, showChildren } = context;
  // The displayed project order, flattened: the top level's arrangement, groups and subgroups opened in place.
  const projectRank = new Map<string, number>();
  const walk = (groupId: string | null, depth: number) => {
    for (const token of model.arrangementOf(groupId)) {
      const item = parseToken(token);
      if (item?.kind === "project" && !projectRank.has(item.key)) projectRank.set(item.key, projectRank.size);
      if (item?.kind === "group" && depth < 2) walk(item.key, depth + 1);
    }
  };
  walk(null, 0);
  const rankOfWorkspace = (workspaceKey: string): number => {
    const home = model.homeProjectOf(workspaceKey);
    return home === null ? Number.MAX_SAFE_INTEGER : (projectRank.get(home) ?? Number.MAX_SAFE_INTEGER);
  };
  const titleOf = (record: WorkspaceRecord) => record.title ?? record.name;
  const lastOf = (record: WorkspaceRecord) => time(record.lastPromptAt) ?? time(record.createdAt);
  const workspaceItem = (token: string, workspaceKey: string, parentToken: (parentKey: string) => string, name?: string): SortItem => {
    const record = records.get(workspaceKey);
    return {
      token,
      parent: showChildren && record?.parentKey ? parentToken(record.parentKey) : null,
      name: name ?? (record ? titleOf(record) : workspaceKey),
      projectRank: rankOfWorkspace(workspaceKey),
      last: record ? lastOf(record) : null,
      created: record ? time(record.createdAt) : null,
    };
  };
  const membersItem = (token: string, name: string, rank: number | null, members: readonly WorkspaceRecord[]): SortItem => ({
    token,
    parent: null,
    name,
    projectRank: rank,
    last: latestOf(members.map(lastOf)),
    created: latestOf(members.map((record) => time(record.createdAt))),
  });
  const projectMembers = (projectKey: string) =>
    [...records.values()].filter((record) => model.homeProjectOf(record.key) === projectKey);

  // The arranged content: placed workspaces (children under their parent), subgroups and projects.
  const groupId = node.group.id;
  const arranged = model.arrangementOf(groupId);
  const arrangedItems = arranged.flatMap((token): SortItem[] => {
    const item = parseToken(token);
    if (!item) return [];
    if (item.kind === "workspace") return [workspaceItem(token, item.key, (parentKey) => `w:${parentKey}`)];
    if (item.kind === "project") {
      const title = model.projects.get(item.key)?.title ?? item.key.replace(/^name:/, "");
      return [membersItem(token, title, projectRank.get(item.key) ?? Number.MAX_SAFE_INTEGER, projectMembers(item.key))];
    }
    // A subgroup: its placed workspaces and its projects' workspaces.
    const members = model.arrangementOf(item.key).flatMap((inner) => {
      const entry = parseToken(inner);
      if (entry?.kind === "workspace") return records.get(entry.key) ?? [];
      return entry?.kind === "project" ? projectMembers(entry.key) : [];
    });
    return [membersItem(token, context.groupName(item.key), null, members)];
  });
  const sortedArrangement = sortBlock(arrangedItems, key);
  const arrangement = arrangedItems.length > 0 && !same(sortedArrangement, arranged) ? sortedArrangement : null;

  const orders: Record<string, string[]> = {};
  if (node.group.include.enabled) {
    const nameWithBucket = (token: string, title: string) => {
      const bucket = model.autoBucketOf(node.id, token);
      return bucket ? `${bucket.keyName} - ${title}` : title;
    };
    const autoList = model.fullOrderOf(autoContainerId(node.id));
    const autoItems = autoList.map((token): SortItem => {
      if (token.startsWith("vg:")) {
        const bucketKey = token.slice(3);
        const members = model.fullOrderOf(virtualGroupContainerId(node.id, bucketKey)).flatMap((member) => records.get(member) ?? []);
        const bucket = model.autoBucketOf(node.id, token);
        const first = members[0];
        return membersItem(
          token,
          bucket ? `${bucket.keyName} - ${bucket.name}` : bucketKey,
          first ? rankOfWorkspace(first.key) : Number.MAX_SAFE_INTEGER,
          members,
        );
      }
      const record = records.get(token);
      return workspaceItem(token, token, (parentKey) => parentKey, nameWithBucket(token, record ? titleOf(record) : token));
    });
    const sortedAuto = sortBlock(autoItems, key, true);
    if (autoItems.length > 0 && !same(sortedAuto, autoList)) orders[autoContainerId(groupId)] = sortedAuto;
    for (const token of autoList) {
      if (!token.startsWith("vg:")) continue;
      const bucketKey = token.slice(3);
      const members = model.fullOrderOf(virtualGroupContainerId(node.id, bucketKey));
      const items = members.map((member) => {
        const record = records.get(member);
        return workspaceItem(member, member, (parentKey) => parentKey, nameWithBucket(member, record ? titleOf(record) : member));
      });
      const sorted = sortBlock(items, key);
      if (items.length > 0 && !same(sorted, members)) orders[virtualGroupContainerId(groupId, bucketKey)] = sorted;
    }
  }
  return { arrangement, orders };
}
