import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

/**
 * Workspaces hidden from the ⋮ menu ("Hide"), host-scoped (shared across devices): when each was hidden, as an ISO
 * time per workspace ref key. A hidden workspace is treated as a row past the age limit: it goes behind its
 * container's "Show more" and does not count toward the row limit (see `capSectionItems`). It stays hidden only
 * while nothing happened on it since: as soon as its last activity (`lastActivityOf`) is newer than the stamp it
 * shows again, with no write; its stale entry goes on the next write (`withHidden`).
 */
const hiddenWorkspacesSchema = z.object({
  hidden: z.record(z.string(), z.string()).default({}),
});

export const hiddenWorkspacesSettings = defineSettings({
  id: "hidden-workspaces",
  scope: "host",
  version: 1,
  schema: hiddenWorkspacesSchema,
});

export type HiddenWorkspacesDocument = z.output<typeof hiddenWorkspacesSchema>;
export type HiddenStamps = Readonly<Record<string, string>>;

export const EMPTY_HIDDEN_WORKSPACES: HiddenWorkspacesDocument = hiddenWorkspacesSettings.schema.parse({});

/** The stamps a workspace's activity is read from: prompted, status entered (finished, needs input, failed), created. */
export interface ActivityStamps {
  readonly lastPromptAt: string | null;
  readonly statusEnteredAt: string | null;
  readonly createdAt: string | null;
}

const timeOf = (value: string | null | undefined): number => {
  const time = value ? Date.parse(value) : Number.NaN;
  return Number.isNaN(time) ? Number.NEGATIVE_INFINITY : time;
};

/**
 * A workspace's last activity in epoch ms: the newest of its last prompt, its last status change (new unread work
 * resurfaces it) and its creation; -Infinity when none is stored.
 */
export function lastActivityOf(stamps: ActivityStamps): number {
  return Math.max(timeOf(stamps.lastPromptAt), timeOf(stamps.statusEnteredAt), timeOf(stamps.createdAt));
}

/** A hide stamp still hides a workspace whose last activity is `activity`: nothing happened after it was hidden. */
export function stillHides(hiddenAt: string | undefined, activity: number): boolean {
  if (hiddenAt === undefined) return false;
  const time = Date.parse(hiddenAt);
  return !Number.isNaN(time) && time >= activity;
}

/**
 * The stamp for hiding a workspace now: the later of now and its last activity, so a device clock running behind
 * the host's does not leave the workspace showing at once.
 */
export function hideStampOf(stamps: ActivityStamps | null, now: number): string {
  const activity = stamps ? lastActivityOf(stamps) : Number.NEGATIVE_INFINITY;
  return new Date(Math.max(now, activity)).toISOString();
}

/**
 * The stamps after hiding (a stamp) or unhiding (null) `workspaceKey`. Every other entry is dropped when it no longer
 * hides anything: its workspace is archived (`isGone`), or it had activity since (`isStale`; workspaces of hosts
 * that are away keep their entries).
 */
export function withHidden(
  hidden: HiddenStamps,
  workspaceKey: string,
  stamp: string | null,
  isGone: (workspaceKey: string) => boolean,
  isStale: (workspaceKey: string, hiddenAt: string) => boolean,
): Record<string, string> {
  const next: Record<string, string> = {};
  for (const [key, hiddenAt] of Object.entries(hidden))
    if (key !== workspaceKey && !isGone(key) && !isStale(key, hiddenAt)) next[key] = hiddenAt;
  if (stamp !== null) next[workspaceKey] = stamp;
  return next;
}
