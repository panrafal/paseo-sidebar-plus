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
 * or unhides one workspace. The change shows at once (`useOptimisticSettings`). Each write drops the entries that no
 * longer hide anything: archived workspaces (`isGone`), and workspaces with activity since they were hidden
 * (`activityOf`; a workspace it does not know, on a host that is away, keeps its entry).
 */
export function useHiddenWorkspaces(activityOf: (workspaceKey: string) => ActivityStamps | null) {
  const { values, save } = useOptimisticSettings(hiddenWorkspacesSettings);
  const hidden = values?.hidden ?? EMPTY_HIDDEN_WORKSPACES.hidden;
  const setHidden = useCallback(
    (workspaceKey: string, hide: boolean, isGone: (workspaceKey: string) => boolean): Promise<boolean> => {
      if (values === null) return Promise.resolve(false);
      const isStale = (key: string, hiddenAt: string) => {
        const stamps = activityOf(key);
        return stamps !== null && !stillHides(hiddenAt, lastActivityOf(stamps));
      };
      const stamp = hide ? hideStampOf(activityOf(workspaceKey), Date.now()) : null;
      return save({ ...values, hidden: withHidden(values.hidden, workspaceKey, stamp, isGone, isStale) });
    },
    [values, save, activityOf],
  );
  return { hidden, setHidden };
}
