import type { WorkspaceIndicator } from "@getpaseo/plugin";

const KNOWN: ReadonlySet<string> = new Set<WorkspaceIndicator>(["needs_input", "failed", "running", "attention", "done"]);

/**
 * A workspace indicator as the plugin draws it. Newer Paseo reports `waiting` (no turn runs; an agent waits on
 * background work or on other agents), which older hosts report as `running`: it reads as in progress here too.
 * Any other value a later Paseo adds reads as done, rather than breaking the list.
 */
export function normalizeIndicator(value: string | null | undefined): WorkspaceIndicator {
  if (value === "waiting") return "running";
  return value && KNOWN.has(value) ? (value as WorkspaceIndicator) : "done";
}
