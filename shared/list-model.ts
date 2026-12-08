import type { WorkspaceIndicator } from "@getpaseo/plugin";
import {
  type ArrangedGrouping,
  arrangementKey,
  groupToken,
  otherArrangedGrouping,
  parseToken,
  projectToken,
  resolveArrangement,
  translateArrangement,
  workspaceToken,
} from "./arrangement";
import {
  type Bucket,
  type CompiledInclude,
  type PullRequestIdentity,
  bucketKeyName,
  bucketOf,
  bucketPrefix,
  compileInclude,
  stackBucketTitle,
  matchesInclude,
  qualifiesForGroupBy,
} from "./auto-include";
import { type BlockSortKey, type SortItem, bucketedName, latestOf, sortBlock, workspaceTimes } from "./block-sort";
import type { CollapseKind, CollapseTargets } from "./collapse";
import type { Grouping, SortOrder } from "./display-settings";
import { type Filters, hasActiveFilters, labelKey, matchesFilters } from "./filters";
import {
  type Group,
  type GroupOrder,
  type GroupsDocument,
  isProjectGroup,
  groupExcludeOf,
  ownsWorkspace,
  parentOf as parentGroupOf,
  projectGroupIdOf,
  projectGroupToken,
  projectGroupsOf,
  subgroupsOf,
  topLevelGroups,
  groupOrderOf,
} from "./groups";
import { applyStoredOrder } from "./pinned-order";
import {
  EXPLICITLY_UNGROUPED,
  isProjectGrouping,
  isProjectNameKey,
  membershipEntry,
  projectNameKey,
  projectRank,
  resolveProjectGroup,
  resolveWorkspaceOrder,
} from "./project-identity";
import { type HiddenStamps, lastActivityOf, stillHides } from "./hidden-workspaces";
import { resolveProjectPins } from "./project-pins";
import { searchScore } from "./search";
import { type WorkspaceActivity, capSectionItems } from "./section-cap";

/**
 * What the list shows, derived from plain data: the pure half of the sidebar list. `client/use-list-model.ts`
 * feeds it; the view only renders the tree it returns and wires interactions.
 *
 * Conventions:
 * - A **container** holds workspace rows: the Pinned section, a project (its pinned block and its other rows are
 *   two containers), a group's (or subgroup's, or project group's) own rows, or a
 *   status/label section, or the workspaces a group includes automatically. Its id (`ContainerId`) is `pinned`,
 *   `project:<project node key>`, `group:<group id>`, `group:<group id>:auto`, `group:<group id>:vg:<bucket key>` (a
 *   virtual group: a sub-group of the included workspaces) or `section:<section key>`. A project node key is
 *   the `ProjectRef.key` in project grouping and `name:<name>` in project-name grouping (see
 *   `shared/project-identity.ts`). Each container has
 *   its own cap ("Show more", revealed by container id), manual order key (`orderKey`, a key of the
 *   workspace-order document; null when the container has no manual order) and collapse key.
 * - A workspace may show in several containers (label sections, groups including it automatically), so every row has a `rowId`
 *   (`<container id>|<workspace key>`) distinct from the workspace key. Jump tracking, drag layout and the
 *   row menu owner key on row ids.
 * - A **project group** (`Group.projectKey`, see `shared/groups.ts`) shows inside a project node, among the project's
 *   rows: in its pinned block or below it, like a workspace row. One group can show in two project nodes (in "Project"
 *   grouping, a group made under a name's key shows in each host project of that name, with that project's
 *   workspaces), so its node has an instance id (`GroupNode.id`): the group id under the project that owns it, else
 *   `<group id>@<project node key>`. Its containers are keyed by the instance id; stored orders and collapse state
 *   by the group id.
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
/** The workspaces pinned to a project (see `shared/project-pins.ts`): the block at the top of the project. */
export const projectPinsContainerId = (projectKey: string): ContainerId => `project:${projectKey}:pins`;
export const sectionContainerId = (sectionKey: string): ContainerId => `section:${sectionKey}`;
/** A group's own rows (workspaces placed in it directly). Also their workspace-order key. */
export const groupContainerId = (groupId: string): ContainerId => `group:${groupId}`;
/**
 * The workspaces a group includes automatically (`Group.include`), outside virtual groups. Also their
 * workspace-order key; its stored order lists workspace keys and virtual group tokens (`vg:<bucket key>`).
 */
export const autoContainerId = (groupId: string): ContainerId => `group:${groupId}:auto`;
/** A virtual group's rows (its workspace-order key too). */
export const virtualGroupContainerId = (groupId: string, bucketKey: string): ContainerId => `group:${groupId}:vg:${bucketKey}`;
/** A virtual group's collapse id, in the `sections` collapse kind. */
export const virtualGroupCollapseId = (groupId: string, bucketKey: string): string => `vg:${groupId}:${bucketKey}`;
const virtualGroupToken = (bucketKey: string) => `vg:${bucketKey}`;
/** The container of a virtual group collapse id (see `virtualGroupCollapseId`); null for other section ids. */
export function virtualGroupContainerOf(collapseId: string): ContainerId | null {
  if (!collapseId.startsWith("vg:")) return null;
  const rest = collapseId.slice(3);
  const split = rest.indexOf(":");
  return split > 0 ? virtualGroupContainerId(rest.slice(0, split), rest.slice(split + 1)) : null;
}
/** The search results: one flat container while the search field has a query. */
export const SEARCH_CONTAINER: ContainerId = "search";
export const rowIdOf = (containerId: ContainerId, workspaceKey: string): string => `${containerId}|${workspaceKey}`;

/**
 * One workspace row in a container. With "Group child workspaces", a workspace whose parent is listed in the
 * same container is the parent's child (recursively); otherwise it is a top-level row.
 */
export interface RowNode {
  readonly rowId: string;
  readonly key: string;
  readonly containerId: ContainerId;
  /** 0 for a top-level row, 1 for a child, and so on. */
  readonly depth: number;
  /** The parent row's id; null for a top-level row. */
  readonly parentRowId: string | null;
  /** Child rows, in container order (shown unless `collapsed`). */
  readonly children: readonly RowNode[];
  /** The row's children are folded (only rows with children). */
  readonly collapsed: boolean;
  /** Last among its siblings: its tree line stops at its elbow. */
  readonly last: boolean;
  /**
   * Tree lines passing through the row: for each ancestor level from depth 1 to `depth - 1`, whether the
   * ancestor at that depth has later siblings (its vertical line continues past this row).
   */
  readonly guides: readonly boolean[];
  /** Most urgent status among its descendants (null when none is more than done). */
  readonly childUrgent: WorkspaceIndicator | null;
  /**
   * Shown before the title: the name of the bucket a lone included workspace falls into (`#1961`, see
   * `BUCKET_PREFIX_SEPARATOR`); null for most rows.
   */
  readonly titlePrefix: string | null;
}

/** The workspace rows of one container. */
export interface RowContainer {
  readonly id: ContainerId;
  /** Workspace-order key for "Manual order"; null when the container keeps no manual order. */
  readonly orderKey: string | null;
  /** Top-level rows shown, the cap applied (it counts top-level rows; children follow their parent). */
  readonly rows: readonly RowNode[];
  /** Workspaces the cap hides behind "Show more" (hidden rows' children included). */
  readonly hidden: number;
  /** Every workspace in the container (filters applied, before the cap): counts and status roll-ups. */
  readonly keys: readonly string[];
  /** Rows can be dragged into a new order inside the container. */
  readonly reorderable: boolean;
  /**
   * A group's own rows: the group whose arrangement (`ListModel.arrangementOf`) orders them, top-level rows among
   * its subgroups and projects, children among their siblings. Null for other containers.
   */
  readonly arrangedIn: string | null;
  /**
   * A project's pinned block: the project node key, whose pinned list orders its top-level rows (children follow
   * the project's order among their siblings). Null for other containers.
   */
  readonly pinsOf: string | null;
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
  /**
   * Workspaces pinned to the project (see `shared/project-pins.ts`), on top, in their pinned order; children of a
   * pinned parent with them. Never capped. Container `project:<key>:pins`.
   */
  readonly pins: RowContainer;
  /** The project's other workspaces, below the pinned block (and its divider), in the selected order, capped. */
  readonly rows: RowContainer;
  /**
   * The pinned block as shown: its top-level rows and pinned project groups, in the pinned list's order (see
   * `shared/project-pins.ts`).
   */
  readonly pinEntries: readonly ProjectEntry[];
  /**
   * The rest as shown: the top-level rows the cap leaves and the unpinned project groups, in the selected order (a
   * group sorts like a workspace, see `buildListModel`), or the stored manual order. Project groups are never capped
   * and do not count against the cap.
   */
  readonly entries: readonly ProjectEntry[];
  /** The project groups shown (pinned ones first), each also in `pinEntries` or `entries`. */
  readonly groups: readonly GroupNode[];
  /** The heading count: the distinct workspaces under the project heading, its project groups' included. */
  readonly count: number;
  /** Most urgent status among its workspaces (null when none is more than done). */
  readonly urgent: WorkspaceIndicator | null;
  /** Its workspaces per status, from the same workspaces as `urgent` (see `statusCountsOf`). */
  readonly statusCounts: StatusCounts;
}

/**
 * Every workspace a project lists (filters applied, before the cap): its pinned block, its other rows, then its project
 * groups' (a workspace a project group includes automatically shows in the project's rows too, so it repeats).
 */
export const projectKeysOf = (project: ProjectNode): readonly string[] => [
  ...project.pins.keys,
  ...project.rows.keys,
  ...project.groups.flatMap((group) => [...group.rows.keys, ...(group.auto?.keys ?? [])]),
];

/** Every workspace under a group heading, however deep: its rows, included rows, subgroups and projects. */
export const groupKeysOf = (group: GroupNode): readonly string[] => [
  ...group.rows.keys,
  ...(group.auto?.keys ?? []),
  ...group.subgroups.flatMap(groupKeysOf),
  ...group.projects.flatMap(projectKeysOf),
];

/**
 * One item of a project's pinned block or of the rest of its rows, in display order: a top-level workspace row
 * (`token`: its workspace key) or a project group (`token`: `g:<group id>`, see `projectGroupToken`).
 */
export type ProjectEntry =
  | { readonly kind: "row"; readonly token: string; readonly row: RowNode }
  | { readonly kind: "group"; readonly token: string; readonly group: GroupNode };

/** A workspace's project pin: the project node it pins to (the current grouping's key), and whether it is pinned. */
export interface ProjectPin {
  /** Project node key: the key its pinned list is stored under in this grouping. */
  readonly project: string;
  readonly fallbackKeys: readonly string[];
  readonly pinned: boolean;
}

/**
 * One item of a container's free arrangement, in display order (see `shared/arrangement.ts`): at the top level a
 * group or an ungrouped project; in a group a placed workspace (a top-level row of its own rows), a subgroup or
 * a project. `token` is its entry in the arrangement.
 */
export type ArrangedEntry =
  | { readonly kind: "group"; readonly token: string; readonly group: GroupNode }
  | { readonly kind: "project"; readonly token: string; readonly project: ProjectNode }
  | { readonly kind: "row"; readonly token: string; readonly row: RowNode };

