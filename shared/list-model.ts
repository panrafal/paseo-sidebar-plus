import type { WorkspaceIndicator } from "@getpaseo/plugin";
import type { CollapseKind, CollapseTargets } from "./collapse";
import type { Grouping, SortOrder } from "./display-settings";
import { type Filters, hasActiveFilters, labelKey, matchesFilters, matchesSearch } from "./filters";
import { type Group, type GroupsDocument, subgroupsOf, topLevelGroups } from "./groups";
import { applyStoredOrder } from "./pinned-order";
import {
  isProjectGrouping,
  isProjectNameKey,
  projectNameKey,
  projectRank,
  resolveProjectGroup,
  resolveWorkspaceOrder,
} from "./project-identity";
import { type WorkspaceActivity, capSectionItems } from "./section-cap";

/**
 * What the list shows, derived from plain data: the pure half of the sidebar list. `client/use-list-model.ts`
 * feeds it; the view only renders the tree it returns and wires interactions.
 *
 * Conventions:
 * - A **container** holds workspace rows: the Pinned section, a project, a group's (or subgroup's) own rows, or a
 *   status/label section. Its id (`ContainerId`) is `pinned`, `project:<project node key>`, `group:<group id>` or
 *   `section:<section key>`. A project node key is
 *   the `ProjectRef.key` in project grouping and `name:<name>` in project-name grouping (see
 *   `shared/project-identity.ts`). Each container has
 *   its own cap ("Show more", revealed by container id), manual order key (`orderKey`, a key of the
 *   workspace-order document; null when the container has no manual order) and collapse key.
 * - A workspace may show in several containers (label sections today), so every row has a `rowId`
 *   (`<container id>|<workspace key>`) distinct from the workspace key. Jump tracking, drag layout and the
 *   row menu owner key on row ids.
 */

/** The per-workspace fields the list is derived from; rows read their own live snapshot for the rest. */
export interface WorkspaceRecord {
  /** Workspace ref key (cross-host). */
  readonly key: string;
  readonly id: string;
  readonly hostId: string;
  /** `ProjectRef.key`, host-qualified. */
  readonly projectKey: string;
  readonly projectName: string;
  readonly labels: readonly string[];
  readonly title: string | null;
  readonly name: string;
  readonly branch: string | null;
  /** Key of the workspace whose agent created this one (same host; may be archived), or null. */
  readonly parentKey: string | null;
  readonly pinnedAt: string | null;
  readonly createdAt: string | null;
  readonly lastPromptAt: string | null;
  readonly statusEnteredAt: string | null;
  readonly indicator: WorkspaceIndicator;
  readonly background: boolean;
}

export type ContainerId = string;
export const PINNED_CONTAINER: ContainerId = "pinned";
export const projectContainerId = (projectKey: string): ContainerId => `project:${projectKey}`;
export const sectionContainerId = (sectionKey: string): ContainerId => `section:${sectionKey}`;
/** A group's own rows (workspaces placed in it directly). Also their workspace-order key. */
export const groupContainerId = (groupId: string): ContainerId => `group:${groupId}`;
export const rowIdOf = (containerId: ContainerId, workspaceKey: string): string => `${containerId}|${workspaceKey}`;

/** One workspace row in a container. */
export interface RowNode {
  readonly rowId: string;
  readonly key: string;
  readonly containerId: ContainerId;
}

/** The workspace rows of one container. */
export interface RowContainer {
  readonly id: ContainerId;
  /** Workspace-order key for "Manual order"; null when the container keeps no manual order. */
  readonly orderKey: string | null;
  /** Rows shown, the cap applied. */
  readonly rows: readonly RowNode[];
  /** Workspaces the cap hides behind "Show more". */
  readonly hidden: number;
  /** Every workspace in the container (filters applied, before the cap): counts and status roll-ups. */
  readonly keys: readonly string[];
  /** Rows can be dragged into a new order inside the container. */
  readonly reorderable: boolean;
}

/** A host project behind a project node. */
export interface ProjectMember {
  /** `ProjectRef.key`. */
  readonly key: string;
  readonly hostId: string;
}

