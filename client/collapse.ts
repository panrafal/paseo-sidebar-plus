import { useSettings } from "@getpaseo/plugin/client";
import { useCallback, useMemo, useState } from "react";
import { type CollapseKind, type CollapseTargets, EMPTY_COLLAPSE, collapseSettings } from "../shared/collapse";

export type { CollapseTargets };

/** Collapse lookups and toggles; the view and the group menu need nothing else. */
export interface CollapseControls {
  isCollapsed(kind: CollapseKind, id: string): boolean;
  toggle(kind: CollapseKind, id: string): Promise<boolean>;
  /** Collapses or expands every id in `ids` in one save. */
  setCollapsed(kind: CollapseKind, ids: readonly string[], value: boolean): Promise<boolean>;
  /** Collapses or expands the given targets (see `CollapseTargets`) in one save. */
  setAllCollapsed(targets: CollapseTargets, value: boolean): Promise<boolean>;
  /** Expands the given targets in one save. */
  expand(targets: CollapseTargets): Promise<boolean>;
  readonly pinnedCollapsed: boolean;
  togglePinned(): Promise<boolean>;
  /**
   * While narrowed (`useViewCollapse`): the fold set by hand since the search or filters last changed; undefined
   * when untouched, so the list may pick a default of its own (search results fold parents by the query).
   */
  foldOverride?(kind: CollapseKind, id: string): boolean | undefined;
}

const KINDS: readonly CollapseKind[] = ["groups", "projects", "sections", "workspaces"];

/**
 * Device-scoped collapsed groups, projects, status and label sections, parent workspaces, and Pinned section,
 * with lookups and toggles. The stored lists always hold the ids whose state differs from the default
 * (`collapsedByDefault`, parent workspaces included), so the default can flip without
 * rewriting them: an id in the list is collapsed when sections start expanded, and expanded when they start
 * collapsed.
 */
export function useCollapse() {
  const state = useSettings(collapseSettings);
  const values = state.status === "ready" ? state.values : EMPTY_COLLAPSE;
  const collapsedByDefault = values.collapsedByDefault;
  /** The default state of a kind: every kind follows `collapsedByDefault`. */
  const defaultOf = useCallback((_kind: CollapseKind) => collapsedByDefault, [collapsedByDefault]);
  const flags = useMemo(
    () => ({
      groups: new Set(values.groups),
      projects: new Set(values.projects),
      sections: new Set(values.sections),
      workspaces: new Set(values.workspaces),
    }),
    [values],
  );
  const isCollapsed = useCallback(
    (kind: CollapseKind, id: string) => defaultOf(kind) !== flags[kind].has(id),
    [flags, defaultOf],
  );
  const toggle = useCallback(
    (kind: CollapseKind, id: string): Promise<boolean> => {
      if (state.status !== "ready") return Promise.resolve(false);
      const current = state.values[kind];
      const next = current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id];
      return state.save({ ...state.values, [kind]: next }, state.revision);
    },
    [state],
  );
  /** Collapses or expands every id in `ids` in one save. */
  const setCollapsed = useCallback(
    (kind: CollapseKind, ids: readonly string[], value: boolean): Promise<boolean> => {
      if (state.status !== "ready") return Promise.resolve(false);
      const targets = new Set(ids);
      const rest = state.values[kind].filter((entry) => !targets.has(entry));
      // The list holds ids that differ from the default, so a state equal to the default removes them.
      const next = value !== defaultOf(kind) ? [...rest, ...targets] : rest;
      return state.save({ ...state.values, [kind]: next }, state.revision);
    },
    [state, defaultOf],
  );
  const togglePinned = useCallback((): Promise<boolean> => {
    if (state.status !== "ready") return Promise.resolve(false);
    return state.save({ ...state.values, pinned: !state.values.pinned }, state.revision);
  }, [state]);
  /**
   * Collapses or expands every given id in one save. The list holds ids that differ from the default,
   * so a state equal to the default removes them.
   */
  const setAllCollapsed = useCallback(
    (targets: CollapseTargets, value: boolean): Promise<boolean> => {
      if (state.status !== "ready") return Promise.resolve(false);
      const merged = (kind: CollapseKind) => {
        const ids = new Set(targets[kind] ?? []);
        const rest = state.values[kind].filter((entry) => !ids.has(entry));
        return value !== defaultOf(kind) ? [...rest, ...ids] : rest;
      };
      const next = { ...state.values, pinned: targets.pinned ? value !== collapsedByDefault : state.values.pinned };
      for (const kind of KINDS) next[kind] = merged(kind);
      return state.save(next, state.revision);
    },
    [state, collapsedByDefault, defaultOf],
  );
  /** Expands the given groups, projects, sections, and (when `pinned`) the Pinned section in one save. */
  const expand = useCallback(
    (targets: CollapseTargets): Promise<boolean> => {
      if (state.status !== "ready") return Promise.resolve(false);
      const keep = (kind: CollapseKind) => {
        const ids = new Set(targets[kind] ?? []);
        const rest = state.values[kind].filter((entry) => !ids.has(entry));
        // Expanded differs from the default when the kind starts collapsed.
        return defaultOf(kind) ? [...rest, ...ids] : rest;
      };
      const next = { ...state.values, pinned: targets.pinned ? collapsedByDefault : state.values.pinned };
      for (const kind of KINDS) next[kind] = keep(kind);
      return state.save(next, state.revision);
    },
    [state, collapsedByDefault, defaultOf],
  );
  /** Flips every section to the new default; the stored exceptions are cleared, since keeping them would invert them. */
  const setDefaultCollapsed = useCallback(
    (value: boolean): Promise<boolean> => {
      if (state.status !== "ready") return Promise.resolve(false);
      return state.save(
        { ...state.values, groups: [], projects: [], sections: [], workspaces: [], pinned: false, collapsedByDefault: value },
        state.revision,
      );
    },
    [state],
  );
  const pinnedCollapsed = collapsedByDefault !== values.pinned;
  return {
    isCollapsed,
    toggle,
    setCollapsed,
    setAllCollapsed,
    expand,
    pinnedCollapsed,
    togglePinned,
    collapsedByDefault,
    setDefaultCollapsed,
  };
}

