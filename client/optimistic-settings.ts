import type { SettingsDefinition } from "@getpaseo/plugin";
import { type SettingsState, useSettings } from "@getpaseo/plugin/client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ZodType, z } from "zod";

/** How long a saved document may take to come back through the settings feed before the local copy is dropped. */
const SETTLE_TIMEOUT_MS = 3000;

/**
 * `useSettings` that shows a saved document at once. A save first becomes the hook's `values` (so the render
 * that follows a drop already shows the new arrangement), then goes to the host; the local copy is dropped once
 * the saved revision comes back, or at once when the save fails (the stored document shows again; the caller
 * reports the failure from the returned `false`).
 *
 * Saves run one after another, each against the latest revision seen, so a second change made before the first
 * one is back does not fail with a conflict. The `revision` argument of `save` is ignored for that reason.
 */
export function useOptimisticSettings<Schema extends ZodType>(definition: SettingsDefinition<Schema>): {
  /** The underlying settings state (stored values, revision, save error). */
  readonly stored: SettingsState<Schema>;
  /** The document to show: the latest local save while one is pending, else the stored one; null until ready. */
  readonly values: z.output<Schema> | null;
  save(values: z.output<Schema>): Promise<boolean>;
} {
  const state = useSettings(definition);
  const [pending, setPending] = useState<{ readonly id: number; readonly values: z.output<Schema> } | null>(null);
  const revision = state.status === "ready" ? state.revision : null;
  const live = useRef({ state, revision });
  live.current = { state, revision };
  /** Resolved when a render delivers a revision other than the one they wait past. */
  const waiters = useRef(new Set<{ past: string | null; resolve(): void }>());
  useEffect(() => {
    for (const waiter of waiters.current)
      if (waiter.past !== revision) {
        waiters.current.delete(waiter);
        waiter.resolve();
      }
  }, [revision]);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const counter = useRef(0);

  const save = useCallback((values: z.output<Schema>): Promise<boolean> => {
    counter.current += 1;
    const id = counter.current;
    setPending({ id, values });
    const run = async (): Promise<boolean> => {
      const { state: current, revision: base } = live.current;
      const ok = base !== null && (await current.save(values, base));
      if (ok && live.current.revision === base) {
        // Wait for the saved revision to reach a render, so the stored document never shows the old order.
        await new Promise<void>((resolve) => {
          const waiter = { past: base, resolve };
          waiters.current.add(waiter);
          setTimeout(() => {
            waiters.current.delete(waiter);
            resolve();
          }, SETTLE_TIMEOUT_MS);
        });
      }
      // A failed save drops every local change (later queued ones were made on top of it); a successful one
      // only its own copy, so a newer pending save keeps showing.
      setPending((entry) => (!ok || entry?.id === id ? null : entry));
      return ok;
    };
    const result = queue.current.then(run, run);
    queue.current = result.catch(() => false);
    return result;
  }, []);

  const values = pending ? pending.values : state.status === "ready" ? state.values : null;
  return useMemo(() => ({ stored: state, values, save }), [state, values, save]);
}
