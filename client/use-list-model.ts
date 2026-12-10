import type { PluginWorkspaceSnapshot } from "@getpaseo/plugin";
import { type WorkspaceRef, useHosts, useWorkspaces } from "@getpaseo/plugin/client";
import { useMemo } from "react";
import type { PullRequestIdentity } from "../shared/auto-include";
import type { CollapseKind } from "../shared/collapse";
import type { DisplaySettings } from "../shared/display-settings";
import { type Filters, hasActiveFilters, resolveFilters } from "../shared/filters";
import type { GroupsDocument } from "../shared/groups";
import type { HiddenStamps } from "../shared/hidden-workspaces";
import {
  type ContainerId,
  type FilterOptions,
  type ListModel,
  type WorkspaceRecord,
  buildListModel,
  filterOptionsOf,
} from "../shared/list-model";
import { normalizeIndicator } from "../shared/indicator";
import { useFirstAgentTitles } from "./agent-titles";

type Snapshot = PluginWorkspaceSnapshot;

/** The record fields of a snapshot, in a fixed order; JSON-encoded as the workspace's group key. */
function recordFields(workspace: Snapshot) {
  return [
    workspace.ref.key,
    workspace.id,
    workspace.hostId,
    workspace.project.key,
    workspace.projectDisplayName,
    workspace.labels,
    workspace.title,
    workspace.name,
    workspace.branch,
    workspace.parentWorkspace?.key ?? null,
    workspace.pinnedAt,
    workspace.createdAt,
    workspace.lastPromptAt,
    workspace.statusEnteredAt,
    normalizeIndicator(workspace.indicator),
    workspace.background,
  ] as const;
}
type RecordFields = ReturnType<typeof recordFields>;

/**
 * One group per workspace, keyed by the JSON of the fields the list is derived from. The SDK keeps a group's
 * identity while its key and items stay the same, and the array's while every group does, so the list
 * re-derives only when a structure-relevant field changes (not on diff stats, PR data, or agents).
 */
const byRecord = (workspace: Snapshot) => JSON.stringify(recordFields(workspace));

const parsed = new WeakMap<object, WorkspaceRecord>();

function parseRecord(key: string): WorkspaceRecord {
  const [
    workspaceKey,
    id,
    hostId,
    projectKey,
    projectName,
    labels,
    title,
    name,
    branch,
    parentKey,
    pinnedAt,
    createdAt,
    lastPromptAt,
    statusEnteredAt,
    indicator,
    background,
  ] = JSON.parse(key) as RecordFields;
  return {
    key: workspaceKey,
    id,
    hostId,
    projectKey,
    projectName,
    labels,
    title,
    name,
    branch,
    parentKey,
    pinnedAt,
    createdAt,
    lastPromptAt,
    statusEnteredAt,
    indicator,
    background,
  };
}

/** Every workspace as a plain record (snapshot order) and its ref by key. */
export function useWorkspaceRecords(): { records: readonly WorkspaceRecord[]; refs: ReadonlyMap<string, WorkspaceRef> } {
  const groups = useWorkspaces({ groupBy: byRecord });
  return useMemo(() => {
    const records: WorkspaceRecord[] = [];
    const refs = new Map<string, WorkspaceRef>();
    for (const group of groups) {
      const reference = group.items[0];
      if (!reference) continue;
      let record = parsed.get(group);
      if (!record) {
        record = parseRecord(group.key);
        parsed.set(group, record);
      }
      records.push(record);
      refs.set(record.key, reference);
    }
    return { records, refs };
  }, [groups]);
}

/** Records, refs, the filters as applied, and their choices: what the list model and the header need. */
export interface ListSource {
  /** Every workspace the list shows, those waiting out an undo bar left out (`pendingArchive`). */
  readonly records: readonly WorkspaceRecord[];
  /** Every workspace's ref, those waiting out an undo bar included (they are not archived yet). */
  readonly refs: ReadonlyMap<string, WorkspaceRef>;
  /** Workspaces hidden while their archive waits out its undo bar, or is on its way to the host. */
  readonly pendingArchive: ReadonlySet<string>;
  readonly filters: Filters;
  readonly filterOptions: FilterOptions;
  readonly hostLabels: ReadonlyMap<string, string>;
  readonly hostOrder: readonly string[];
  /** Filters narrow the list. */
  readonly filtersActive: boolean;
  /** Per workspace key, its first agent's title (see `useFirstAgentTitles`), for rows without a title. */
  readonly agentTitles: ReadonlyMap<string, string>;
}

/**
 * Every workspace as a record, and the stored filters resolved against what is available. Workspaces in
 * `pendingArchive` are left out of the records, so no row, count, cap or status roll-up includes them.
 */
