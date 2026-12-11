import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";
import { type ArrangedGrouping, arrangementKey, groupToken, withGroupOrder } from "./arrangement";
import { projectNameKey } from "./project-identity";

/** The palette's full-strength colors. */
export const BASE_GROUP_COLORS = ["gray", "red", "orange", "yellow", "green", "teal", "blue", "purple", "pink"] as const;
/** The muted twin of each hue (gray has none): half as saturated, toward the theme's foreground (see `mutedColor`). */
export const MUTED_GROUP_COLORS = [
  "red-muted",
  "orange-muted",
  "yellow-muted",
  "green-muted",
  "teal-muted",
  "blue-muted",
  "purple-muted",
  "pink-muted",
] as const;
/** Named colors of groups, projects and Pinned. Stored by name; the client maps each to a display color. */
export const GROUP_COLORS = [...BASE_GROUP_COLORS, ...MUTED_GROUP_COLORS] as const;
export type GroupColor = (typeof GROUP_COLORS)[number];
export type BaseGroupColor = (typeof BASE_GROUP_COLORS)[number];

/** A group icon: a Lucide export name (PascalCase, e.g. "FolderGit2") or a single emoji. */
export const groupIcon = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("lucide"), name: z.string().regex(/^[A-Z][A-Za-z0-9]*$/) }),
  z.object({ kind: z.literal("emoji"), value: z.string().min(1).max(16) }),
]);
export type GroupIcon = z.output<typeof groupIcon>;

/** How a group sub-groups the workspaces it includes automatically (see `shared/auto-include.ts`). */
export const AUTO_GROUP_BY = ["none", "project", "pullRequest", "pullRequestStack", "name"] as const;
export type AutoGroupBy = (typeof AUTO_GROUP_BY)[number];

/**
 * The predefined order of a group's included workspaces: "none" follows the list's Order preference (and their
 * stored manual order with "Manual order"); any other keeps them in that order, whatever the preference says.
 */
export const GROUP_ORDERS = ["none", "name", "activity", "created"] as const;
export type GroupOrder = (typeof GROUP_ORDERS)[number];

/**
 * Where a group's included workspaces stop showing: "nowhere" (inclusion is only a view), "projects" (they leave
 * their project's own lists), "groups" (that, and no other group includes them automatically), "parent" (that, and
 * a child among them leaves its parent's tree: it shows nowhere under its parent, see `buildListModel`). See
 * `GroupInclude.exclude` and `groupExcludeOf`.
 */
export const GROUP_EXCLUDES = ["nowhere", "projects", "groups", "parent"] as const;
export type GroupExclude = (typeof GROUP_EXCLUDES)[number];

/** A group's own "Group child workspaces" (see `Group.childTree`). */
export const CHILD_TREES = ["default", "always", "never"] as const;
export type ChildTree = (typeof CHILD_TREES)[number];

/** What a rule condition tests: a choice field (any of its values) or a pattern field (one regular expression). */
export const CONDITION_FIELDS = ["host", "project", "label", "status", "title", "branch"] as const;
export type ConditionField = (typeof CONDITION_FIELDS)[number];
/** The fields whose condition holds one regular expression source rather than a list of choices. */
export const PATTERN_FIELDS: readonly ConditionField[] = ["title", "branch"];
export const isPatternField = (field: ConditionField): boolean => PATTERN_FIELDS.includes(field);

/**
 * One condition of a rule section. Choice fields hold the values any of which matches: `host` server ids, `project`
 * project-name keys (`name:<name>`, so one choice covers the project on every host), `label` label keys ("" for
 * unlabelled: the workspace carries any of them), `status` workspace indicators (`WorkspaceIndicator`; an unknown
 * one matches no workspace). `title` and `branch` hold one case-insensitive regular expression source (`values[0]`).
 * `not` negates it ("and not": none of the values matches, the pattern does not match). A condition without a
 * value (no choice, an empty pattern) is no constraint.
 */