export interface ProjectNode {
  readonly kind: "project";
  /**
   * Project node key: `ProjectRef.key`, or `name:<name>` for a merged project in project-name grouping. Also its
   * collapse id, workspace-order key, appearance key, and its key in the project order and membership.
   */
  readonly key: string;
  readonly title: string;
  /** Host of the project's (first member's) workspaces. */
  readonly hostId: string;
  /** Host projects behind the node, in host order: one in project grouping, one per host when merged. */
  readonly members: readonly ProjectMember[];
  /** Keys whose stored entries apply when the node has none of its own (see `shared/project-identity.ts`). */
  readonly fallbackKeys: readonly string[];
  /** The group or subgroup the project sits in directly; null when ungrouped. */
  readonly groupId: string | null;
  readonly collapsed: boolean;
  readonly rows: RowContainer;
  /** Most urgent status among its workspaces (null when none is more than done). */
  readonly urgent: WorkspaceIndicator | null;
}

export interface GroupNode {
  readonly kind: "group";
  readonly group: Group;
  /** The parent group id of a subgroup; null for a top-level group. */
  readonly parentId: string | null;
  readonly collapsed: boolean;
  /** Subgroups shown (a top-level group only). */
  readonly subgroups: readonly GroupNode[];
  /** Projects directly in the group. */
  readonly projects: readonly ProjectNode[];
  /** Projects of the group, its subgroups' included. */
  readonly allProjectKeys: readonly string[];
  /** Workspaces placed in the group directly (shown above its subgroups and projects). */
  readonly rows: RowContainer;
  /** The heading count: projects and workspaces placed directly in the group, subgroups' included. */
  readonly count: number;
  readonly urgent: WorkspaceIndicator | null;
}

export interface SectionNode {
  readonly kind: "section";
  /** `status:<indicator>`, `label:<label key>`, or `unlabelled`. Also its collapse id. */
  readonly key: string;
  /** Status sections: their status. */
  readonly indicator: WorkspaceIndicator | null;
  /** Label sections: the label as first written; null for status sections and Unlabelled (named by the view). */
  readonly label: string | null;
  readonly collapsed: boolean;
  readonly rows: RowContainer;
}

export interface PinnedNode {
  readonly collapsed: boolean;
  readonly rows: RowContainer;
}

/** Where one row instance of a workspace renders, and what hides it. */
export interface Placement {
  readonly rowId: string;
  readonly containerId: ContainerId;
  /** Collapsed parents hiding the row; null when none is collapsed. */
  readonly collapsed: CollapseTargets | null;
  /** The container whose cap hides the row behind "Show more"; null when the row shows. */
  readonly cappedBy: ContainerId | null;
}

export interface ListModel {
  readonly grouping: Grouping;
  /** Filters or a search narrow the list. */
  readonly filtered: boolean;
  /** Filters or a search hide every workspace while there are some. */
  readonly empty: boolean;
  readonly pinned: PinnedNode | null;
  /** Top-level groups shown (project grouping). */
  readonly groups: readonly GroupNode[];
  /** Ungrouped projects (project grouping). */
  readonly ungrouped: readonly ProjectNode[];
  /** Status or label sections (status and label grouping). */
  readonly sections: readonly SectionNode[];
  /** Projects come from several hosts and host tags are on: headings carry their host. */
  readonly multiHost: boolean;
  readonly projects: ReadonlyMap<string, ProjectNode>;
  readonly groupNodes: ReadonlyMap<string, GroupNode>;
  /** Every container shown, by id. */
  readonly containers: ReadonlyMap<ContainerId, RowContainer>;
  /** Live status per workspace key. */
  readonly indicators: ReadonlyMap<string, WorkspaceIndicator>;
  /** Project groupings: the project node a workspace belongs to (where "back to its project" sends it). */
  homeProjectOf(key: string): string | null;
  /** Project groupings: the group a workspace was placed in directly (moved out of its project); null when none. */
  workspaceGroupOf(key: string): string | null;
  /** The most recently prompted workspace on display. */
  readonly latestKey: string | null;
  /** The first row instance of a workspace, in display order; null when it is not listed. */
  placementOf(key: string | null): Placement | null;
  /**
   * Full order of a container's workspaces before filters and caps, the stored manual order applied, so a
   * drag made while filtered keeps the hidden workspaces' places.
   */
  fullOrderOf(containerId: ContainerId): readonly string[];
  /**
   * Full project order before filters, as node keys of the grouping: the mode's stored keys (offline projects'
   * kept), then the others in their current order. Store reorders with `nextProjectOrder`.
   */
  readonly fullProjectOrder: readonly string[];
  /** Displayed project keys directly in a group or subgroup (null: ungrouped), in display order. */
  projectKeysOf(groupId: string | null): readonly string[];
  /** Every section the list shows now, for the header's collapse-all button. */
  readonly shownTargets: CollapseTargets;
  /** Every section on screen is folded: the header button then expands instead. */
  readonly allCollapsed: boolean;
}