interface TemporaryCollapse {
  narrowed: boolean;
  /** The search query the layer was made for: a new query resets it. */
  scope: string;
  /** Folds set by hand, by kind: true collapsed, false expanded; absent ones follow the list's default. */
  groups: ReadonlyMap<string, boolean>;
  projects: ReadonlyMap<string, boolean>;
  sections: ReadonlyMap<string, boolean>;
  workspaces: ReadonlyMap<string, boolean>;
  pinned: boolean;
}
const freshTemporary = (narrowed: boolean, scope: string): TemporaryCollapse => ({
  narrowed,
  scope,
  groups: new Map(),
  projects: new Map(),
  sections: new Map(),
  workspaces: new Map(),
  pinned: false,
});

/**
 * Collapse state as the view uses it. While `narrowed` (a search or filter is active), everything starts
 * expanded (unless the list picks another default through `foldOverride`) and collapse changes are kept in
 * memory only; when narrowing ends or `scope` (the search query) changes, that layer is dropped and, once not
 * narrowed, the stored state applies again, untouched. Same shape as `useCollapse`.
 */
export function useViewCollapse(collapse: CollapseControls, narrowed: boolean, scope: string): CollapseControls {
  const [temporary, setTemporary] = useState<TemporaryCollapse>(() => freshTemporary(narrowed, scope));
  // Starting or ending narrowing, or a new query, resets the in-memory layer (derived state, set during render).
  const current =
    temporary.narrowed === narrowed && temporary.scope === scope ? temporary : freshTemporary(narrowed, scope);
  if (current !== temporary) setTemporary(current);
  return useMemo((): CollapseControls => {
    if (!narrowed) return collapse;
    const apply = (next: (state: TemporaryCollapse) => TemporaryCollapse) => {
      setTemporary((state) => (state.narrowed === current.narrowed && state.scope === current.scope ? next(state) : state));
      return Promise.resolve(true);
    };
    const withIds = (ids: ReadonlyMap<string, boolean>, targets: readonly string[], value: boolean) => {
      const next = new Map(ids);
      for (const id of targets) next.set(id, value);
      return next;
    };
    return {
      isCollapsed: (kind, id) => current[kind].get(id) ?? false,
      foldOverride: (kind, id) => current[kind].get(id),
      toggle: (kind, id) =>
        apply((state) => ({ ...state, [kind]: withIds(state[kind], [id], !(state[kind].get(id) ?? false)) })),
      setCollapsed: (kind, ids, value) => apply((state) => ({ ...state, [kind]: withIds(state[kind], ids, value) })),
      setAllCollapsed: (targets, value) =>
        apply((state) => ({
          ...state,
          groups: withIds(state.groups, targets.groups ?? [], value),
          projects: withIds(state.projects, targets.projects ?? [], value),
          sections: withIds(state.sections, targets.sections ?? [], value),
          workspaces: withIds(state.workspaces, targets.workspaces ?? [], value),
          pinned: targets.pinned ? value : state.pinned,
        })),
      expand: (targets) =>
        apply((state) => ({
          ...state,
          groups: withIds(state.groups, targets.groups ?? [], false),
          projects: withIds(state.projects, targets.projects ?? [], false),
          sections: withIds(state.sections, targets.sections ?? [], false),
          workspaces: withIds(state.workspaces, targets.workspaces ?? [], false),
          pinned: targets.pinned ? false : state.pinned,
        })),
      pinnedCollapsed: current.pinned,
      togglePinned: () => apply((state) => ({ ...state, pinned: !state.pinned })),
    };
  }, [collapse, narrowed, current]);
}