const condition = z.object({
  field: z.enum(CONDITION_FIELDS),
  values: z.array(z.string()).default([]),
  not: z.boolean().default(false),
});
export type Condition = z.output<typeof condition>;

/**
 * One rule section (a row of the rule builder): its conditions, ANDed, and `name`, a template that names the
 * sub-groups of the workspaces it matches when grouping by name (see `bucketOf`), "" for none. Rows were stored
 * as bare condition arrays before they had names: such a row reads as one with no name.
 */
const ruleSection = z.preprocess(
  (value) => (Array.isArray(value) ? { conditions: value } : value),
  z.object({
    conditions: z.array(condition).default([]),
    name: z.string().max(200).catch("").default(""),
  }),
);
export type RuleSection = z.output<typeof ruleSection>;

/** The fields stored before rules had sections, in the order their conditions are migrated. */
const LEGACY_FIELDS = [
  ["hosts", "host"],
  ["projects", "project"],
  ["labels", "label"],
  ["statuses", "status"],
  ["title", "title"],
  ["branch", "branch"],
] as const;

/**
 * A rule stored before sections (`hosts`, `projects`, `labels`, `statuses` any-of lists and `title` / `branch`
 * patterns, all ANDed, an empty one no constraint) as one section with the same meaning: one any-of condition per
 * non-empty list and one per non-blank pattern. The old fields are dropped, so they are never written again. A
 * value that already has `sections` (or is not an object) passes through.
 */
export function migrateInclude(value: unknown): unknown {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return value;
  const raw = value as Record<string, unknown>;
  const legacy = LEGACY_FIELDS.some(([key]) => key in raw);
  if (!legacy) return value;
  const { hosts: _h, projects: _p, labels: _l, statuses: _s, title: _t, branch: _b, ...rest } = raw;
  if ("sections" in raw) return rest;
  const section: { field: ConditionField; values: string[]; not: boolean }[] = [];
  for (const [key, field] of LEGACY_FIELDS) {
    const stored = raw[key];
    if (Array.isArray(stored)) {
      const values = stored.filter((entry): entry is string => typeof entry === "string");
      if (values.length > 0) section.push({ field, values, not: false });
    } else if (typeof stored === "string" && stored.trim() !== "") section.push({ field, values: [stored], not: false });
  }
  return { ...rest, sections: section.length > 0 ? [{ conditions: section, name: "" }] : [] };
}

/**
 * Automatic inclusion: with `enabled`, the group also lists every workspace its rule matches. The rule is
 * `sections`: a workspace matches when ANY section matches, and a section matches when ALL its conditions hold (see
 * `Condition`; several conditions on one field are ANDed as written). A section without conditions, and a rule
 * without sections, match every workspace. A section's `name` names sub-groups when grouping by name (`RuleSection`).
 * Documents stored before sections are converted on read (`migrateInclude`), and so are sections stored as bare
 * condition arrays (`RuleSection`).
 * `groupBy` narrows the matches to those it can place (see `qualifiesForGroupBy`) and clusters them.
 * `order` is the included workspaces' predefined order (`GroupOrder`): with one set they cannot be reordered by
 * dragging, and their stored manual orders are ignored, yet kept for when it is set back to "none".
 * `exclude` (`GroupExclude`) is where the included workspaces stop showing; null (unset, and every document stored
 * before it existed) means the group kind's default (`groupExcludeOf`).
 */