export interface ListModelInput {
  /** Every workspace, in the hosts' snapshot order. */
  readonly records: readonly WorkspaceRecord[];
  readonly grouping: Grouping;
  readonly sort: SortOrder;
  readonly manualOrder: boolean;
  readonly showBackground: boolean;
  readonly showHosts: boolean;
  /** Host server ids in configured order. */
  readonly hostOrder: readonly string[];
  readonly hostLabels: ReadonlyMap<string, string>;
  /** The filters as applied (`resolveFilters`). */
  readonly filters: Filters;
  /** The normalized search query; empty means no search. */
  readonly search: string;
  readonly groups: GroupsDocument;
  readonly workspaceOrders: Readonly<Record<string, readonly string[]>>;
  readonly pinnedOrder: readonly string[];
  isCollapsed(kind: CollapseKind, id: string): boolean;
  readonly pinnedCollapsed: boolean;
  /** Section cap limits; the caller turns them off while filtered and in status grouping. */
  readonly cap: { readonly count: number; readonly cutoff: number | null };
  /** The container is revealed past its cap. */
  isRevealed(containerId: ContainerId): boolean;
  /** The open workspace: always shows, even past a cap. */
  readonly activeKey: string | null;
}

const labelOf = (record: WorkspaceRecord) => record.title ?? record.name;

/** Newest first; workspaces without the timestamp sort last. */
function byTimeDesc(a: string | null, b: string | null): number {
  const left = a ? Date.parse(a) : Number.NaN;
  const right = b ? Date.parse(b) : Number.NaN;
  if (Number.isNaN(left)) return Number.isNaN(right) ? 0 : 1;
  if (Number.isNaN(right)) return -1;
  return right - left;
}

type Comparator = (a: WorkspaceRecord, b: WorkspaceRecord) => number;

export const SORTERS: Record<SortOrder, Comparator> = {
  name: (a, b) => labelOf(a).localeCompare(labelOf(b)),
  lastActivity: (a, b) => byTimeDesc(a.lastPromptAt, b.lastPromptAt) || SORTERS.name(a, b),
  created: (a, b) => byTimeDesc(a.createdAt, b.createdAt) || SORTERS.name(a, b),
};

/** Pinned section order, as in Paseo's sidebar: most recently pinned first. */
const byPinnedAt: Comparator = (a, b) => byTimeDesc(a.pinnedAt, b.pinnedAt) || SORTERS.name(a, b);

/** Paseo's status section row order: longest-standing status last, then project, then name. */
const byStatusTime: Comparator = (a, b) =>
  byTimeDesc(a.statusEnteredAt, b.statusEnteredAt) ||
  a.projectName.localeCompare(b.projectName) ||
  a.name.localeCompare(b.name) ||
  a.id.localeCompare(b.id);

/** Status sections in Paseo's order (`STATUS_BUCKET_ORDER`): "Ready to review" ranks above "Working". */
export const STATUS_SECTION_ORDER: readonly WorkspaceIndicator[] = ["needs_input", "failed", "attention", "running", "done"];

/** Section key for workspaces with no labels; real label keys are trimmed and never empty. */
export const UNLABELLED_SECTION = "unlabelled";

/** Paseo's workspace status priority: lower is more urgent. */
const URGENCY: Record<WorkspaceIndicator, number> = {
  needs_input: 0,
  failed: 1,
  running: 2,
  attention: 3,
  done: 4,
};

