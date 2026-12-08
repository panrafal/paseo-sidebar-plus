import { useCallback } from "react";
import { useOptimisticSettings } from "./optimistic-settings";
import {
  type ActivityStamps,
  EMPTY_HIDDEN_WORKSPACES,
  hiddenWorkspacesSettings,
  hideStampOf,
  lastActivityOf,
  stillHides,
  withHidden,
} from "../shared/hidden-workspaces";

/**
 * Host-scoped hidden workspaces (shared across devices, see `shared/hidden-workspaces.ts`), with a setter that hides
 * or unhides workspaces. The change shows at once (`useOptimisticSettings`). Each write drops the entries that no
 * longer hide anything: archived workspaces (`isGone`), and workspaces with activity since they were hidden
 * (`activityOf`; a workspace it does not know, on a host that is away, keeps its entry).
 */
export function useHiddenWorkspaces(activityOf: (workspaceKey: string) => ActivityStamps | null) {
  const { values, save } = useOptimisticSettings(hiddenWorkspacesSettings);
  const hidden = values?.hidden ?? EMPTY_HIDDEN_WORKSPACES.hidden;
  /** Hides (true) or unhides one workspace, or several in one save (selection mode's Hide). */
  const setHidden = useCallback(
    (workspaceKeys: string | readonly string[], hide: boolean, isGone: (workspaceKey: string) => boolean): Promise<boolean> => {
      if (values === null) return Promise.resolve(false);
      const isStale = (key: string, hiddenAt: string) => {
        const stamps = activityOf(key);
        return stamps !== null && !stillHides(hiddenAt, lastActivityOf(stamps));
      };
      const now = Date.now();
      const keys = typeof workspaceKeys === "string" ? [workspaceKeys] : workspaceKeys;
      const hidden = keys.reduce<Record<string, string>>(
        (next, key) => withHidden(next, key, hide ? hideStampOf(activityOf(key), now) : null, isGone, isStale),
        { ...values.hidden },
      );
      return save({ ...values, hidden });
    },
    [values, save, activityOf],
  );
  return { hidden, setHidden };
}