const groupInclude = z.preprocess(
  migrateInclude,
  z.object({
    enabled: z.boolean().default(false),
    sections: z.array(ruleSection).default([]),
    // An unknown mode (a newer version's) reads as none rather than dropping the document.
    groupBy: z.enum(AUTO_GROUP_BY).catch("none").default("none"),
    order: z.enum(GROUP_ORDERS).catch("none").default("none"),
    exclude: z.enum(GROUP_EXCLUDES).nullable().catch(null).default(null),
    /** Includes every workspace its rule matches, even one another group claims ("groups"/"parent" exclusion). */
    includeClaimed: z.boolean().catch(false).default(false),
    /**
     * Group by Name: a pattern that names the buckets, tried on the title then the branch; its first capture group,
     * else its whole match. A matched section's own name comes first; empty: the rule's own title and branch
     * patterns name them (see `bucketOf`).
     */
    namePattern: z.string().catch("").default(""),
  }),
);
export type GroupInclude = z.output<typeof groupInclude>;
export const DEFAULT_INCLUDE: GroupInclude = groupInclude.parse({});

const group = z.object({
  /** Stable id, never reused; membership references it. */
  id: z.string().min(1),
  name: z.string().trim().min(1).max(80),
  color: z.enum(GROUP_COLORS).nullable().default(null),
  icon: groupIcon.nullable().default(null),
  /**
   * Parent group id: set on a subgroup (one level only). The parent must be a top-level group;
   * otherwise (missing, itself a subgroup, or this group) the group shows as top-level.
   */
  parentId: z.string().min(1).nullable().default(null),
  /**
   * Owning project of a project group (a group inside one project, see `isProjectGroup`): the project node key it
   * was created under, `ProjectRef.key` in "Project" grouping or `name:<name>` in "Name" grouping. Null for every
   * other group. A project group has no parent and no subgroups (`parentId` is ignored on it).
   */
  projectKey: z.string().min(1).nullable().default(null),
  include: groupInclude.default(DEFAULT_INCLUDE),
  /** While the group shows no workspaces (its heading's count is 0), its heading is drawn in muted grey, not its color. */
  muteWhenEmpty: z.boolean().default(false),
  /**
   * Whether its rows nest child workspaces under their parent: "default" follows the parent group's setting (a
   * subgroup) or the display preference "Group child workspaces"; "always" and "never" override it.
   */
  childTree: z.enum(CHILD_TREES).catch("default").default("default"),
});
export type Group = z.output<typeof group>;

/**
 * Host-scoped (shared across devices) groups document.
 * `groups` array order is the display order (top-level groups, and each group's subgroups among themselves). `membership` maps a project key
 * (`ProjectRef.key`, host-qualified, or `name:<name>` for project-name grouping, see `project-identity.ts`) to a group id ("": ungrouped
 * on purpose); unmapped projects are ungrouped.
 * `projectOrder` is the Sidebar+ project display order (project keys) inside every group and ungrouped;
 * unlisted projects follow, in their natural order.
 * `workspaceMembership` maps a workspace key to the group it was placed in directly (project groupings only; it then leaves its
 * project). "" keeps it in its project on purpose (a child workspace that would otherwise follow its parent). Entries naming a
 * deleted group or an archived workspace are ignored, and dropped on the next write.
 * A group's `include` (default: off) makes it also list workspaces by rule (see `GroupInclude`); that is a view, not a
 * placement: they stay where they are too, unless its `exclude` takes them out of their project or other groups.
 * `arrangement` holds the free order of each container (top level, group, subgroup) per project grouping: groups,
 * projects and placed workspaces interleaved (see `shared/arrangement.ts`). Containers without one show the order
 * the fields above give.
 * `projectPins` lists, per project key (as `membership`: `ProjectRef.key`, or `name:<name>` in project-name grouping),
 * the workspaces pinned to that project, in their display order: they show in a block at the top of the project,
 * above a divider (see `shared/project-pins.ts`). Separate from Paseo's own pin (the Pinned section). The lists
 * also hold the project's pinned project groups, as `g:<group id>` tokens (`projectGroupToken`).
 * A group with `projectKey` is a project group: it shows inside that project, among the project's workspaces
 * (see `projectGroupsOf`), and holds only that project's workspaces (`ownsWorkspace`).
 */