/** The most urgent status among the workspaces; null when none is more than "done". */
export function mostUrgent(
  keys: readonly string[],
  indicators: ReadonlyMap<string, WorkspaceIndicator>,
): WorkspaceIndicator | null {
  let best: WorkspaceIndicator | null = null;
  for (const key of keys) {
    const indicator = indicators.get(key);
    if (indicator && indicator !== "done" && (best === null || URGENCY[indicator] < URGENCY[best])) best = indicator;
  }
  return best;
}

/** Records sorted with a stable sort (ties keep snapshot order, as the SDK's `orderBy` does). */
function sorted(records: readonly WorkspaceRecord[], comparator: Comparator): WorkspaceRecord[] {
  return [...records].sort(comparator);
}

/** Records bucketed by a key, buckets in order of first appearance. */
function bucketize<K>(records: readonly WorkspaceRecord[], keyOf: (record: WorkspaceRecord) => K): Map<K, WorkspaceRecord[]> {
  const buckets = new Map<K, WorkspaceRecord[]>();
  for (const record of records) {
    const key = keyOf(record);
    const bucket = buckets.get(key);
    if (bucket) bucket.push(record);
    else buckets.set(key, [record]);
  }
  return buckets;
}

/** One section per label (deduplicated by label key), or Unlabelled. */
function labelSectionsOf(record: WorkspaceRecord): { key: string; title: string }[] {
  const sections = new Map<string, string>();
  for (const name of record.labels) {
    const key = labelKey(name);
    if (key && !sections.has(key)) sections.set(key, name.trim());
  }
  if (sections.size === 0) return [{ key: UNLABELLED_SECTION, title: "" }];
  return [...sections].map(([key, title]) => ({ key: `label:${key}`, title }));
}

/** Filter choices, from every workspace the list could show: projects (with their host) and labels in use. */
export interface FilterOptions {
  readonly projects: readonly { key: string; title: string; hostId: string }[];
  readonly labels: readonly { key: string; name: string }[];
}

/**
 * The filter choices. As in Paseo, the project choices are narrowed by the host filter (`activeHosts`, the
 * stored host filter restricted to known hosts). Labels are deduplicated across hosts by label key.
 */
