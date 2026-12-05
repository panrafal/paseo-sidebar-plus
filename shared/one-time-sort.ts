import { parseToken } from "./arrangement";
import { type BlockSortKey, type SortItem, bucketedName, latestOf, sortBlock, workspaceTimes } from "./block-sort";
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
 * items a filter hides take sorted slots too. A group with a predefined order of its included workspaces
 * (`GroupInclude.order`) shows them in that order always: only its arranged content sorts.
 */

export type OneTimeSort = BlockSortKey;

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
  const workspaceItem = (token: string, workspaceKey: string, parentToken: (parentKey: string) => string, name?: string): SortItem => {
    const record = records.get(workspaceKey);
    return {
      token,
      parent: showChildren && record?.parentKey ? parentToken(record.parentKey) : null,
      name: name ?? (record ? titleOf(record) : workspaceKey),
      projectRank: rankOfWorkspace(workspaceKey),
      last: record ? workspaceTimes(record).last : null,
      created: record ? workspaceTimes(record).created : null,
    };
  };
  const membersItem = (token: string, name: string, rank: number | null, members: readonly WorkspaceRecord[]): SortItem => ({
    token,
    parent: null,
    name,
    projectRank: rank,
    last: latestOf(members.map((record) => workspaceTimes(record).last)),
    created: latestOf(members.map((record) => workspaceTimes(record).created)),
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
  // A group with a predefined order keeps its included workspaces in it (see `GroupInclude.order`): nothing to sort.
  if (node.group.include.enabled && (node.group.include.order ?? "none") === "none") {
    const nameWithBucket = (token: string, title: string) => {
      const bucket = model.autoBucketOf(node.id, token);
      return bucketedName(bucket?.keyName ?? null, title);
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
          bucket ? bucketedName(bucket.keyName, bucket.name) : bucketKey,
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