export const groupsSettings = defineSettings({
  id: "groups",
  scope: "host",
  version: 1,
  schema: z
    .object({
      groups: z.array(group).default([]),
      membership: z.record(z.string(), z.string()).default({}),
      projectOrder: z.array(z.string()).default([]),
      workspaceMembership: z.record(z.string(), z.string()).default({}),
      arrangement: z.record(z.string(), z.array(z.string())).default({}),
      projectPins: z.record(z.string(), z.array(z.string())).default({}),
    })
    .refine((doc) => new Set(doc.groups.map((entry) => entry.id)).size === doc.groups.length, {
      message: "Group ids must be unique",
      path: ["groups"],
    }),
});

export type GroupsDocument = z.output<typeof groupsSettings.schema>;

export const EMPTY_GROUPS: GroupsDocument = groupsSettings.schema.parse({});

/** A group inside one project (`Group.projectKey`), rather than a top-level group or a subgroup. */
export const isProjectGroup = (group: Group): boolean => (group.projectKey ?? null) !== null;

/** A project group's token in a project's pinned list and manual workspace order (workspace keys are JSON arrays). */
export const projectGroupToken = (groupId: string): string => `g:${groupId}`;

/** The group id of a project group token; null for a workspace key. */
export function projectGroupIdOf(token: string): string | null {
  return token.startsWith("g:") && token.length > 2 ? token.slice(2) : null;
}

/**
 * The project groups a project node shows, in the groups array order: those owned by its own key or by one of its
 * `fallbackKeys` (see `shared/project-identity.ts`). In "Project" grouping a project shows the groups made under
 * its key and under its name's key; in "Name" grouping a merged project shows the groups made under its name's key
 * and under each member project's key.
 */
export function projectGroupsOf(doc: GroupsDocument, key: string, fallbackKeys: readonly string[]): Group[] {
  const keys = new Set([key, ...fallbackKeys]);
  return doc.groups.filter((entry) => entry.projectKey !== null && keys.has(entry.projectKey));
}

/**
 * The project group may hold the workspace: the workspace's project is the group's project, by its host project
 * key or its name's key. Always true for other groups.
 */
export function ownsWorkspace(group: Group, workspace: { readonly projectKey: string; readonly projectName: string }): boolean {
  return (
    !isProjectGroup(group) ||
    group.projectKey === workspace.projectKey ||
    group.projectKey === projectNameKey(workspace.projectName)
  );
}

/** The group a project belongs to, or null when ungrouped or its group no longer exists (or is a project group). */
export function groupOfProject(doc: GroupsDocument, projectKey: string): Group | null {
  const groupId = doc.membership[projectKey];
  if (!groupId) return null;
  const group = doc.groups.find((entry) => entry.id === groupId);
  return group && !isProjectGroup(group) ? group : null;
}

/** The exclusion a group kind has while its own is unset: "projects" for a project group, "nowhere" for the others. */
export const defaultExcludeOf = (projectGroup: boolean): GroupExclude => (projectGroup ? "projects" : "nowhere");

/** Where the group's included workspaces stop showing: its own setting, else its kind's default. */
export function groupExcludeOf(group: Group): GroupExclude {
  return group.include.exclude ?? defaultExcludeOf(isProjectGroup(group));
}

/**
 * The group's parent when it is a valid subgroup (the parent exists and is a top-level group); otherwise null.
 * Project groups have none.
 */
/**
 * The order a group keeps its included workspaces in: its own, else (set to "none") the order of its parent group
 * when that one includes workspaces too, so a subgroup is sorted like the group it sits in.
 */
export function groupOrderOf(doc: GroupsDocument, group: Group): GroupOrder {
  const own = group.include.order ?? "none";
  if (own !== "none") return own;
  const parent = parentOf(doc, group);
  return parent?.include.enabled ? (parent.include.order ?? "none") : "none";
}