export function filterOptionsOf(
  records: readonly WorkspaceRecord[],
  showBackground: boolean,
  activeHosts: readonly string[],
): FilterOptions {
  const listed = showBackground ? records : records.filter((record) => !record.background);
  const projects = new Map<string, { key: string; title: string; hostId: string }>();
  const labels = new Map<string, string>();
  for (const record of listed) {
    if (!projects.has(record.projectKey))
      projects.set(record.projectKey, { key: record.projectKey, title: record.projectName, hostId: record.hostId });
    for (const name of record.labels) {
      const key = labelKey(name);
      if (key && !labels.has(key)) labels.set(key, name);
    }
  }
  return {
    projects: [...projects.values()]
      .filter((project) => activeHosts.length === 0 || activeHosts.includes(project.hostId))
      .sort((a, b) => a.title.localeCompare(b.title)),
    labels: [...labels].map(([key, name]) => ({ key, name })).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

/** Builds the list: containers, their rows, caps, and the lookups the view needs for jumps and drags. */
export function buildListModel(input: ListModelInput): ListModel {
  const { grouping, groups: doc, isCollapsed } = input;
  const listed = input.showBackground ? input.records : input.records.filter((record) => !record.background);
  const filtersActive = hasActiveFilters(input.filters);
  const searching = input.search !== "";
  const filtered = filtersActive || searching;
  const matches = (record: WorkspaceRecord) =>
    (!filtersActive || matchesFilters(record, input.filters)) &&
    matchesSearch(record, input.search, input.hostLabels.get(record.hostId) ?? record.hostId);
  const shown = filtered ? listed.filter(matches) : listed;

  const indicators = new Map<string, WorkspaceIndicator>();
  const activity = new Map<string, WorkspaceActivity>();
  for (const record of listed) {
    indicators.set(record.key, record.indicator);
    activity.set(record.key, { lastPromptAt: record.lastPromptAt, createdAt: record.createdAt });
  }
  const alwaysVisible = new Set(input.activeKey ? [input.activeKey] : []);
  const fullOrders = new Map<ContainerId, readonly string[]>();
  const containers = new Map<ContainerId, RowContainer>();

  /** A container's rows, the cap applied. `keys` are in display order. */
  const container = (
    id: ContainerId,
    keys: readonly string[],
    orderKey: string | null,
    reorderable: boolean,
    capped: boolean,
  ): RowContainer => {
    const cut = capped
      ? capSectionItems(keys, (key) => key, {
          ...input.cap,
          activity,
          alwaysVisible,
          revealed: input.isRevealed(id),
        })
      : { visible: keys, hidden: 0 };
    const rows: RowContainer = {
      id,
      orderKey,
      rows: cut.visible.map((key) => ({ rowId: rowIdOf(id, key), key, containerId: id })),
      hidden: cut.hidden,
      keys,
      reorderable,
    };
    containers.set(id, rows);
    return rows;
  };

  // Pinned: most recently pinned first, then the stored drag order. As in Paseo, pins leave their project.
  const allPinned = applyStoredOrder(
    sorted(listed.filter((record) => record.pinnedAt != null), byPinnedAt).map((record) => record.key),
    input.pinnedOrder,
    (key) => key,
  );
  fullOrders.set(PINNED_CONTAINER, allPinned);
  const shownKeys = new Set(shown.map((record) => record.key));
  const pinnedKeys = allPinned.filter((key) => shownKeys.has(key));
  const allPinnedSet = new Set(allPinned);
  const pinnedSet = new Set(pinnedKeys);
  const pinned: PinnedNode | null =
    pinnedKeys.length > 0
      ? { collapsed: input.pinnedCollapsed, rows: container(PINNED_CONTAINER, pinnedKeys, null, true, false) }
      : null;

  const projects = new Map<string, ProjectNode>();
  const groupNodes = new Map<string, GroupNode>();
  /** Project groupings: each workspace's project node, and the group it was placed in directly. */
  const homes = new Map<string, string>();
  const placedIn = new Map<string, string>();
  let topGroups: GroupNode[] = [];
  let ungrouped: ProjectNode[] = [];
  let sections: SectionNode[] = [];
  let multiHost = false;
  let fullProjectOrder: string[] = [];

  if (isProjectGrouping(grouping)) {
    const byName = grouping === "projectName";
    const manual = input.manualOrder;
    const comparator = SORTERS[input.sort];
    const hostRank = new Map(input.hostOrder.map((hostId, index) => [hostId, index]));
    const rankOfHost = (hostId: string) => hostRank.get(hostId) ?? Number.MAX_SAFE_INTEGER;
    const nodeKeyOf = (record: WorkspaceRecord) => (byName ? projectNameKey(record.projectName) : record.projectKey);
    // Host projects behind each node, in host order, and each host project's display name.
    const members = new Map<string, ProjectMember[]>();
    const projectNames = new Map<string, string>();
    for (const record of listed) {
      if (projectNames.has(record.projectKey)) continue;
      projectNames.set(record.projectKey, record.projectName);
      const key = nodeKeyOf(record);
      const list = members.get(key);
      const member = { key: record.projectKey, hostId: record.hostId };
      if (list) list.push(member);
      else members.set(key, [member]);
    }
    for (const list of members.values()) list.sort((a, b) => rankOfHost(a.hostId) - rankOfHost(b.hostId));
    const membersOf = (key: string) => members.get(key) ?? [];
    const fallbacksOf = (key: string): readonly string[] =>
      byName
        ? membersOf(key).map((member) => member.key)
        : projectNames.has(key)
          ? [projectNameKey(projectNames.get(key) ?? "")]
          : [];
    const ordered = (key: string, keys: readonly string[]) => {
      const stored = manual ? resolveWorkspaceOrder(input.workspaceOrders, key, fallbacksOf(key)) : undefined;
      return stored ? applyStoredOrder(keys, stored, (entry) => entry) : keys;
    };
    const groupIds = new Set(doc.groups.map((group) => group.id));
    for (const record of listed) {
      homes.set(record.key, nodeKeyOf(record));
      const groupId = doc.workspaceMembership[record.key];
      // Stale entries (a deleted group) read as "in its project".
      if (groupId && groupIds.has(groupId)) placedIn.set(record.key, groupId);
    }
    /** Pinned and group-placed workspaces leave their project. */
    const inProject = (key: string, pinned: ReadonlySet<string>) => !pinned.has(key) && !placedIn.has(key);
    /** A group's own rows: placed workspaces in sort order, then the stored manual order. */
    const groupRows = (records: readonly WorkspaceRecord[], pinned: ReadonlySet<string>) => {
      const rows = new Map<string, string[]>();
      for (const record of records) {
        const groupId = placedIn.get(record.key);
        if (!groupId || pinned.has(record.key)) continue;
        const list = rows.get(groupId);
        if (list) list.push(record.key);
        else rows.set(groupId, [record.key]);
      }
      const stored = (groupId: string) => (manual ? input.workspaceOrders[groupContainerId(groupId)] : undefined);
      for (const [groupId, keys] of rows) {
        const order = stored(groupId);
        if (order) rows.set(groupId, [...applyStoredOrder(keys, order, (key) => key)]);
      }
      return rows;
    };
    for (const [groupId, keys] of groupRows(sorted(listed, comparator), allPinnedSet))
      fullOrders.set(groupContainerId(groupId), keys);
    const shownGroupRows = groupRows(sorted(shown, comparator), pinnedSet);
    const orderIndex = new Map(doc.projectOrder.map((key, index) => [key, index]));
    /** Node keys in the stored project order (own entry, else fallbacks); unlisted ones last, stable. */
    const byProjectOrder = (keys: readonly string[]) => {
      const ranks = new Map(keys.map((key) => [key, projectRank(orderIndex, key, fallbacksOf(key))]));
      return [...keys].sort((a, b) => (ranks.get(a) ?? 0) - (ranks.get(b) ?? 0));
    };
    // Full orders, before filters: drags made while filtered keep the hidden rows' places.
    const allBuckets = bucketize(sorted(listed, comparator), nodeKeyOf);
    for (const [key, records] of allBuckets) {
      fullOrders.set(
        projectContainerId(key),
        ordered(key, records.map((record) => record.key)).filter((entry) => inProject(entry, allPinnedSet)),
      );
    }
    // The stored keys (offline projects' included; project-name mode: its own `name:` keys only), then the rest
    // in their current order.
    const ownStored = byName ? doc.projectOrder.filter(isProjectNameKey) : doc.projectOrder;
    const storedSet = new Set(ownStored);
    fullProjectOrder = [...ownStored, ...byProjectOrder([...allBuckets.keys()]).filter((key) => !storedSet.has(key))];

    const buckets = bucketize(sorted(shown, comparator), nodeKeyOf);
    const shownProjects: ProjectNode[] = [];
    for (const key of byProjectOrder([...buckets.keys()])) {
      const records = buckets.get(key) ?? [];
      // As in Paseo's sidebar, pinned workspaces leave their project, and so do workspaces placed in a group; the
      // project stays even when all have left.
      const keys = ordered(key, records.map((record) => record.key)).filter((entry) => inProject(entry, pinnedSet));
      // While searching, projects whose matches are all pinned hide.
      if (searching && keys.length === 0) continue;
      const projectMembers = membersOf(key);
      const first = projectMembers[0];
      const fallbackKeys = fallbacksOf(key);
      const node: ProjectNode = {
        kind: "project",
        key,
        title: (first ? projectNames.get(first.key) : undefined) ?? records[0]?.projectName ?? key,
        hostId: first?.hostId ?? records[0]?.hostId ?? "",
        members: projectMembers,
        fallbackKeys,
        groupId: resolveProjectGroup(doc, key, fallbackKeys)?.id ?? null,
        collapsed: isCollapsed("projects", key),
        rows: container(projectContainerId(key), keys, key, manual, true),
        urgent: mostUrgent(keys, indicators),
      };
      projects.set(key, node);
      shownProjects.push(node);
    }
    // Merged projects span hosts: no host tags; rows show their host with the host field.
    multiHost = !byName && input.showHosts && new Set(shownProjects.map((project) => project.hostId)).size > 1;

    const groupNode = (group: Group, parentId: string | null, subgroups: GroupNode[]): GroupNode => {
      const members = shownProjects.filter((project) => project.groupId === group.id);
      const id = groupContainerId(group.id);
      const rows = container(id, shownGroupRows.get(group.id) ?? [], id, manual, true);
      const keys = [
        ...rows.keys,
        ...subgroups.flatMap((subgroup) => [...subgroup.rows.keys, ...subgroup.projects.flatMap((project) => project.rows.keys)]),
        ...members.flatMap((project) => project.rows.keys),
      ];
      const node: GroupNode = {
        kind: "group",
        group,
        parentId,
        collapsed: isCollapsed("groups", group.id),
        subgroups,
        projects: members,
        allProjectKeys: [...subgroups.flatMap((subgroup) => subgroup.allProjectKeys), ...members.map((project) => project.key)],
        rows,
        count: members.length + rows.keys.length + subgroups.reduce((sum, subgroup) => sum + subgroup.count, 0),
        urgent: mostUrgent(keys, indicators),
      };
      groupNodes.set(group.id, node);
      return node;
    };
    // While filtered or searching, groups and subgroups without a matching project hide.
    topGroups = topLevelGroups(doc).flatMap((group) => {
      const subgroups = subgroupsOf(doc, group.id)
        .map((subgroup) => groupNode(subgroup, group.id, []))
        .filter((subgroup) => !filtered || subgroup.count > 0);
      const node = groupNode(group, null, subgroups);
      return !filtered || node.count > 0 ? [node] : [];
    });

    ungrouped = shownProjects.filter((project) => project.groupId === null);
    // With several hosts, ungrouped projects cluster by host in configured order (unknown hosts last); stable.
    if (multiHost) {
      const order = new Map(input.hostOrder.map((hostId, index) => [hostId, index]));
      const rank = (project: ProjectNode) => order.get(project.hostId) ?? Number.MAX_SAFE_INTEGER;
      ungrouped = [...ungrouped].sort((a, b) => rank(a) - rank(b));
    }
  } else {
    // Status or label sections. As in Paseo, pinned workspaces stay in Pinned. Status sections follow Paseo's
    // order; label sections are alphabetical with Unlabelled last. Empty sections are left out.
    const records = sorted(shown, grouping === "status" ? byStatusTime : SORTERS[input.sort]).filter(
      (record) => !pinnedSet.has(record.key),
    );
    const byKey = new Map<string, { title: string; keys: string[] }>();
    for (const record of records) {
      const entries =
        grouping === "status" ? [{ key: `status:${record.indicator}`, title: "" }] : labelSectionsOf(record);
      for (const entry of entries) {
        const section = byKey.get(entry.key);
        if (section) section.keys.push(record.key);
        else byKey.set(entry.key, { title: entry.title, keys: [record.key] });
      }
    }
    const capped = grouping !== "status";
    const sectionNode = (key: string, indicator: WorkspaceIndicator | null, label: string | null, keys: string[]): SectionNode => ({
      kind: "section",
      key,
      indicator,
      label,
      collapsed: isCollapsed("sections", key),
      rows: container(sectionContainerId(key), keys, null, false, capped),
    });
    if (grouping === "status") {
      sections = STATUS_SECTION_ORDER.flatMap((indicator) => {
        const section = byKey.get(`status:${indicator}`);
        return section ? [sectionNode(`status:${indicator}`, indicator, null, section.keys)] : [];
      });
    } else {
      sections = [...byKey]
        .map(([key, section]) => sectionNode(key, null, key === UNLABELLED_SECTION ? null : section.title, section.keys))
        .sort((a, b) =>
          a.key === UNLABELLED_SECTION ? 1 : b.key === UNLABELLED_SECTION ? -1 : (a.label ?? "").localeCompare(b.label ?? ""),
        );
    }
  }

  // Row placements in display order; a workspace's first one is where jumps go.
  const placements = new Map<string, Placement>();
  const place = (rows: RowContainer, parents: CollapseTargets) => {
    const collapsedParents = (): CollapseTargets | null => {
      const groups = (parents.groups ?? []).filter((id) => isCollapsed("groups", id));
      const projectIds = (parents.projects ?? []).filter((id) => isCollapsed("projects", id));
      const sectionIds = (parents.sections ?? []).filter((id) => isCollapsed("sections", id));
      const pinnedFolded = parents.pinned === true && input.pinnedCollapsed;
      if (groups.length === 0 && projectIds.length === 0 && sectionIds.length === 0 && !pinnedFolded) return null;
      return {
        ...(groups.length > 0 ? { groups } : null),
        ...(projectIds.length > 0 ? { projects: projectIds } : null),
        ...(sectionIds.length > 0 ? { sections: sectionIds } : null),
        ...(pinnedFolded ? { pinned: true } : null),
      };
    };
    const collapsed = collapsedParents();
    const visible = new Set(rows.rows.map((row) => row.key));
    for (const key of rows.keys) {
      if (placements.has(key)) continue;
      placements.set(key, {
        rowId: rowIdOf(rows.id, key),
        containerId: rows.id,
        collapsed,
        cappedBy: visible.has(key) ? null : rows.id,
      });
    }
  };
  if (pinned) place(pinned.rows, { pinned: true });
  const placeProject = (project: ProjectNode, groupIds: string[]) =>
    place(project.rows, { groups: groupIds, projects: [project.key] });
  for (const group of topGroups) {
    place(group.rows, { groups: [group.group.id] });
    for (const subgroup of group.subgroups) {
      place(subgroup.rows, { groups: [subgroup.group.id, group.group.id] });
      for (const project of subgroup.projects) placeProject(project, [subgroup.group.id, group.group.id]);
    }
    for (const project of group.projects) placeProject(project, [group.group.id]);
  }
  for (const project of ungrouped) placeProject(project, []);
  for (const section of sections) place(section.rows, { sections: [section.key] });

  // The most recently prompted workspace on display (pins included).
  let latest: WorkspaceRecord | null = null;
  for (const record of shown) if (latest === null || SORTERS.lastActivity(record, latest) < 0) latest = record;

  const pinnedShowing = pinned !== null;
  const shownTargets: CollapseTargets =
    isProjectGrouping(grouping)
      ? {
          // Subgroups too: expanding a group must not leave a folded subgroup inside it.
          groups: topGroups.flatMap((group) => [group.group.id, ...group.subgroups.map((subgroup) => subgroup.group.id)]),
          projects: [...projects.keys()],
          sections: [],
          pinned: pinnedShowing,
        }
      : // Sections own their rows here, so a bulk action leaves the projects' own fold state alone.
        { groups: [], projects: [], sections: sections.map((section) => section.key), pinned: pinnedShowing };
  // Folded groups hide their projects, so those do not decide whether everything on screen is folded.
  const topLevel: { kind: CollapseKind; id: string }[] =
    isProjectGrouping(grouping)
      ? [
          ...topGroups.map((group) => ({ kind: "groups" as const, id: group.group.id })),
          ...ungrouped.map((project) => ({ kind: "projects" as const, id: project.key })),
        ]
      : sections.map((section) => ({ kind: "sections" as const, id: section.key }));
  const allCollapsed =
    (topLevel.length > 0 || pinnedShowing) &&
    topLevel.every((entry) => isCollapsed(entry.kind, entry.id)) &&
    (!pinnedShowing || input.pinnedCollapsed);

  return {
    grouping,
    filtered,
    empty: filtered && listed.length > 0 && shown.length === 0,
    pinned,
    groups: topGroups,
    ungrouped,
    sections,
    multiHost,
    projects,
    groupNodes,
    containers,
    indicators,
    homeProjectOf: (key) => homes.get(key) ?? null,
    workspaceGroupOf: (key) => placedIn.get(key) ?? null,
    latestKey: latest?.key ?? null,
    placementOf: (key) => (key ? (placements.get(key) ?? null) : null),
    fullOrderOf: (id) => fullOrders.get(id) ?? [],
    fullProjectOrder,
    projectKeysOf: (groupId) =>
      (groupId === null ? ungrouped : (groupNodes.get(groupId)?.projects ?? [])).map((project) => project.key),
    shownTargets,
    allCollapsed,
  };
}
