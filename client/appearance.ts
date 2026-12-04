import { useSettings } from "@getpaseo/plugin/client";
import { useCallback } from "react";
import {
  type Appearance,
  EMPTY_APPEARANCE,
  NO_APPEARANCE,
  appearanceSettings,
  isEmptyAppearance,
} from "../shared/appearance";
import { resolveEntry } from "../shared/project-identity";

/** Host-scoped project and Pinned heading appearance (shared across devices), with lookups and setters. */
export function useAppearance() {
  const state = useSettings(appearanceSettings);
  const doc = state.status === "ready" ? state.values : EMPTY_APPEARANCE;
  /** A project's appearance (a project node key): its own entry, else its fallbacks' (see `shared/project-identity.ts`). */
  const projectAppearance = useCallback(
    (projectKey: string, fallbackKeys: readonly string[] = []): Appearance =>
      resolveEntry(projectKey, fallbackKeys, (key) => doc.projects[key]) ?? NO_APPEARANCE,
    [doc],
  );
  /**
   * Saves a project's appearance under its own key. None removes the entry, unless a fallback would show
   * one again: then an explicit empty entry is kept.
   */
  const setProjectAppearance = useCallback(
    (projectKey: string, value: Appearance, fallbackKeys: readonly string[] = []): Promise<boolean> => {
      if (state.status !== "ready") return Promise.resolve(false);
      const { [projectKey]: _previous, ...rest } = state.values.projects;
      const inherited = fallbackKeys.map((key) => rest[key]).find((entry) => entry !== undefined);
      const keep = !isEmptyAppearance(value) || (inherited !== undefined && !isEmptyAppearance(inherited));
      const projects = keep ? { ...rest, [projectKey]: value } : rest;
      return state.save({ ...state.values, projects }, state.revision);
    },
    [state],
  );
  const setPinnedAppearance = useCallback(
    (value: Appearance): Promise<boolean> => {
      if (state.status !== "ready") return Promise.resolve(false);
      return state.save({ ...state.values, pinned: value }, state.revision);
    },
    [state],
  );
  return { state, projectAppearance, pinnedAppearance: doc.pinned, setProjectAppearance, setPinnedAppearance };
}