export function parentOf(doc: GroupsDocument, group: Group): Group | null {
  if (!group.parentId || group.parentId === group.id || isProjectGroup(group)) return null;
  const parent = doc.groups.find((entry) => entry.id === group.parentId);
  return parent && parent.parentId === null && !isProjectGroup(parent) ? parent : null;
}

/** Groups shown at the top level, in display order: groups without a valid parent, project groups left out. */
export function topLevelGroups(doc: GroupsDocument): Group[] {
  return doc.groups.filter((entry) => !isProjectGroup(entry) && parentOf(doc, entry) === null);
}

/** A top-level group's subgroups, in display order. */
export function subgroupsOf(doc: GroupsDocument, groupId: string): Group[] {
  return doc.groups.filter((entry) => entry.parentId === groupId && parentOf(doc, entry)?.id === groupId);
}

/**
 * The group can move under the top-level group `parentId`, or to the top level (null): not a project group (it stays
 * in its project), and, to become a subgroup, without subgroups of its own (groups nest one level) and under another
 * top-level group.
 */
export function canMoveGroup(doc: GroupsDocument, id: string, parentId: string | null): boolean {
  const moved = doc.groups.find((entry) => entry.id === id);
  if (!moved || isProjectGroup(moved)) return false;
  if (parentId === null) return true;
  const parent = doc.groups.find((entry) => entry.id === parentId);
  return (
    parent !== undefined &&
    parent.id !== id &&
    !isProjectGroup(parent) &&
    parentOf(doc, parent) === null &&
    subgroupsOf(doc, id).length === 0
  );
}

/**
 * The document with the group moved under `parentId` (null: to the top level), its contents (projects, placed
 * workspaces, rule, own arrangements) unchanged; unchanged when it cannot move there (`canMoveGroup`). Its token
 * leaves the old container's lists in both project groupings. With `placement`, the new container's list in that
 * grouping becomes `placement.order` (which names the group), and the groups array follows it (as a drag does);
 * without it, and in the other grouping, the group takes its default slot: last among the container's groups.
 */
export function withGroupMoved(
  doc: GroupsDocument,
  id: string,
  parentId: string | null,
  placement?: { readonly grouping: ArrangedGrouping; readonly order: readonly string[] },
): GroupsDocument {
  if (!canMoveGroup(doc, id, parentId)) return doc;
  const moved = doc.groups.find((entry) => entry.id === id) as Group;
  const from = parentOf(doc, moved)?.id ?? null;
  const token = groupToken(id);
  const arrangement = { ...doc.arrangement };
  let groups = doc.groups;
  if (from === parentId && !placement) return doc;
  if (from !== parentId) {
    for (const grouping of ["project", "projectName"] as const) {
      const key = arrangementKey(grouping, from);
      const list = arrangement[key];
      if (list?.includes(token)) arrangement[key] = list.filter((entry) => entry !== token);
    }
    groups = [...doc.groups.filter((entry) => entry.id !== id), { ...moved, parentId }];
  }
  if (placement) {
    groups = withGroupOrder(groups, placement.order);
    arrangement[arrangementKey(placement.grouping, parentId)] = [...placement.order];
  }
  return { ...doc, groups, arrangement };
}

/** The top-level group a project shows under (its group, or that group's parent), or null when ungrouped. */
export function topGroupOfProject(doc: GroupsDocument, projectKey: string): Group | null {
  const group = groupOfProject(doc, projectKey);
  return group ? (parentOf(doc, group) ?? group) : null;
}

/** `items` in the stored project order; unlisted projects go last, keeping their order (stable). */
export function sortByProjectOrder<T>(items: readonly T[], order: readonly string[], keyOf: (item: T) => string): T[] {
  if (order.length === 0) return [...items];
  const rank = new Map(order.map((key, index) => [key, index]));
  const at = (item: T) => rank.get(keyOf(item)) ?? Number.MAX_SAFE_INTEGER;
  return [...items].sort((a, b) => at(a) - at(b));
}