export interface GroupNode {
  readonly kind: "group";
  /** The order its included workspaces are kept in (`groupOrderOf`): its own, else its parent group's. */
  readonly order: GroupOrder;
  /**
   * Instance id: the group id, except for a project group shown under a project node that does not own it
   * (`<group id>@<project node key>`). Its containers and layout elements are keyed by it.
   */
  readonly id: string;
  readonly group: Group;
  /** The parent group id of a subgroup; null for a top-level group. */
  readonly parentId: string | null;
  /** A project group: the project node it shows under; null for other groups. */
  readonly projectKey: string | null;
  /** A project group pinned to its project (in the project's pinned block). */
  readonly pinned: boolean;
  readonly collapsed: boolean;
  /** Subgroups shown (a top-level group only). */
  readonly subgroups: readonly GroupNode[];
  /** Projects directly in the group. */
  readonly projects: readonly ProjectNode[];
  /** Projects of the group, its subgroups' included. */
  readonly allProjectKeys: readonly string[];
  /**
   * Workspaces placed in the group directly, and children without a placement of their own that follow their
   * parent's (beneath it with "Group child workspaces", as ordinary rows without). Its top-level rows show among
   * the subgroups and projects (`entries`).
   */
  readonly rows: RowContainer;
  /**
   * What the group shows above its included workspaces, in its arranged order: its own top-level rows (the cap
   * applied; "Show more" follows the entries), subgroups and projects.
   */
  readonly entries: readonly ArrangedEntry[];
  /**
   * Workspaces the group includes automatically (`Group.include`), shown after its arranged `entries`; null when
   * inclusion is off. They also stay where they are (their project, Pinned, other groups), except as the groups'
   * exclusion takes them out of their project's own pinned block and rows, or out of other groups (see `claimedBy`
   * in `buildListModel`); the group's own rows are left out.
   */
  readonly auto: AutoNode | null;
  /**
   * The heading count: the distinct workspaces under the heading, however deep (`groupKeysOf`): its rows, included
   * rows, subgroups, projects and their project groups, hidden rows ("Show more", folded children) too.
   */
  readonly count: number;
  readonly urgent: WorkspaceIndicator | null;
  /** `count` per status, from the same workspaces as `urgent` (see `statusCountsOf`): they add up to `count`. */
  readonly statusCounts: StatusCounts;
}

/**
 * A sub-group of a group's included workspaces ("Group by" pull request, PR stack or name): a bucket with two
 * or more workspaces. Lone workspaces of a bucket are plain rows named with the bucket (`RowNode.titlePrefix`).
 */
export interface VirtualGroupNode {
  /** The bucket key (see `Bucket`). */
  readonly key: string;
  /** Its entry in the group's stored order: `vg:<bucket key>`. */
  readonly token: string;
  readonly name: string;
  /** In the `sections` collapse kind: `vg:<group id>:<bucket key>`. */
  readonly collapseId: string;
  readonly collapsed: boolean;
  /** Container `group:<group id>:vg:<bucket key>`. */
  readonly rows: RowContainer;
  readonly urgent: WorkspaceIndicator | null;
  readonly statusCounts: StatusCounts;
}

/** One entry of a group's included workspaces, in display order. */
export type AutoEntry =
  | { readonly kind: "row"; readonly row: RowNode }
  | { readonly kind: "virtualGroup"; readonly group: VirtualGroupNode };

export interface AutoNode {
  /** Container `group:<group id>:auto`: the workspaces outside virtual groups. */
  readonly rows: RowContainer;
  readonly virtualGroups: readonly VirtualGroupNode[];
  /** Plain rows (the cap applied) and virtual groups, interleaved in display order. */
  readonly entries: readonly AutoEntry[];
  /** Every workspace it lists (filters applied, before caps), virtual groups' included. */
  readonly keys: readonly string[];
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
  /** Its workspaces per status (see `statusCountsOf`). */
  readonly statusCounts: StatusCounts;
}