export function useListSource(settings: DisplaySettings, storedFilters: Filters, pendingArchive: ReadonlySet<string>): ListSource {
  const hosts = useHosts();
  const { records: listedRecords, refs } = useWorkspaceRecords();
  const agentTitles = useFirstAgentTitles();
  // A workspace without a title of its own goes by its first agent's title (search, sorting, rules and rows alike).
  const allRecords = useMemo(
    () =>
      agentTitles.size === 0
        ? listedRecords
        : listedRecords.map((record) => {
            const agentTitle = record.title ? undefined : agentTitles.get(record.key);
            return agentTitle ? { ...record, title: agentTitle } : record;
          }),
    [listedRecords, agentTitles],
  );
  const records = useMemo(
    () => (pendingArchive.size === 0 ? allRecords : allRecords.filter((record) => !pendingArchive.has(record.key))),
    [allRecords, pendingArchive],
  );
  const hostLabels = useMemo(() => new Map(hosts.map((host) => [host.serverId, host.label])), [hosts]);
  const hostOrder = useMemo(() => hosts.map((host) => host.serverId), [hosts]);
  return useMemo(() => {
    const hostIds = new Set(hostOrder);
    const activeHosts = storedFilters.hosts.filter((id) => hostIds.has(id));
    const filterOptions = filterOptionsOf(records, settings.showBackground, activeHosts);
    const filters = resolveFilters(storedFilters, {
      hosts: hostIds,
      projects: new Set(filterOptions.projects.map((project) => project.key)),
      labels: new Set(filterOptions.labels.map((label) => label.key)),
    });
    const filtersActive = hasActiveFilters(filters);
    return { records, refs, pendingArchive, filters, filterOptions, hostLabels, hostOrder, filtersActive, agentTitles };
  }, [hostOrder, hostLabels, storedFilters, records, refs, pendingArchive, settings.showBackground, agentTitles]);
}

export interface ListModelOptions {
  settings: DisplaySettings;
  /** Search query, trimmed (see `normalizeQuery`). */
  search: string;
  groups: GroupsDocument;
  workspaceOrders: Readonly<Record<string, readonly string[]>>;
  pinnedOrder: readonly string[];
  isCollapsed(kind: CollapseKind, id: string): boolean;
  /** See `CollapseControls.foldOverride`. */
  foldOverride?: (kind: CollapseKind, id: string) => boolean | undefined;
  pinnedCollapsed: boolean;
  isRevealed(containerId: ContainerId): boolean;
  activeKey: string | null;
  /** Section age cutoff in epoch ms, or null when off. */
  cutoff: number | null;
  /** When each hidden workspace was hidden (`useHiddenWorkspaces`). */
  hidden: HiddenStamps;
  /** PR identities (`usePullRequestIdentities`), for groups sub-grouping by pull request or stack. */
  pullRequests: ReadonlyMap<string, PullRequestIdentity>;
}

/** Feeds the pure list model from the list source and the view's state. */
export function useListModel(source: ListSource, options: ListModelOptions): ListModel {
  const { settings, search } = options;
  const filtered = search !== "" || source.filtersActive;
  /**
   * Section caps are off while searching or filtering, and never apply to status sections; hidden workspaces then
   * show too.
   */
  const capOff = filtered || settings.grouping === "status";
  const capCount = capOff ? 0 : settings.sectionRowLimit;
  const capCutoff = capOff ? null : options.cutoff;
  return useMemo(
    () =>
      buildListModel({
        records: source.records,
        grouping: settings.grouping,
        sort: settings.sort,
        manualOrder: settings.manualOrder,
        showBackground: settings.showBackground,
        showHosts: settings.showHosts,
        hostOrder: source.hostOrder,
        hostLabels: source.hostLabels,
        filters: source.filters,
        search,
        groups: options.groups,
        workspaceOrders: options.workspaceOrders,
        pinnedOrder: options.pinnedOrder,
        isCollapsed: options.isCollapsed,
        foldOverride: options.foldOverride,
        pinnedCollapsed: options.pinnedCollapsed,
        cap: { count: capCount, cutoff: capCutoff, hiding: !capOff },
        hidden: options.hidden,
        isRevealed: options.isRevealed,
        activeKey: options.activeKey,
        showChildren: settings.showChildWorkspaces,
        pullRequests: options.pullRequests,
        pendingArchive: source.pendingArchive,
      }),
    [
      source,
      settings.grouping,
      settings.sort,
      settings.manualOrder,
      settings.showBackground,
      settings.showHosts,
      settings.showChildWorkspaces,
      search,
      options.groups,
      options.workspaceOrders,
      options.pinnedOrder,
      options.isCollapsed,
      options.foldOverride,
      options.pinnedCollapsed,
      capCount,
      capCutoff,
      capOff,
      options.hidden,
      options.isRevealed,
      options.activeKey,
      options.pullRequests,
    ],
  );
}