export interface PinnedNode {
  readonly collapsed: boolean;
  readonly rows: RowContainer;
  /** Its workspaces per status (see `statusCountsOf`). */
  readonly statusCounts: StatusCounts;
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
  /**
   * Child workspaces a "parent" exclusion took out of their parent's tree (see `buildListModel`): they show as
   * top-level rows, nowhere under their parent, and do not follow its placement. Empty in other groupings.
   */
  readonly detachedFromParent: ReadonlySet<string>;
  /** Filters or a search narrow the list. */
  readonly filtered: boolean;
  /** Filters or a search hide every workspace while there are some. */
  readonly empty: boolean;
  readonly pinned: PinnedNode | null;
  /** Top-level groups shown (project grouping). */
  readonly groups: readonly GroupNode[];
  /** Ungrouped projects (project grouping), in arranged order. */
  readonly ungrouped: readonly ProjectNode[];
  /** Project groupings: top-level groups and ungrouped projects as shown, in their arranged order. */
  readonly entries: readonly ArrangedEntry[];
  /** Status or label sections (status and label grouping). */
  readonly sections: readonly SectionNode[];
  /**
   * While searching: every match in one flat container, best match first (see `shared/search.ts`), children
   * under their parent with "Group child workspaces"; Pinned, groups, projects and sections are then empty.
   * Null when not searching or nothing matches.
   */
  readonly searchResults: RowContainer | null;
  /** Projects come from several hosts and host tags are on: headings carry their host. */
  readonly multiHost: boolean;
  readonly projects: ReadonlyMap<string, ProjectNode>;
  /** Group nodes shown, by instance id (`GroupNode.id`; the group id but for some project groups). */
  readonly groupNodes: ReadonlyMap<string, GroupNode>;
  /** Every container shown, by id. */
  readonly containers: ReadonlyMap<ContainerId, RowContainer>;
  /** Live status per workspace key. */
  readonly indicators: ReadonlyMap<string, WorkspaceIndicator>;
  /**
   * Workspaces hidden from the ⋮ menu with no activity since (see `shared/hidden-workspaces.ts`), whether a cap
   * hides them right now or not (revealed, open, uncapped containers, filtered): the menu offers "Unhide" for them.
   */
  readonly hiddenKeys: ReadonlySet<string>;
  /** Project groupings: the project node a workspace belongs to (where "back to its project" sends it). */
  homeProjectOf(key: string): string | null;
  /** Project groupings: the group a workspace was placed in directly (moved out of its project); null when none. */
  workspaceGroupOf(key: string): string | null;
  /**
   * Project groupings: the instance id (`GroupNode.id`) of the group a workspace was placed in directly, as shown (a
   * project group under the workspace's project); null when none.
   */
  workspaceGroupNodeOf(key: string): string | null;
  /**
   * Project groupings: the group a workspace would follow its parent into without a placement of its own; null
   * when none.
   */
  inheritedGroupOf(key: string): string | null;
  /** The most recently prompted workspace on display. */
  readonly latestKey: string | null;
  /** The first row instance of a workspace, in display order; null when it is not listed. */
  placementOf(key: string | null): Placement | null;
  /**
   * The rows as drawn, top to bottom, as workspace keys (one appearing in several places appears several times;
   * children after their parent; rows behind "Show more" left out): what a Shift+click range runs over.
   */
  readonly displayOrder: readonly string[];
  /**
   * Per heading, the `[start, end)` slice of `displayOrder` its rows take: group node ids, project keys,
   * `PINNED_CONTAINER`, section keys and virtual group collapse ids.
   */
  readonly headingSpans: ReadonlyMap<string, readonly [number, number]>;
  /** The row id of each entry of `displayOrder` (same index): which place of a workspace a click was on. */
  readonly displayRowIds: readonly string[];
  /**
   * Full order of a container's workspaces before filters and caps, the stored manual order applied, so a
   * drag made while filtered keeps the hidden workspaces' places. Children are in it too: their order among
   * their siblings is their order here. A group's included workspaces: workspace keys and virtual group tokens
   * (then the children of plain rows).
   */
  fullOrderOf(containerId: ContainerId): readonly string[];
  /**
   * Project groupings: the full arrangement of the top level (null) or a group, as tokens (see
   * `shared/arrangement.ts`), before filters and caps, so a drag made while filtered keeps the hidden items' slots.
   * Stale tokens are left out (a write drops them); tokens of items away right now keep their slot. Store it
   * under `arrangementKey(grouping, groupId)`.
   */
  arrangementOf(groupId: string | null): readonly string[];
  /**
   * Manual order: the bucket behind an entry of a group node's included workspaces (`GroupNode.id`), before filters:
   * a virtual group token (`vg:<bucket key>`) or a top-level included workspace key (its own bucket, in a virtual
   * group or alone). `keyName` is what a sort by name puts first (`bucketKeyName`), `name` the bucket's heading. Null
   * without "Group by", for children, and for unknown entries.
   */
  autoBucketOf(groupNodeId: string, token: string): { readonly keyName: string; readonly name: string } | null;
  /**
   * A project node's pinned list as it applies (see `shared/project-pins.ts`), before filters: its own or its
   * fallbacks', archived workspaces and other projects' workspaces left out, offline hosts' kept. Store a new
   * list under the node key. In status and label grouping project keys are `ProjectRef.key`s.
   */
  projectPinsOf(projectKey: string): readonly string[];
  /** A listed workspace's project pin, in every grouping (status and label grouping: its host project); null when not listed. */
  projectPinOf(workspaceKey: string): ProjectPin | null;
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
  /** The search query, trimmed; empty means no search. */
  readonly search: string;
  readonly groups: GroupsDocument;
  readonly workspaceOrders: Readonly<Record<string, readonly string[]>>;
  readonly pinnedOrder: readonly string[];
  isCollapsed(kind: CollapseKind, id: string): boolean;
  /**
   * While searching or filtered: a fold set by hand, undefined when untouched. Search results then fold a parent
   * workspace unless one of its descendants matches; elsewhere an untouched fold is `isCollapsed`.
   */
  foldOverride?(kind: CollapseKind, id: string): boolean | undefined;
  readonly pinnedCollapsed: boolean;
  /**
   * Section cap limits; the caller turns them off while filtered and in status grouping. `hiding`: hidden
   * workspaces (`hidden`) go behind "Show more" (off with the limits).
   */
  readonly cap: { readonly count: number; readonly cutoff: number | null; readonly hiding?: boolean };
  /** When each hidden workspace was hidden, by workspace key (see `shared/hidden-workspaces.ts`). */
  readonly hidden?: HiddenStamps;
  /** The container is revealed past its cap. */
  isRevealed(containerId: ContainerId): boolean;
  /** The open workspace: always shows, even past a cap. */
  readonly activeKey: string | null;
  /** "Group child workspaces": children render beneath their parent. */
  readonly showChildren: boolean;
  /**
   * Pull request identity per workspace key, for groups that sub-group their included workspaces by PR or stack,
   * and for the search (PR numbers).
   */
  readonly pullRequests: ReadonlyMap<string, PullRequestIdentity>;
  /**
   * Workspaces left out of `records` while their archive waits out its undo bar (see `client/archive-undo.tsx`):
   * not shown anywhere, yet not archived either, so stored pins and placements keep them.
   */
  readonly pendingArchive?: ReadonlySet<string>;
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

const GROUP_ORDER_KEYS: Record<GroupOrder, BlockSortKey | null> = {
  none: null,
  name: "name",
  activity: "lastActivity",
  created: "created",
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

/** Workspaces per status; statuses without any are left out, so no workspaces is `{}`. */
export type StatusCounts = Partial<Record<WorkspaceIndicator, number>>;

/** The distinct workspaces among the keys per status; a workspace without a status counts as done. */
export function statusCountsOf(
  keys: readonly string[],
  indicators: ReadonlyMap<string, WorkspaceIndicator>,
): StatusCounts {
  const counts: StatusCounts = {};
  for (const key of new Set(keys)) {
    const indicator = indicators.get(key) ?? "done";
    counts[indicator] = (counts[indicator] ?? 0) + 1;
  }
  return counts;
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

/** Choices of a group's automatic inclusion rule: projects by name (merged across hosts) and labels in use. */
export interface IncludeChoices {
  /** Project-name keys and the name as first written. */
  readonly projects: readonly { key: string; title: string }[];
  readonly labels: readonly { key: string; name: string }[];
}

/** Include choices from every workspace, background ones too (a rule applies whatever the view shows). */
export function includeChoicesOf(records: readonly WorkspaceRecord[]): IncludeChoices {
  const projects = new Map<string, string>();
  const labels = new Map<string, string>();
  for (const record of records) {
    const key = projectNameKey(record.projectName);
    if (!projects.has(key)) projects.set(key, record.projectName.trim());
    for (const name of record.labels) {
      const label = labelKey(name);
      if (label && !labels.has(label)) labels.set(label, name.trim());
    }
  }
  return {
    projects: [...projects].map(([key, title]) => ({ key, title })).sort((a, b) => a.title.localeCompare(b.title)),
    labels: [...labels].map(([key, name]) => ({ key, name })).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

/** `entries` in the order of their tokens in `order`; entries it does not name follow, in their given order. */
function arrangedEntries(order: readonly string[], entries: readonly ArrangedEntry[]): ArrangedEntry[] {
  const byToken = new Map(entries.map((entry) => [entry.token, entry]));
  const result: ArrangedEntry[] = [];
  for (const token of order) {
    const entry = byToken.get(token);
    if (!entry) continue;
    result.push(entry);
    byToken.delete(token);
  }
  return [...result, ...byToken.values()];
}

/** The host of a workspace ref key (`["<host id>", …]`); null when the key does not parse. */
function hostOfWorkspaceKey(key: string): string | null {
  try {
    const parsed: unknown = JSON.parse(key);
    return Array.isArray(parsed) && typeof parsed[0] === "string" ? parsed[0] : null;
  } catch {
    return null;
  }
}

/** Builds the list: containers, their rows, caps, and the lookups the view needs for jumps and drags. */
/**
 * The list model. A group excluding its included workspaces from their parents' trees too ("parent", see
 * `GroupExclude`) claims workspaces whose parent it does not claim: those are detached (`detachedFromParent`), and
 * the model is built again with their parent links cut, so they show nowhere under their parent and do not follow
 * its placement (their own descendants still follow them). Cutting the links only takes workspaces away from other
 * groups' inclusion through a parent, never from the claiming group (it matched them itself), so the claims hold.
 */
export function buildListModel(input: ListModelInput): ListModel {
  const first = buildListModelOnce(input);
  if (first.detachedFromParent.size === 0) return first;
  const detached = first.detachedFromParent;
  const records = input.records.map((record) => (detached.has(record.key) ? { ...record, parentKey: null } : record));
  return { ...buildListModelOnce({ ...input, records }), detachedFromParent: detached };
}

function buildListModelOnce(input: ListModelInput): ListModel {
  const { grouping, groups: doc, isCollapsed } = input;
  const listed = input.showBackground ? input.records : input.records.filter((record) => !record.background);
  const filtersActive = hasActiveFilters(input.filters);
  const searching = input.search !== "";
  const filtered = filtersActive || searching;
  /** Search scores of the matches (filters applied); empty when not searching. */
  const scores = new Map<string, number>();
  const matches = (record: WorkspaceRecord) => {
    if (filtersActive && !matchesFilters(record, input.filters)) return false;
    if (!searching) return true;
    const score = searchScore(input.search, {
      title: labelOf(record),
      branch: record.branch,
      pullRequest: input.pullRequests.get(record.key)?.number ?? null,
      labels: record.labels,
    });
    if (score === null) return false;
    scores.set(record.key, score);
    return true;
  };
  const shown = filtered ? listed.filter(matches) : listed;

  const indicators = new Map<string, WorkspaceIndicator>();
  const activity = new Map<string, WorkspaceActivity>();
  /** Last activity for hiding (prompt, status change or creation), see `lastActivityOf`. */
  const lastActivity = new Map<string, number>();
  const hiddenStamps = input.hidden ?? {};
  const hiddenKeys = new Set<string>();
  for (const record of listed) {
    indicators.set(record.key, record.indicator);
    activity.set(record.key, { lastPromptAt: record.lastPromptAt, createdAt: record.createdAt });
    const last = lastActivityOf(record);
    lastActivity.set(record.key, last);
    if (stillHides(hiddenStamps[record.key], last)) hiddenKeys.add(record.key);
  }
  const hiding = input.cap.hiding === true && hiddenKeys.size > 0;
  const alwaysVisible = new Set(input.activeKey ? [input.activeKey] : []);
  const fullOrders = new Map<ContainerId, readonly string[]>();
  /** Per group node id, `autoBucketOf`'s entries. */
  const autoBuckets = new Map<string, Map<string, { readonly keyName: string; readonly name: string }>>();
  /** Virtual groups shown, for the header's collapse-all button. */
  const virtualGroupIds: string[] = [];
  const containers = new Map<ContainerId, RowContainer>();
  /** Parent workspaces shown with their children (rows with children), for collapse-all. */
  const shownParents = new Set<string>();

  const parentKeys = new Map<string, string>();
  for (const record of listed) if (record.parentKey) parentKeys.set(record.key, record.parentKey);
  /** Ancestor keys (parent first) of each row, per container; the last one is its top-level row. */
  const lineages = new Map<ContainerId, ReadonlyMap<string, readonly string[]>>();
  /** Whether a parent row is folded, per container. */
  const folds = new Map<ContainerId, (key: string) => boolean>();
  const activityTime = (key: string): number => {
    const entry = activity.get(key);
    const value = entry?.lastPromptAt ?? entry?.createdAt ?? null;
    const time = value ? Date.parse(value) : Number.NaN;
    return Number.isNaN(time) ? Number.NEGATIVE_INFINITY : time;
  };

  /**
   * A container's rows, the cap applied. `keys` are in display order. With "Group child workspaces", a
   * workspace whose parent is also in `keys` becomes its child; siblings keep the container order.
   */
  const container = (
    id: ContainerId,
    keys: readonly string[],
    orderKey: string | null,
    reorderable: boolean,
    capped: boolean,
    prefixes?: ReadonlyMap<string, string>,
    arrangedIn: string | null = null,
    pinsOf: string | null = null,
    /** Nest child workspaces under their parent; the display preference unless a group overrides it. */
    nest: boolean = input.showChildren,
  ): RowContainer => {
    const inContainer = new Set(keys);
    const directParent = (key: string): string | null => {
      if (!nest) return null;
      const parent = parentKeys.get(key);
      return parent && inContainer.has(parent) ? parent : null;
    };
    /** The parent in this container, unless the chain loops back (a cycle makes its members top-level). */
    const parentOf = (key: string): string | null => {
      const parent = directParent(key);
      const seen = new Set([key]);
      for (let current = parent; current; current = directParent(current)) {
        if (seen.has(current)) return null;
        seen.add(current);
      }
      return parent;
    };
    const childrenOf = new Map<string, string[]>();
    const roots: string[] = [];
    const lineage = new Map<string, readonly string[]>();
    for (const key of keys) {
      const parent = parentOf(key);
      if (!parent) {
        roots.push(key);
        continue;
      }
      const list = childrenOf.get(parent);
      if (list) list.push(key);
      else childrenOf.set(parent, [key]);
    }
    const family = (key: string): string[] => [key, ...(childrenOf.get(key) ?? []).flatMap(family)];
    const families = new Map(roots.map((root) => [root, family(root)]));
    for (const key of keys) {
      const ancestors: string[] = [];
      for (let current = parentOf(key); current; current = parentOf(current)) ancestors.push(current);
      lineage.set(key, ancestors);
    }
    lineages.set(id, lineage);
    // Search results: a parent shows folded unless a descendant matches the query (or it was toggled since).
    const folded =
      id === SEARCH_CONTAINER
        ? (key: string) =>
            input.foldOverride?.("workspaces", key) ?? !family(key).slice(1).some((member) => scores.has(member))
        : (key: string) => isCollapsed("workspaces", key);
    folds.set(id, folded);
    // The cap counts top-level rows: a family shows when any member is recent or open.
    const familyActivity = new Map<string, WorkspaceActivity>();
    const familyVisible = new Set<string>();
    // Hiding works on top-level rows too: a hidden top-level row hides its family, until any member has activity
    // newer than the hide. A hidden child under its parent follows the parent, as children do under the limits.
    const familyHidden = new Set<string>();
    for (const [root, members] of families) {
      let latest = root;
      let newest = Number.NEGATIVE_INFINITY;
      for (const key of members) {
        if (activityTime(key) > activityTime(latest)) latest = key;
        if (alwaysVisible.has(key)) familyVisible.add(root);
        newest = Math.max(newest, lastActivity.get(key) ?? Number.NEGATIVE_INFINITY);
      }
      const entry = activity.get(latest);
      if (entry) familyActivity.set(root, entry);
      if (hiding && hiddenKeys.has(root) && stillHides(hiddenStamps[root], newest)) familyHidden.add(root);
    }
    // Containers that never cap (Pinned, a project's pinned block, search results, status sections) show hidden
    // workspaces as any other.
    const cut = capped
      ? capSectionItems(roots, (key) => key, {
          count: input.cap.count,
          cutoff: input.cap.cutoff,
          activity: familyActivity,
          alwaysVisible: familyVisible,
          hidden: familyHidden,
          revealed: input.isRevealed(id),
        })
      : { visible: roots, hidden: 0 };
    const visibleRoots = new Set(cut.visible);
    const hidden = roots.reduce((sum, root) => (visibleRoots.has(root) ? sum : sum + (families.get(root)?.length ?? 1)), 0);
    const build = (key: string, depth: number, parentRowId: string | null, last: boolean, guides: readonly boolean[]): RowNode => {
      const rowId = rowIdOf(id, key);
      const kids = childrenOf.get(key) ?? [];
      if (kids.length > 0) shownParents.add(key);
      // A child's guides: the lines of its parent's ancestors, plus its parent's own (when the parent is a child).
      const childGuides = depth >= 1 ? [...guides, !last] : guides;
      return {
        rowId,
        key,
        containerId: id,
        depth,
        parentRowId,
        children: kids.map((child, index) => build(child, depth + 1, rowId, index === kids.length - 1, childGuides)),
        collapsed: kids.length > 0 && folded(key),
        last,
        guides,
        childUrgent: kids.length > 0 ? mostUrgent((families.get(key) ?? family(key)).slice(1), indicators) : null,
        titlePrefix: depth === 0 ? (prefixes?.get(key) ?? null) : null,
      };
    };
    const rows: RowContainer = {
      id,
      orderKey,
      rows: cut.visible.map((key, index) => build(key, 0, null, index === cut.visible.length - 1, [])),
      hidden,
      keys,
      reorderable,
      arrangedIn,
      pinsOf,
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
    !searching && pinnedKeys.length > 0
      ? {
          collapsed: input.pinnedCollapsed,
          rows: container(PINNED_CONTAINER, pinnedKeys, null, true, false),
          statusCounts: statusCountsOf(pinnedKeys, indicators),
        }
      : null;

  const projects = new Map<string, ProjectNode>();
  const groupNodes = new Map<string, GroupNode>();
  /** Project groupings: each workspace's project node, and the group it was placed in directly. */
  const homes = new Map<string, string>();
  const placedIn = new Map<string, string>();
  const inherited = new Map<string, string>();
  let topGroups: GroupNode[] = [];
  let ungrouped: ProjectNode[] = [];
  let topEntries: ArrangedEntry[] = [];
  let arrangementOf: (groupId: string | null) => readonly string[] = () => [];
  let sections: SectionNode[] = [];
  let multiHost = false;
  let detachedFromParent: ReadonlySet<string> = new Set();

  /**
   * Search results: best score first, then the most recent activity (last prompt, else creation). Rows are
   * outside their groups and projects, so each workspace shows once; no cap, no manual order. With "Group child
   * workspaces", a matching parent brings all its descendants (filters applied), matching or not: they nest under
   * it after its matching ones, and it shows folded unless one of them matches. A match whose parent does not match
   * is a top-level result.
   */
  /**
   * Project nodes, in every grouping (project pins are stored per node; status and label grouping use host
   * projects): each workspace's node, the host projects behind each node in host order, and each host project's
   * display name.
   */
  const byName = grouping === "projectName";
  const hostRank = new Map(input.hostOrder.map((hostId, index) => [hostId, index]));
  const rankOfHost = (hostId: string) => hostRank.get(hostId) ?? Number.MAX_SAFE_INTEGER;
  const nodeKeyOf = (record: WorkspaceRecord) => (byName ? projectNameKey(record.projectName) : record.projectKey);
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
  const recordKeys = new Set(input.records.map((record) => record.key));
  const recordHosts = new Set(input.records.map((record) => record.hostId));
  /** An archived workspace: its host's workspaces are loaded, and it is not among them. */
  const gone = (key: string) => {
    if (recordKeys.has(key) || input.pendingArchive?.has(key)) return false;
    const hostId = hostOfWorkspaceKey(key);
    return hostId !== null && recordHosts.has(hostId);
  };
  const homeNodes = new Map(listed.map((record) => [record.key, nodeKeyOf(record)]));
  const pinLists = new Map<string, readonly string[]>();
  /** See `ListModel.projectPinsOf`. Project group tokens stay for the project groups the node shows. */
  const projectPinsOf = (nodeKey: string): readonly string[] => {
    const known = pinLists.get(nodeKey);
    if (known) return known;
    const hosts = new Set(membersOf(nodeKey).map((member) => member.hostId));
    const ownGroups = new Set(projectGroupsOf(doc, nodeKey, fallbacksOf(nodeKey)).map((group) => group.id));
    const list = [
      ...new Set(
        resolveProjectPins(doc.projectPins, nodeKey, fallbacksOf(nodeKey)).filter((key) => {
          const groupId = projectGroupIdOf(key);
          if (groupId !== null) return ownGroups.has(groupId);
          const home = homeNodes.get(key);
          if (home !== undefined) return home === nodeKey;
          // Not listed: a background workspace or one on an offline host of the project; archived ones go.
          if (gone(key)) return false;
          const hostId = hostOfWorkspaceKey(key);
          return hostId !== null && hosts.has(hostId);
        }),
      ),
    ];
    pinLists.set(nodeKey, list);
    return list;
  };
  const pinRanks = new Map<string, ReadonlyMap<string, number>>();
  /** Each pinned workspace's index in its project's pinned list. */
  const pinRankOf = (nodeKey: string): ReadonlyMap<string, number> => {
    const known = pinRanks.get(nodeKey);
    if (known) return known;
    const rank = new Map(projectPinsOf(nodeKey).map((key, index) => [key, index]));
    pinRanks.set(nodeKey, rank);
    return rank;
  };
  const isProjectPinned = (key: string): boolean => {
    const home = homeNodes.get(key);
    return home !== undefined && pinRankOf(home).has(key);
  };

  let searchResults: RowContainer | null = null;
  if (searching) {
    const time = (record: WorkspaceRecord) => record.lastPromptAt ?? record.createdAt;
    const results = [...shown];
    if (input.showChildren) {
      const childRecords = new Map<string, WorkspaceRecord[]>();
      for (const record of listed) {
        if (!record.parentKey || (filtersActive && !matchesFilters(record, input.filters))) continue;
        const list = childRecords.get(record.parentKey);
        if (list) list.push(record);
        else childRecords.set(record.parentKey, [record]);
      }
      const included = new Set(results.map((record) => record.key));
      for (let index = 0; index < results.length; index++)
        for (const child of childRecords.get(results[index].key) ?? [])
          if (!included.has(child.key)) {
            included.add(child.key);
            results.push(child);
          }
    }
    const scoreOf = (record: WorkspaceRecord) => scores.get(record.key) ?? Number.NEGATIVE_INFINITY;
    const keys = results
      .sort((a, b) => scoreOf(b) - scoreOf(a) || byTimeDesc(time(a), time(b)))
      .map((record) => record.key);
    if (keys.length > 0) searchResults = container(SEARCH_CONTAINER, keys, null, false, false);
  } else if (isProjectGrouping(grouping)) {
    const manual = input.manualOrder;
    const comparator = SORTERS[input.sort];
    const groupById = new Map(doc.groups.map((group) => [group.id, group]));
    const listedKeys = new Set(listed.map((record) => record.key));
    const recordOf = new Map(listed.map((record) => [record.key, record]));
    /** The group can hold the workspace: any group but a project group of another project. */
    const holds = (groupId: string, key: string): boolean => {
      const group = groupById.get(groupId);
      const record = recordOf.get(key);
      return !group || !record || ownsWorkspace(group, record);
    };
    /**
     * A workspace's own entry: a group, null for "in its project" on purpose; stale entries (a deleted group, a project
     * group of another project) read as none.
     */
    const ownGroup = (key: string): string | null | undefined => {
      if (!Object.hasOwn(doc.workspaceMembership, key)) return undefined;
      const groupId = doc.workspaceMembership[key];
      if (groupId === EXPLICITLY_UNGROUPED) return null;
      return groupById.has(groupId) && holds(groupId, key) ? groupId : undefined;
    };
    /**
     * The listed parent a child follows into its group, "Group child workspaces" or not: a child created after its
     * parent was placed shows in the parent's group without a write of its own.
     */
    const followedParent = (key: string): string | null => {
      const parent = parentKeys.get(key);
      return parent && listedKeys.has(parent) ? parent : null;
    };
    const resolved = new Map<string, string | null>();
    /**
     * Its own entry, else (children) its parent's placement, up the chain; a loop resolves to its project. A child
     * follows its parent into a project group only when it is of the same project.
     */
    const groupOf = (key: string, seen: ReadonlySet<string> = new Set()): string | null => {
      const known = resolved.get(key);
      if (known !== undefined) return known;
      const own = ownGroup(key);
      const parent = own === undefined ? followedParent(key) : null;
      const followed = parent && !seen.has(parent) ? groupOf(parent, new Set([...seen, key])) : null;
      const result = own !== undefined ? own : followed !== null && holds(followed, key) ? followed : null;
      resolved.set(key, result);
      return result;
    };
    for (const record of listed) {
      homes.set(record.key, nodeKeyOf(record));
      const groupId = groupOf(record.key);
      if (groupId) placedIn.set(record.key, groupId);
      const parent = followedParent(record.key);
      const inheritedGroup = parent ? groupOf(parent) : null;
      if (inheritedGroup && holds(inheritedGroup, record.key)) inherited.set(record.key, inheritedGroup);
    }
    /**
     * Pinned and group-placed workspaces leave their project; a pinned one also pinned to its project stays there
     * (it then shows in both).
     */
    const inProject = (key: string, pinned: ReadonlySet<string>) =>
      !placedIn.has(key) && (!pinned.has(key) || isProjectPinned(key));
    /**
     * A project's workspaces (`keys`, in display order) split into its pinned block and the rest. A workspace goes
     * with its top-level row (its own, or its ancestor's with "Group child workspaces", as `container` nests them):
     * the block holds the families of pinned top-level rows, those in pinned order, children in `keys` order.
     */
    const splitPins = (nodeKey: string, keys: readonly string[]): { pins: string[]; rest: string[] } => {
      const rank = pinRankOf(nodeKey);
      if (rank.size === 0) return { pins: [], rest: [...keys] };
      const inProjectKeys = new Set(keys);
      const directParent = (key: string): string | null => {
        if (!input.showChildren) return null;
        const parent = parentKeys.get(key);
        return parent && inProjectKeys.has(parent) ? parent : null;
      };
      // As `container`: a chain that loops makes the row top-level.
      const parentOf = (key: string): string | null => {
        const parent = directParent(key);
        const seen = new Set([key]);
        for (let current = parent; current; current = directParent(current)) {
          if (seen.has(current)) return null;
          seen.add(current);
        }
        return parent;
      };
      const rootOf = (key: string): string => {
        let current = key;
        for (let parent = parentOf(current); parent; parent = parentOf(current)) current = parent;
        return current;
      };
      const roots = new Map(keys.map((key) => [key, rootOf(key)]));
      const pinnedRoot = (key: string) => rank.has(roots.get(key) ?? key);
      const block = keys.filter(pinnedRoot);
      const top = block
        .filter((key) => roots.get(key) === key)
        .sort((a, b) => (rank.get(a) ?? 0) - (rank.get(b) ?? 0));
      return {
        pins: [...top, ...block.filter((key) => roots.get(key) !== key)],
        rest: keys.filter((key) => !pinnedRoot(key)),
      };
    };
    /**
     * A group's own rows: placed workspaces in sort order, then the stored manual order. A pinned workspace that is
     * placed shows both in Pinned and in its group.
     */
    const groupRows = (records: readonly WorkspaceRecord[]) => {
      const rows = new Map<string, string[]>();
      for (const record of records) {
        const groupId = placedIn.get(record.key);
        if (!groupId) continue;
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
    const sortedListed = sorted(listed, comparator);
    const sortedShown = sorted(shown, comparator);
    const fullGroupRows = groupRows(sortedListed);
    const shownGroupRows = groupRows(sortedShown);

    // Automatic inclusion: each enabled rule compiled once.
    const rules = new Map<string, CompiledInclude>();
    for (const group of doc.groups) {
      const rule = compileInclude(group.include);
      if (rule) rules.set(group.id, rule);
    }
    const childKeys = new Map<string, string[]>();
    /**
     * A group nests child workspaces (`Group.childTree`): "always" / "never", else its parent group's choice (a
     * subgroup), else the display preference. Its rows, included rows and virtual groups follow it, and so does
     * inclusion through a parent (a parent it includes brings its children only when it nests them).
     */
    const groupNests = (group: Group, depth = 0): boolean => {
      if (group.childTree === "always") return true;
      if (group.childTree === "never") return false;
      const parent = depth < 4 ? groupById.get(group.parentId ?? "") : undefined;
      return parent && !isProjectGroup(group) ? groupNests(parent, depth + 1) : input.showChildren;
    };
    for (const [child, parent] of parentKeys) {
        const list = childKeys.get(parent);
        if (list) list.push(child);
        else childKeys.set(parent, [child]);
      }
    /**
     * The group's included workspaces keep their stored manual orders: "Manual order" is on and the group has no
     * predefined order (`GroupInclude.order`; its stored orders are then kept for when it is set back to "none").
     */
    /** The block sort key of a group's predefined order (its own, or its parent group's); null for "none". */
    const groupOrderKey = (group: Group): BlockSortKey | null => GROUP_ORDER_KEYS[groupOrderOf(doc, group)] ?? null;
    const manualAuto = (group: Group) => manual && groupOrderKey(group) === null;
    /**
     * The keys a rule includes from `records` (sorted), its group's own rows (`own`) left out: the matches that
     * meet its "Group by" (`qualifiesForGroupBy`) and, with "Group child workspaces", every descendant of one
     * (qualifying or not), in `records` order, then the stored manual order.
     */
    const includedKeys = (group: Group, rule: CompiledInclude, records: readonly WorkspaceRecord[], own: ReadonlySet<string>) => {
      const included = includedSet(group, rule, records, own);
      const keys = records.filter((record) => included.has(record.key)).map((record) => record.key);
      const stored = manualAuto(group) ? input.workspaceOrders[autoContainerId(group.id)] : undefined;
      return stored ? [...applyStoredOrder(keys, stored, (key) => key)] : keys;
    };
    /** `includedKeys` as a set, in no order. */
    const includedSet = (group: Group, rule: CompiledInclude, records: readonly WorkspaceRecord[], own: ReadonlySet<string>) => {
      const groupBy = group.include.groupBy;
      const available = new Set(records.map((record) => record.key));
      const included = new Set<string>();
      for (const record of records)
        if (
          !own.has(record.key) &&
          matchesInclude(record, rule) &&
          qualifiesForGroupBy(record, rule, groupBy, input.pullRequests.get(record.key))
        )
          included.add(record.key);
      const queue = groupNests(group) ? [...included] : [];
      while (queue.length > 0) {
        for (const child of childKeys.get(queue.pop() ?? "") ?? []) {
          if (included.has(child) || own.has(child) || !available.has(child)) continue;
          included.add(child);
          queue.push(child);
        }
      }
      return included;
    };
    /** Per PR stack id, the listed workspace of each member PR number (the first one listed), for stack headings. */
    const stackMembers = new Map<string, Map<number, WorkspaceRecord>>();
    for (const record of listed) {
      const identity = input.pullRequests.get(record.key);
      if (!identity?.stack || identity.number === null) continue;
      let members = stackMembers.get(identity.stack.id);
      if (!members) stackMembers.set(identity.stack.id, (members = new Map()));
      if (!members.has(identity.number)) members.set(identity.number, record);
    }
    /**
     * Per PR (`PullRequestIdentity.pullRequest`, lowercased), its oldest listed workspace (then by key), for PR
     * headings: a choice that holds whatever order the hosts' snapshots arrive in.
     */
    const pullRequestMembers = new Map<string, WorkspaceRecord>();
    const older = (a: WorkspaceRecord, b: WorkspaceRecord) => byTimeDesc(b.createdAt, a.createdAt) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
    for (const record of listed) {
      const pullRequest = input.pullRequests.get(record.key)?.pullRequest?.toLowerCase();
      const known = pullRequest ? pullRequestMembers.get(pullRequest) : undefined;
      if (pullRequest && (!known || older(record, known) < 0)) pullRequestMembers.set(pullRequest, record);
    }
    /**
     * A stack bucket's heading (`#<base PR> <title>`, see `stackBucketTitle`); a PR bucket's by the same rule
     * (`#<number> <PR title, else its first listed workspace's title>`); other buckets keep their name.
     */
    const bucketName = (bucket: Bucket, identity: PullRequestIdentity | undefined): string => {
      if (bucket.key.startsWith("pr:") && identity?.pullRequest && identity.number !== null) {
        const record = pullRequestMembers.get(identity.pullRequest.toLowerCase());
        const title = stackBucketTitle([identity.number], () => ({
          pullRequestTitle: identity.title,
          workspaceTitle: record ? labelOf(record) : "",
        }));
        return title ?? bucket.name;
      }
      if (!bucket.key.startsWith("stack:") || !identity?.stack) return bucket.name;
      const members = stackMembers.get(identity.stack.id);
      const title = stackBucketTitle(identity.stack.members, (number) => {
        const record = members?.get(number);
        return record
          ? { pullRequestTitle: input.pullRequests.get(record.key)?.title ?? null, workspaceTitle: labelOf(record) }
          : null;
      });
      return title ?? bucket.name;
    };
    /**
     * A group's included workspaces (`keys`, in order) laid out under its "Group by": the top-level ones (a child
     * whose parent is included follows it) fall into buckets; buckets of two or more become virtual groups, lone
     * ones plain rows named with their bucket (`prefixes`). `tokens` interleave plain rows and virtual groups by
     * their first member (the display sort), then the stored order; `plain` holds the plain rows' families.
     *
     * A group with a predefined order (`GroupInclude.order`) orders them by its key instead, as the group menu's
     * one-time sort would (`shared/block-sort.ts`): plain rows and virtual groups interleaved (a virtual group by its
     * bucket's key name and heading, its most recent or newest member), the rows inside each virtual group, and
     * children among their siblings. A plain row of a bucket sorts by name as `<bucket key name> - <title>`, so PR
     * buckets sort by PR number. Ties fall back to the title, whatever the list's Order preference.
     */
    const layoutAuto = (group: Group, rule: CompiledInclude, unorderedKeys: readonly string[]) => {
      const groupBy = group.include.groupBy;
      const sortKey = groupOrderKey(group);
      const titleSorted = (list: readonly string[]) =>
        [...list].sort((a, b) => {
          const left = recordOf.get(a);
          const right = recordOf.get(b);
          return left && right ? SORTERS.name(left, right) : 0;
        });
      /** A workspace as a block sort item, named `name` (its title by default). */
      const workspaceItem = (key: string, name?: string): SortItem => {
        const record = recordOf.get(key);
        const parent = groupNests(group) ? (parentKeys.get(key) ?? null) : null;
        const times = record ? workspaceTimes(record) : { last: null, created: null };
        return { token: key, parent, name: name ?? (record ? labelOf(record) : key), projectRank: null, ...times };
      };
      if (groupBy === "none") {
        const keys = sortKey ? sortBlock(titleSorted(unorderedKeys).map((key) => workspaceItem(key)), sortKey) : unorderedKeys;
        return {
          tokens: keys,
          plain: keys,
          buckets: [] as { bucket: Bucket; keys: readonly string[] }[],
          prefixes: new Map<string, string>(),
          bucketOfRoot: new Map<string, Bucket>(),
        };
      }
      const included = new Set(unorderedKeys);
      /** The top-level included ancestor a workspace follows (itself when its parent is not included). */
      const rootOf = (key: string): string => {
        let current = key;
        const seen = new Set([key]);
        while (groupNests(group)) {
          const parent = parentKeys.get(current);
          if (!parent || !included.has(parent) || seen.has(parent)) break;
          seen.add(parent);
          current = parent;
        }
        return current;
      };
      const roots = new Map(unorderedKeys.map((key) => [key, rootOf(key)]));
      const bucketOfRoot = new Map<string, Bucket>();
      const bucketSize = new Map<string, number>();
      for (const key of unorderedKeys) {
        const record = recordOf.get(key);
        if (roots.get(key) !== key || !record) continue;
        const identity = input.pullRequests.get(key);
        const found = bucketOf(record, rule, groupBy, identity);
        if (!found) continue;
        // The key stays the bucket's identity (fold state, manual order); only the shown name changes.
        const bucket = { ...found, name: bucketName(found, identity) };
        bucketOfRoot.set(key, bucket);
        bucketSize.set(bucket.key, (bucketSize.get(bucket.key) ?? 0) + 1);
      }
      /** The virtual group a workspace shows in (its root's bucket, when that holds two or more); null otherwise. */
      const grouped = (key: string): Bucket | null => {
        const bucket = bucketOfRoot.get(roots.get(key) ?? key);
        return bucket && (bucketSize.get(bucket.key) ?? 0) >= 2 ? bucket : null;
      };
      /** A top-level workspace's sort name: with a bucket, its key name first (as its own row shows it). */
      const rootName = (key: string): string | undefined => {
        const bucket = bucketOfRoot.get(key);
        const record = recordOf.get(key);
        return bucket && record ? bucketedName(bucketKeyName(bucket, input.pullRequests.get(key), true), labelOf(record)) : undefined;
      };
      // Sorted, families keep together and the rows of each virtual group come out in order; the plain rows and
      // virtual groups are interleaved below.
      const keys = sortKey
        ? sortBlock(
            titleSorted(unorderedKeys).map((key) => workspaceItem(key, roots.get(key) === key ? rootName(key) : undefined)),
            sortKey,
          )
        : unorderedKeys;
      const firstTokens: string[] = [];
      const seenTokens = new Set<string>();
      const bucketByToken = new Map<string, Bucket>();
      for (const key of keys) {
        if (roots.get(key) !== key) continue;
        const bucket = grouped(key);
        const token = bucket ? virtualGroupToken(bucket.key) : key;
        if (bucket) bucketByToken.set(token, bucket);
        if (!seenTokens.has(token)) {
          seenTokens.add(token);
          firstTokens.push(token);
        }
      }
      /** A plain row or a virtual group as a block sort item (a virtual group by its members, children included). */
      const tokenItem = (token: string): SortItem => {
        const bucket = bucketByToken.get(token);
        if (!bucket) return { ...workspaceItem(token, rootName(token)), parent: null };
        const members = keys.flatMap((key) => (grouped(key)?.key === bucket.key ? (recordOf.get(key) ?? []) : []));
        const first = members.find((record) => roots.get(record.key) === record.key);
        const times = members.map(workspaceTimes);
        return {
          token,
          parent: null,
          name: bucketedName(bucketKeyName(bucket, first ? input.pullRequests.get(first.key) : undefined, false), bucket.name),
          projectRank: null,
          last: latestOf(times.map((entry) => entry.last)),
          created: latestOf(times.map((entry) => entry.created)),
        };
      };
      const stored = manualAuto(group) ? input.workspaceOrders[autoContainerId(group.id)] : undefined;
      const tokens = sortKey
        ? sortBlock(firstTokens.map(tokenItem), sortKey)
        : stored
          ? applyStoredOrder(firstTokens, stored, (token) => token)
          : firstTokens;
      const plainRoots = tokens.filter((token) => !bucketByToken.has(token));
      const plainRootSet = new Set(plainRoots);
      const plain = [...plainRoots, ...keys.filter((key) => roots.get(key) !== key && plainRootSet.has(roots.get(key) ?? key))];
      const buckets = tokens.flatMap((token) => {
        const bucket = bucketByToken.get(token);
        if (!bucket) return [];
        const members = keys.filter((key) => grouped(key)?.key === bucket.key);
        const order = manualAuto(group) ? input.workspaceOrders[virtualGroupContainerId(group.id, bucket.key)] : undefined;
        return [{ bucket, keys: order ? applyStoredOrder(members, order, (key) => key) : members }];
      });
      const prefixes = new Map<string, string>();
      for (const root of plainRoots) {
        const bucket = bucketOfRoot.get(root);
        const record = recordOf.get(root);
        const prefix = bucket && record ? bucketPrefix(bucket, record, input.pullRequests.get(root)) : null;
        if (prefix) prefixes.set(root, prefix);
      }
      return { tokens, plain, buckets, prefixes, bucketOfRoot };
    };
    /** Full orders of a group's included workspaces (`keys`), under its node's instance id. */
    const setAutoOrders = (group: Group, rule: CompiledInclude, nodeId: string, keys: readonly string[]) => {
      const layout = layoutAuto(group, rule, keys);
      // Plain rows' children follow the tokens, so a stored order keeps their order among their siblings.
      const tokenSet = new Set(layout.tokens);
      fullOrders.set(autoContainerId(nodeId), [...layout.tokens, ...layout.plain.filter((key) => !tokenSet.has(key))]);
      for (const { bucket, keys: members } of layout.buckets) fullOrders.set(virtualGroupContainerId(nodeId, bucket.key), members);
      const names = new Map<string, { readonly keyName: string; readonly name: string }>();
      for (const [root, bucket] of layout.bucketOfRoot) {
        const identity = input.pullRequests.get(root);
        names.set(root, { keyName: bucketKeyName(bucket, identity, true), name: bucket.name });
        const token = virtualGroupToken(bucket.key);
        if (!names.has(token) && layout.buckets.some((entry) => entry.bucket.key === bucket.key))
          names.set(token, { keyName: bucketKeyName(bucket, identity, false), name: bucket.name });
      }
      autoBuckets.set(nodeId, names);
    };
    // Each project node's workspaces in the selected order, before filters (`buckets`, below: after them).
    const listedByNode = bucketize(sortedListed, nodeKeyOf);
    const nodeGroups = new Map<string, readonly { readonly group: Group; readonly id: string }[]>();
    /** The project groups a project node shows, in the groups array order, with their instance ids (`GroupNode.id`). */
    const projectGroupsAt = (nodeKey: string) => {
      const known = nodeGroups.get(nodeKey);
      if (known) return known;
      const list = projectGroupsOf(doc, nodeKey, fallbacksOf(nodeKey)).map((group) => ({
        group,
        id: group.projectKey === nodeKey ? group.id : `${group.id}@${nodeKey}`,
      }));
      nodeGroups.set(nodeKey, list);
      return list;
    };
    interface Members {
      readonly own: readonly string[];
      readonly auto: readonly string[];
    }
    const rawInstanceKeys = new Map<string, Members>();
    /**
     * A project group's workspaces under a project node, before filters and before other groups' claims (see
     * `claimedBy`): those placed in it (of this project), and those its rule includes from this project's workspaces
     * it can hold (`ownsWorkspace`; children only of the same project).
     */
    const rawInstanceMembers = (group: Group, nodeKey: string): Members => {
      const cacheKey = `${group.id}@${nodeKey}`;
      const known = rawInstanceKeys.get(cacheKey);
      if (known) return known;
      const own = (fullGroupRows.get(group.id) ?? []).filter((key) => homes.get(key) === nodeKey);
      const rule = rules.get(group.id);
      const auto = rule ? includedKeys(group, rule, instanceRecords(group, nodeKey), new Set(own)) : [];
      const entry = { own, auto };
      rawInstanceKeys.set(cacheKey, entry);
      return entry;
    };
    /** The workspaces a project group may include under a project node, before filters. */
    const instanceRecords = (group: Group, nodeKey: string) =>
      (listedByNode.get(nodeKey) ?? []).filter((record) => ownsWorkspace(group, record));
    /**
     * A project's items in display order: its workspaces (`records`, sorted) and the project groups it shows, then the
     * stored manual order (its tokens: workspace keys and `g:<group id>`). A project group sorts like a workspace by the
     * same key: name by its name; last activity by its most recently prompted workspace, created by its newest one
     * (its workspaces before filters). An empty group sorts last among equals, groups among themselves in creation
     * order. Ties keep the workspaces first.
     */
    const projectSequence = (
      nodeKey: string,
      records: readonly WorkspaceRecord[],
      // Display order by default; the exclusion pass reads it before the claims, with `rawInstanceMembers`.
      membersOf: (group: Group, nodeKey: string) => Members = (group, at) => instanceMembers(group, at),
    ): string[] => {
      interface Item {
        readonly token: string;
        readonly label: string;
        readonly last: string | null;
        readonly created: string | null;
        readonly group: boolean;
        readonly empty: boolean;
        readonly seq: number;
      }
      const latest = (values: readonly (string | null)[]) =>
        values.reduce<string | null>((best, value) => (value !== null && (best === null || byTimeDesc(value, best) < 0) ? value : best), null);
      const items: Item[] = records.map((record, seq) => ({
        token: record.key,
        label: labelOf(record),
        last: record.lastPromptAt,
        created: record.createdAt,
        group: false,
        empty: false,
        seq,
      }));
      projectGroupsAt(nodeKey).forEach(({ group }, seq) => {
        const { own, auto } = membersOf(group, nodeKey);
        const members = [...own, ...auto].flatMap((key) => recordOf.get(key) ?? []);
        items.push({
          token: projectGroupToken(group.id),
          label: group.name,
          last: latest(members.map((record) => record.lastPromptAt)),
          created: latest(members.map((record) => record.createdAt)),
          group: true,
          empty: members.length === 0,
          seq,
        });
      });
      const compare = (a: Item, b: Item): number => {
        if (!a.group && !b.group) return a.seq - b.seq;
        const time =
          input.sort === "lastActivity" ? byTimeDesc(a.last, b.last) : input.sort === "created" ? byTimeDesc(a.created, b.created) : 0;
        if (time !== 0) return time;
        if (input.sort !== "name" && (a.empty || b.empty)) return a.empty && b.empty ? a.seq - b.seq : a.empty ? 1 : -1;
        return a.label.localeCompare(b.label) || (a.group === b.group ? a.seq - b.seq : a.group ? 1 : -1);
      };
      const tokens = items.sort(compare).map((item) => item.token);
      const stored = manual ? resolveWorkspaceOrder(input.workspaceOrders, nodeKey, fallbacksOf(nodeKey)) : undefined;
      return stored ? [...applyStoredOrder(tokens, stored, (entry) => entry)] : tokens;
    };
    const orderIndex = new Map(doc.projectOrder.map((key, index) => [key, index]));
    /** Node keys in the stored project order (own entry, else fallbacks); unlisted ones last, stable. */
    const byProjectOrder = (keys: readonly string[]) => {
      const ranks = new Map(keys.map((key) => [key, projectRank(orderIndex, key, fallbacksOf(key))]));
      return [...keys].sort((a, b) => (ranks.get(a) ?? 0) - (ranks.get(b) ?? 0));
    };
    const allBuckets = listedByNode;

    // Free arrangement (see `shared/arrangement.ts`): each container's full order, before filters.
    const arranged: ArrangedGrouping = byName ? "projectName" : "project";
    const listedProjects = byProjectOrder([...allBuckets.keys()]);
    const listedProjectSet = new Set(listedProjects);
    const projectGroupOf = new Map(
      listedProjects.map((key) => [key, resolveProjectGroup(doc, key, fallbacksOf(key))?.id ?? null] as const),
    );
    const hostOfProject = (key: string) => membersOf(key)[0]?.hostId ?? "";
    // Legacy top level: with several hosts, ungrouped projects cluster by host in configured order (unknown hosts
    // last); stable.
    const clusterHosts = !byName && input.showHosts && new Set(listedProjects.map(hostOfProject)).size > 1;
    /** The legacy order of a container (see `resolveArrangement`): every item it holds, filters ignored. */
    const legacyOf = (groupId: string | null): string[] => {
      const inContainer = listedProjects.filter((key) => projectGroupOf.get(key) === groupId);
      if (groupId === null) {
        const projectKeys = clusterHosts
          ? [...inContainer].sort((a, b) => rankOfHost(hostOfProject(a)) - rankOfHost(hostOfProject(b)))
          : inContainer;
        return [...topLevelGroups(doc).map((group) => groupToken(group.id)), ...projectKeys.map(projectToken)];
      }
      return [
        ...(fullGroupRows.get(groupId) ?? []).map(workspaceToken),
        ...subgroupsOf(doc, groupId).map((group) => groupToken(group.id)),
        ...inContainer.map(projectToken),
      ];
    };
    /** The other grouping's project keys read in this one: a host project's merged project, or a name's host projects. */
    const hostProjectsByName = new Map<string, string[]>();
    if (!byName)
      for (const key of listedProjects) {
        const nameKey = projectNameKey(projectNames.get(key) ?? "");
        const list = hostProjectsByName.get(nameKey);
        if (list) list.push(key);
        else hostProjectsByName.set(nameKey, [key]);
      }
    const aliasesOf = (key: string): readonly string[] =>
      byName
        ? projectNames.has(key)
          ? [projectNameKey(projectNames.get(key) ?? "")]
          : []
        : (hostProjectsByName.get(key) ?? []);
    /**
     * A stored token of an item not in the container right now that keeps its slot: a project not listed (an
     * offline host's) whose own membership still puts it here, or a workspace still placed here, itself or by
     * following its parent (a background one, or on an offline host).
     */
    const keepsSlot = (groupId: string | null) => (token: string): boolean => {
      const item = parseToken(token);
      if (item?.kind === "project") {
        if (listedProjectSet.has(item.key) || isProjectNameKey(item.key) !== byName) return false;
        const entry = membershipEntry(doc, item.key);
        return groupId === null ? !entry : entry?.id === groupId;
      }
      if (item?.kind === "workspace")
        return (
          groupId !== null &&
          (doc.workspaceMembership[item.key] === groupId || placedIn.get(item.key) === groupId) &&
          !gone(item.key)
        );
      return false;
    };
    const arrangements = new Map<string, readonly string[]>();
    arrangementOf = (groupId) => {
      const cacheKey = groupId ?? "";
      const known = arrangements.get(cacheKey);
      if (known) return known;
      const own = doc.arrangement[arrangementKey(arranged, groupId)];
      const fallback = own ? undefined : doc.arrangement[arrangementKey(otherArrangedGrouping(arranged), groupId)];
      const full = resolveArrangement(
        legacyOf(groupId),
        own ?? (fallback ? translateArrangement(fallback, aliasesOf) : undefined),
        own ? keepsSlot(groupId) : undefined,
      );
      arrangements.set(cacheKey, full);
      return full;
    };
    /** Workspace keys in their group's arranged order (a child's among its siblings too). */
    const inArrangedOrder = (groupId: string, keys: readonly string[]) => {
      const rank = new Map(arrangementOf(groupId).map((token, index) => [token, index]));
      const at = (key: string) => rank.get(workspaceToken(key)) ?? Number.MAX_SAFE_INTEGER;
      return [...keys].sort((a, b) => at(a) - at(b));
    };

    /*
     * Exclusion (`GroupInclude.exclude`, `groupExcludeOf`). Every group that includes workspaces is an instance (a
     * project group one per project node it shows under), taken in display order: depth-first as the list shows them,
     * a group, then its arranged subgroups and projects, a project's groups in its display order (pinned ones first).
     * All of it reads the workspaces before filters and search, so a filter never moves a workspace. A disabled rule
     * claims nothing, and so does a project group whose project is not listed (it has no instance).
     * - "groups" (greedy): the first greedy instance (in that order) whose rule matches a workspace claims it; no other
     *   instance, greedy or not, above or below it, includes it automatically. A workspace an included parent brings
     *   along counts as matched. Without a greedy claim, every matching instance includes it, as before.
     * - "parent" (greedy, ranking with "groups"): as "groups", and a child it claims whose parent it does not claim
     *   leaves its parent's tree everywhere (see `buildListModel`).
     * - "projects", "groups" and "parent": a workspace such an instance ends up including (after the claims) leaves its
     *   project's own lists, the pinned block and rows; it keeps its stored pin and comes back when it stops matching.
     * - "nowhere": inclusion is only a view; the workspace stays in its project too.
     * Exclusion only concerns automatic inclusion. A workspace placed in a group stays there whatever claims it; a
     * greedy group matching a workspace placed in it still claims it (it shows there as a placed row, so other groups
     * do not include it), and lists it in its included block only when it is placed elsewhere (a group never includes
     * its own placed rows).
     */
    interface Instance {
      readonly id: string;
      readonly group: Group;
      /** Its included workspaces before claims (`includedKeys`), in order. */
      readonly auto: readonly string[];
      /** What its rule matches, its own placed rows included (`includedSet`): what a greedy instance claims. */
      readonly matched: ReadonlySet<string>;
    }
    const instances: Instance[] = [];
    const instanceIds = new Set<string>();
    const addInstance = (group: Group, id: string, records: readonly WorkspaceRecord[], own: readonly string[]) => {
      const rule = rules.get(group.id);
      if (!rule || instanceIds.has(id)) return;
      instanceIds.add(id);
      const auto = includedKeys(group, rule, records, new Set(own));
      instances.push({ id, group, auto, matched: includedSet(group, rule, records, new Set()) });
    };
    const walkedProjects = new Set<string>();
    const walkProject = (nodeKey: string) => {
      if (!listedProjectSet.has(nodeKey) || walkedProjects.has(nodeKey)) return;
      walkedProjects.add(nodeKey);
      const byToken = new Map(projectGroupsAt(nodeKey).map((entry) => [projectGroupToken(entry.group.id), entry]));
      // As the project shows them: its pinned project groups in pinned order, then the others in its sequence.
      const rank = pinRankOf(nodeKey);
      const tokens = projectSequence(nodeKey, listedByNode.get(nodeKey) ?? [], rawInstanceMembers).filter((token) => byToken.has(token));
      const ordered = [
        ...tokens.filter((token) => rank.has(token)).sort((a, b) => (rank.get(a) ?? 0) - (rank.get(b) ?? 0)),
        ...tokens.filter((token) => !rank.has(token)),
      ];
      for (const token of ordered) {
        const entry = byToken.get(token);
        if (entry) addInstance(entry.group, entry.id, instanceRecords(entry.group, nodeKey), rawInstanceMembers(entry.group, nodeKey).own);
      }
    };
    const walkedGroups = new Set<string>();
    const walkGroup = (group: Group) => {
      if (walkedGroups.has(group.id) || isProjectGroup(group)) return;
      walkedGroups.add(group.id);
      addInstance(group, group.id, sortedListed, fullGroupRows.get(group.id) ?? []);
      for (const token of arrangementOf(group.id)) {
        const item = parseToken(token);
        const subgroup = item?.kind === "group" ? groupById.get(item.key) : undefined;
        if (subgroup && parentGroupOf(doc, subgroup)?.id === group.id) walkGroup(subgroup);
        else if (item?.kind === "project") walkProject(item.key);
      }
    };
    for (const token of arrangementOf(null)) {
      const item = parseToken(token);
      const group = item?.kind === "group" ? groupById.get(item.key) : undefined;
      if (group && parentGroupOf(doc, group) === null) walkGroup(group);
      else if (item?.kind === "project") walkProject(item.key);
    }
    // Anything the arrangements left out (none expected), after the rest.
    for (const group of topLevelGroups(doc)) walkGroup(group);
    for (const group of doc.groups) if (parentGroupOf(doc, group)) walkGroup(group);
    for (const nodeKey of listedProjects) walkProject(nodeKey);
    /** Per workspace, the greedy instance that claims it. */
    const claimedBy = new Map<string, string>();
    const greedy = (group: Group) => {
      const exclude = groupExcludeOf(group);
      return exclude === "groups" || exclude === "parent";
    };
    for (const instance of instances)
      if (greedy(instance.group))
        for (const key of instance.matched) if (!claimedBy.has(key)) claimedBy.set(key, instance.id);
    // "parent": a claimed child whose parent the same instance does not claim leaves its parent's tree (unless it
    // has a placement of its own, which wins over claims).
    const parentClaimers = new Set(instances.filter((instance) => groupExcludeOf(instance.group) === "parent").map((instance) => instance.id));
    if (parentClaimers.size > 0) {
      const detached = new Set<string>();
      for (const [key, instanceId] of claimedBy) {
        const parent = parentKeys.get(key);
        if (parentClaimers.has(instanceId) && parent && listedKeys.has(parent) && claimedBy.get(parent) !== instanceId && ownGroup(key) === undefined)
          detached.add(key);
      }
      detachedFromParent = detached;
    }
    /** Per instance id, its included workspaces after the claims, before filters, in order. */
    const finalAuto = new Map<string, readonly string[]>();
    /** Workspaces that leave their project's own lists: a "projects" or "groups" instance includes them. */
    const leavesProject = new Set<string>();
    for (const instance of instances) {
      // "Always include" (`includeClaimed`): another group's claim does not take its matches away.
      const keys = instance.group.include.includeClaimed
        ? instance.auto
        : instance.auto.filter((key) => (claimedBy.get(key) ?? instance.id) === instance.id);
      finalAuto.set(instance.id, keys);
      if (groupExcludeOf(instance.group) !== "nowhere") for (const key of keys) leavesProject.add(key);
    }
    /** A project group's workspaces under a project node, before filters, after the claims (see `rawInstanceMembers`). */
    const instanceMembers = (group: Group, nodeKey: string): Members => {
      const raw = rawInstanceMembers(group, nodeKey);
      const id = projectGroupsAt(nodeKey).find((entry) => entry.group.id === group.id)?.id;
      return { own: raw.own, auto: (id !== undefined ? finalAuto.get(id) : undefined) ?? raw.auto };
    };

    // Full orders, before filters: drags made while filtered keep the hidden rows' places. A project's hold its
    // project groups' tokens too.
    for (const [key, records] of allBuckets) {
      // Pinned ones included: the project's manual order keeps their slots for when they are unpinned.
      fullOrders.set(projectContainerId(key), projectSequence(key, records).filter((entry) => inProject(entry, allPinnedSet)));
      fullOrders.set(projectPinsContainerId(key), projectPinsOf(key));
    }
    for (const group of doc.groups) {
      const rule = rules.get(group.id);
      // Project groups: per project node they show under, below.
      if (!rule || isProjectGroup(group)) continue;
      setAutoOrders(group, rule, group.id, finalAuto.get(group.id) ?? []);
    }
    for (const [groupId, keys] of fullGroupRows) fullOrders.set(groupContainerId(groupId), inArrangedOrder(groupId, keys));
    for (const nodeKey of allBuckets.keys())
      for (const { group, id } of projectGroupsAt(nodeKey)) {
        const { own, auto } = instanceMembers(group, nodeKey);
        fullOrders.set(groupContainerId(id), inArrangedOrder(group.id, own));
        const rule = rules.get(group.id);
        if (rule) setAutoOrders(group, rule, id, auto);
      }

    const buckets = bucketize(sortedShown, nodeKeyOf);
    const shownProjects: ProjectNode[] = [];
    /** Group instances that still show while filtered (see `groupNode`). */
    const keepsWhileFiltered = new Map<string, boolean>();

    /**
     * A group's node. `scope`: a project group, the project node it shows under (it then holds only that project's
     * workspaces), its instance id, and whether it is pinned to the project.
     */
    const groupNode = (
      group: Group,
      parentId: string | null,
      subgroups: GroupNode[],
      scope: { readonly key: string; readonly id: string; readonly pinned: boolean } | null = null,
    ): GroupNode => {
      const nodeId = scope?.id ?? group.id;
      const members = scope ? [] : shownProjects.filter((project) => project.groupId === group.id);
      const id = groupContainerId(nodeId);
      const placed = (shownGroupRows.get(group.id) ?? []).filter((key) => !scope || homes.get(key) === scope.key);
      // The arrangement orders the group's own rows, "Manual order" or not (see `shared/arrangement.ts`).
      const nest = groupNests(group);
      const rows = container(id, inArrangedOrder(group.id, placed), id, true, true, undefined, group.id, null, nest);
      const rule = rules.get(group.id);
      let auto: AutoNode | null = null;
      if (rule) {
        const autoId = autoContainerId(nodeId);
        // A project group includes from its project's workspaces only (those it can hold: in "Name" grouping a
        // group made under one host's project includes that host's). Only what it keeps after the claims (read
        // before filters, see `claimedBy`); one that follows a parent the filters hide stays, so none is lost.
        const records = scope ? (buckets.get(scope.key) ?? []).filter((record) => ownsWorkspace(group, record)) : sortedShown;
        const kept = finalAuto.get(nodeId) ?? [];
        const keptSet = new Set(kept);
        const matched = includedKeys(group, rule, records, new Set(rows.keys)).filter((key) => keptSet.has(key));
        const matchedSet = new Set(matched);
        const placedSet = new Set(rows.keys);
        const stray = kept.filter((key) => shownKeys.has(key) && !matchedSet.has(key) && !placedSet.has(key));
        const layout = layoutAuto(group, rule, [...matched, ...stray]);
        // A predefined order keeps them still (they can still be placed in the group, above its divider).
        const reorderable = manualAuto(group);
        const plainRows = container(autoId, layout.plain, autoContainerId(group.id), reorderable, true, layout.prefixes, null, null, nest);
        const virtualGroups = layout.buckets.map(({ bucket, keys: members }): VirtualGroupNode => {
          const vgId = virtualGroupContainerId(nodeId, bucket.key);
          const collapseId = virtualGroupCollapseId(group.id, bucket.key);
          return {
            key: bucket.key,
            token: virtualGroupToken(bucket.key),
            name: bucket.name,
            collapseId,
            collapsed: isCollapsed("sections", collapseId),
            rows: container(vgId, members, virtualGroupContainerId(group.id, bucket.key), reorderable, true, undefined, null, null, nest),
            urgent: mostUrgent(members, indicators),
            statusCounts: statusCountsOf(members, indicators),
          };
        });
        const rowOf = new Map(plainRows.rows.map((row) => [row.key, row]));
        const groupOfToken = new Map(virtualGroups.map((node) => [node.token, node]));
        const entries = layout.tokens.flatMap((token): AutoEntry[] => {
          const node = groupOfToken.get(token);
          if (node) return [{ kind: "virtualGroup", group: node }];
          const row = rowOf.get(token);
          return row ? [{ kind: "row", row }] : [];
        });
        auto = {
          rows: plainRows,
          virtualGroups,
          entries,
          keys: [...plainRows.keys, ...virtualGroups.flatMap((node) => node.rows.keys)],
        };
      }
      const keys = [
        ...rows.keys,
        ...(auto?.keys ?? []),
        ...subgroups.flatMap((subgroup) => [
          ...subgroup.rows.keys,
          ...(subgroup.auto?.keys ?? []),
          ...subgroup.projects.flatMap(projectKeysOf),
        ]),
        ...members.flatMap(projectKeysOf),
      ];
      const entries = arrangedEntries(arrangementOf(group.id), [
        ...rows.rows.map((row): ArrangedEntry => ({ kind: "row", token: workspaceToken(row.key), row })),
        ...subgroups.map((subgroup): ArrangedEntry => ({ kind: "group", token: groupToken(subgroup.group.id), group: subgroup })),
        ...members.map((project): ArrangedEntry => ({ kind: "project", token: projectToken(project.key), project })),
      ]);
      const node: GroupNode = {
        kind: "group",
        order: groupOrderOf(doc, group),
        id: nodeId,
        group,
        parentId,
        projectKey: scope?.key ?? null,
        pinned: scope?.pinned ?? false,
        collapsed: isCollapsed("groups", group.id),
        subgroups: entries.flatMap((entry) => (entry.kind === "group" ? [entry.group] : [])),
        projects: entries.flatMap((entry) => (entry.kind === "project" ? [entry.project] : [])),
        entries,
        allProjectKeys: [...subgroups.flatMap((subgroup) => subgroup.allProjectKeys), ...members.map((project) => project.key)],
        rows,
        auto,
        count: new Set(keys).size,
        urgent: mostUrgent(keys, indicators),
        statusCounts: statusCountsOf(keys, indicators),
      };
      groupNodes.set(nodeId, node);
      // What keeps it showing while filtered, as before the count became workspaces only: with automatic
      // inclusion its workspaces, else its projects (shown even without a match) and workspaces, subgroups'
      // included.
      keepsWhileFiltered.set(
        nodeId,
        auto
          ? node.count > 0
          : members.length + rows.keys.length > 0 || subgroups.some((subgroup) => keepsWhileFiltered.get(subgroup.id) === true),
      );
      return node;
    };

    const isWorkspaceKey = (token: string) => projectGroupIdOf(token) === null;
    for (const key of byProjectOrder([...buckets.keys()])) {
      const records = buckets.get(key) ?? [];
      // As in Paseo's sidebar, pinned workspaces leave their project, and so do workspaces placed in a group (a
      // pinned one placed in a group shows there too); the project stays even when all have left. Its project
      // groups are items among its workspaces. A workspace a group that excludes from projects includes
      // automatically (or that follows an included parent there) shows in that group only, not in the project's
      // pinned block or rows (`leavesProject`); it keeps its stored pin and comes back when it stops matching.
      const keys = projectSequence(key, records).filter((entry) => inProject(entry, pinnedSet) && !leavesProject.has(entry));
      const split = splitPins(key, keys);
      // While searching, projects whose matches are all pinned hide.
      if (searching && keys.length === 0) continue;
      const projectMembers = membersOf(key);
      const first = projectMembers[0];
      const fallbackKeys = fallbacksOf(key);
      const pinnedTokens = new Set(split.pins.filter((token) => !isWorkspaceKey(token)));
      // While filtered, project groups without a match hide.
      const groupByToken = new Map(
        projectGroupsAt(key).flatMap(({ group, id }) => {
          const token = projectGroupToken(group.id);
          const node = groupNode(group, null, [], { key, id, pinned: pinnedTokens.has(token) });
          return !filtered || keepsWhileFiltered.get(node.id) ? [[token, node] as const] : [];
        }),
      );
      // Pinned rows always reorder (by their pinned list) and are never capped; they do not count against it.
      const pins = container(projectPinsContainerId(key), split.pins.filter(isWorkspaceKey), key, true, false, undefined, null, key);
      // Project groups are never capped and do not count against it.
      const rows = container(projectContainerId(key), split.rest.filter(isWorkspaceKey), key, manual, true);
      const entriesOf = (tokens: readonly string[], shown: RowContainer): ProjectEntry[] => {
        const rowOf = new Map(shown.rows.map((row) => [row.key, row]));
        return tokens.flatMap((token): ProjectEntry[] => {
          const group = groupByToken.get(token);
          if (group) return [{ kind: "group", token, group }];
          const row = rowOf.get(token);
          return row ? [{ kind: "row", token, row }] : [];
        });
      };
      const pinEntries = entriesOf(split.pins, pins);
      const entries = entriesOf(split.rest, rows);
      const groups = [...pinEntries, ...entries].flatMap((entry) => (entry.kind === "group" ? [entry.group] : []));
      const node: ProjectNode = {
        kind: "project",
        key,
        title: (first ? projectNames.get(first.key) : undefined) ?? records[0]?.projectName ?? key,
        hostId: first?.hostId ?? records[0]?.hostId ?? "",
        members: projectMembers,
        fallbackKeys,
        groupId: resolveProjectGroup(doc, key, fallbackKeys)?.id ?? null,
        collapsed: isCollapsed("projects", key),
        pins,
        rows,
        pinEntries,
        entries,
        groups,
        count: 0,
        urgent: null,
        statusCounts: {},
      };
      const all = projectKeysOf(node);
      const complete: ProjectNode = {
        ...node,
        count: new Set(all).size,
        urgent: mostUrgent(all, indicators),
        statusCounts: statusCountsOf(all, indicators),
      };
      projects.set(key, complete);
      shownProjects.push(complete);
    }
    // Merged projects span hosts: no host tags; rows show their host with the host field.
    multiHost = !byName && input.showHosts && new Set(shownProjects.map((project) => project.hostId)).size > 1;

    // While filtered or searching, groups and subgroups without a matching project hide.
    topGroups = topLevelGroups(doc).flatMap((group) => {
      const subgroups = subgroupsOf(doc, group.id)
        .map((subgroup) => groupNode(subgroup, group.id, []))
        .filter((subgroup) => !filtered || keepsWhileFiltered.get(subgroup.id));
      const node = groupNode(group, null, subgroups);
      return !filtered || keepsWhileFiltered.get(node.id) ? [node] : [];
    });

    topEntries = arrangedEntries(arrangementOf(null), [
      ...topGroups.map((group): ArrangedEntry => ({ kind: "group", token: groupToken(group.group.id), group })),
      ...shownProjects
        .filter((project) => project.groupId === null)
        .map((project): ArrangedEntry => ({ kind: "project", token: projectToken(project.key), project })),
    ]);
    topGroups = topEntries.flatMap((entry) => (entry.kind === "group" ? [entry.group] : []));
    ungrouped = topEntries.flatMap((entry) => (entry.kind === "project" ? [entry.project] : []));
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
      statusCounts: statusCountsOf(keys, indicators),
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

  // Row placements in display order; a workspace's first one is where jumps go. Jumps go to where the workspace
  // belongs: its project or the group it is placed in; then its Pinned row; and to a row a group merely includes
  // (its auto block) only when that is its only one.
  const placements = new Map<string, Placement>();
  const displayOrder: string[] = [];
  const headingSpans = new Map<string, readonly [number, number]>();
  const displayRowIds: string[] = [];
  const addToDisplayOrder = (key: string, rowId: string) => {
    displayOrder.push(key);
    displayRowIds.push(rowId);
  };
  /** Runs `draw` and records the slice of `displayOrder` it adds as `id`'s span. */
  const spanOf = (id: string, draw: () => void) => {
    const start = displayOrder.length;
    draw();
    headingSpans.set(id, [start, displayOrder.length]);
  };
  const pinnedPlacements = new Map<string, Placement>();
  const includedPlacements = new Map<string, Placement>();
  const place = (rows: RowContainer, parents: CollapseTargets, kind: "home" | "pinned" | "included" = "home") => {
    const target = kind === "included" ? includedPlacements : kind === "pinned" ? pinnedPlacements : placements;
    const groups = (parents.groups ?? []).filter((id) => isCollapsed("groups", id));
    const projectIds = (parents.projects ?? []).filter((id) => isCollapsed("projects", id));
    const sectionIds = (parents.sections ?? []).filter((id) => isCollapsed("sections", id));
    const pinnedFolded = parents.pinned === true && input.pinnedCollapsed;
    const lineage = lineages.get(rows.id);
    const visibleRoots = new Set(rows.rows.map((row) => row.key));
    for (const key of rows.keys) {
      if (target.has(key)) continue;
      const ancestors = lineage?.get(key) ?? [];
      const isFolded = folds.get(rows.id) ?? ((ancestor: string) => isCollapsed("workspaces", ancestor));
      const folded = ancestors.filter(isFolded);
      const collapsed: CollapseTargets | null =
        groups.length === 0 && projectIds.length === 0 && sectionIds.length === 0 && !pinnedFolded && folded.length === 0
          ? null
          : {
              ...(groups.length > 0 ? { groups } : null),
              ...(projectIds.length > 0 ? { projects: projectIds } : null),
              ...(sectionIds.length > 0 ? { sections: sectionIds } : null),
              ...(folded.length > 0 ? { workspaces: folded } : null),
              ...(pinnedFolded ? { pinned: true } : null),
            };
      target.set(key, {
        rowId: rowIdOf(rows.id, key),
        containerId: rows.id,
        collapsed,
        cappedBy: visibleRoots.has(ancestors[ancestors.length - 1] ?? key) ? null : rows.id,
      });
    }
  };
  if (pinned) place(pinned.rows, { pinned: true }, "pinned");
  /** A project's pinned block (its rows, then its pinned project groups), then the rest likewise. */
  const placeProject = (project: ProjectNode, groupIds: string[]) => {
    const projectIds = [project.key];
    place(project.pins, { groups: groupIds, projects: projectIds });
    for (const entry of project.pinEntries) if (entry.kind === "group") placeGroup(entry.group, groupIds, projectIds);
    place(project.rows, { groups: groupIds, projects: projectIds });
    for (const entry of project.entries) if (entry.kind === "group") placeGroup(entry.group, groupIds, projectIds);
  };
  const placeAuto = (node: GroupNode, groupIds: string[], projectIds: readonly string[]) => {
    if (!node.auto) return;
    for (const entry of node.auto.entries)
      if (entry.kind === "virtualGroup") {
        place(entry.group.rows, { groups: groupIds, projects: [...projectIds], sections: [entry.group.collapseId] }, "included");
        virtualGroupIds.push(entry.group.collapseId);
      }
    place(node.auto.rows, { groups: groupIds, projects: [...projectIds] }, "included");
  };
  /**
   * A group's arranged entries in display order (its own rows where the first one shows), then its included ones.
   * `projectIds`: the project a project group sits in.
   */
  const placeGroup = (node: GroupNode, outer: readonly string[], projectIds: readonly string[] = []) => {
    const groupIds = [node.group.id, ...outer];
    const placeRows = () => place(node.rows, { groups: groupIds, projects: [...projectIds] });
    let rowsPlaced = false;
    for (const entry of node.entries) {
      if (entry.kind === "row") {
        if (!rowsPlaced) placeRows();
        rowsPlaced = true;
      } else if (entry.kind === "group") placeGroup(entry.group, groupIds);
      else placeProject(entry.project, groupIds);
    }
    if (!rowsPlaced) placeRows();
    placeAuto(node, groupIds, projectIds);
  };
  for (const entry of topEntries) {
    if (entry.kind === "group") placeGroup(entry.group, []);
    else if (entry.kind === "project") placeProject(entry.project, []);
  }
  for (const section of sections) place(section.rows, { sections: [section.key] });
  if (searchResults) place(searchResults, {});

  // The rows as drawn, top to bottom (children after their parent; rows behind "Show more" left out): the order a
  // Shift+click range runs over. Placements above go container by container, not row by row.
  const orderRow = (row: RowNode) => {
    addToDisplayOrder(row.key, row.rowId);
    for (const child of row.children) orderRow(child);
  };
  const orderProjectEntries = (entries: readonly ProjectEntry[]) => {
    for (const entry of entries) if (entry.kind === "row") orderRow(entry.row);
    else orderGroup(entry.group);
  };
  const orderProject = (project: ProjectNode) =>
    spanOf(project.key, () => {
      orderProjectEntries(project.pinEntries);
      orderProjectEntries(project.entries);
    });
  function orderGroup(node: GroupNode): void {
    spanOf(node.id, () => {
      for (const entry of node.entries)
        if (entry.kind === "row") orderRow(entry.row);
        else if (entry.kind === "group") orderGroup(entry.group);
        else orderProject(entry.project);
      for (const entry of node.auto?.entries ?? [])
        if (entry.kind === "virtualGroup")
          spanOf(entry.group.collapseId, () => {
            for (const row of entry.group.rows.rows) orderRow(row);
          });
        else orderRow(entry.row);
    });
  }
  if (pinned)
    spanOf(PINNED_CONTAINER, () => {
      for (const row of pinned.rows.rows) orderRow(row);
    });
  for (const entry of topEntries)
    if (entry.kind === "group") orderGroup(entry.group);
    else if (entry.kind === "project") orderProject(entry.project);
  for (const section of sections)
    spanOf(section.key, () => {
      for (const row of section.rows.rows) orderRow(row);
    });
  if (searchResults) for (const row of searchResults.rows) orderRow(row);

  // The most recently prompted workspace on display (pins included).
  let latest: WorkspaceRecord | null = null;
  for (const record of shown) if (latest === null || SORTERS.lastActivity(record, latest) < 0) latest = record;

  const pinnedShowing = pinned !== null;
  const shownTargets: CollapseTargets =
    isProjectGrouping(grouping)
      ? {
          // Subgroups too: expanding a group must not leave a folded subgroup inside it.
          groups: [
            ...new Set([
              ...topGroups.flatMap((group) => [group.group.id, ...group.subgroups.map((subgroup) => subgroup.group.id)]),
              // Project groups follow collapse-all like the other groups.
              ...[...projects.values()].flatMap((project) => project.groups.map((group) => group.group.id)),
            ]),
          ],
          projects: [...projects.keys()],
          // Virtual groups fold in the sections kind.
          sections: virtualGroupIds,
          workspaces: [...shownParents],
          pinned: pinnedShowing,
        }
      : // Sections own their rows here, so a bulk action leaves the projects' own fold state alone.
        {
          groups: [],
          projects: [],
          sections: sections.map((section) => section.key),
          workspaces: [...shownParents],
          pinned: pinnedShowing,
        };
  // Folded groups hide their projects, so those do not decide whether everything on screen is folded; nor do parent
  // workspaces: with every top-level section folded none shows, and with one open the list is not all folded.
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
    detachedFromParent,
    filtered,
    empty: filtered && listed.length > 0 && shown.length === 0,
    pinned,
    groups: topGroups,
    ungrouped,
    entries: topEntries,
    sections,
    searchResults,
    multiHost,
    projects,
    groupNodes,
    containers,
    indicators,
    hiddenKeys,
    homeProjectOf: (key) => homes.get(key) ?? null,
    workspaceGroupOf: (key) => placedIn.get(key) ?? null,
    workspaceGroupNodeOf: (key) => {
      const groupId = placedIn.get(key);
      if (!groupId) return null;
      const home = homes.get(key);
      const group = doc.groups.find((entry) => entry.id === groupId);
      return group && isProjectGroup(group) && home !== undefined && group.projectKey !== home ? `${groupId}@${home}` : groupId;
    },
    inheritedGroupOf: (key) => inherited.get(key) ?? null,
    latestKey: latest?.key ?? null,
    displayOrder,
    headingSpans,
    displayRowIds,
    placementOf: (key) => (key ? (placements.get(key) ?? pinnedPlacements.get(key) ?? includedPlacements.get(key) ?? null) : null),
    fullOrderOf: (id) => fullOrders.get(id) ?? [],
    arrangementOf,
    autoBucketOf: (groupNodeId, token) => autoBuckets.get(groupNodeId)?.get(token) ?? null,
    projectPinsOf,
    projectPinOf: (key) => {
      const project = homeNodes.get(key);
      return project === undefined
        ? null
        : { project, fallbackKeys: fallbacksOf(project), pinned: pinRankOf(project).has(key) };
    },
    shownTargets,
    allCollapsed,
  };
}
