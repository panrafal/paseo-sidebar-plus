import { UNLABELLED_KEY, labelKey } from "./filters";
import type { GroupInclude } from "./groups";
import { projectNameKey } from "./project-identity";

/**
 * Groups that include workspaces automatically: which workspaces match a group's `include` rule. Pure; the
 * list model compiles each enabled rule once per build (`compileInclude`) and tests every workspace with
 * `matchesInclude`.
 */

/** What a rule reads from a workspace. */
export interface IncludeSubject {
  readonly hostId: string;
  readonly projectName: string;
  readonly labels: readonly string[];
  readonly title: string | null;
  readonly name: string;
  readonly branch: string | null;
  /** The workspace's status indicator. */
  readonly indicator: string;
}

/** A rule ready to test: each null field is no constraint. */
export interface CompiledInclude {
  readonly hosts: ReadonlySet<string> | null;
  /** Project-name keys. */
  readonly projects: ReadonlySet<string> | null;
  /** Label keys; `UNLABELLED_KEY` matches workspaces without labels. */
  readonly labels: readonly string[] | null;
  /** Workspace indicators. */
  readonly statuses: ReadonlySet<string> | null;
  readonly title: RegExp | null;
  readonly branch: RegExp | null;
  /** A stored pattern does not compile: the rule matches nothing rather than everything. */
  readonly invalid: boolean;
}

/** A pattern as matched: case-insensitive and unanchored. Null for an empty source; throws when invalid. */
function compilePattern(source: string): RegExp | null {
  return source.trim() === "" ? null : new RegExp(source, "i");
}

/** The error message of an invalid pattern, or null when it compiles (or is empty). */
export function patternError(source: string): string | null {
  try {
    compilePattern(source);
    return null;
  } catch (error) {
    // Engines lead with their own "Invalid regular expression:"; the view says that already.
    return (error instanceof Error ? error.message : String(error)).replace(/^Invalid regular expression:\s*/i, "");
  }
}

/** The rule has no constraint at all: with `enabled` it includes every workspace. */
export function isUnconstrained(include: GroupInclude): boolean {
  return (
    include.hosts.length === 0 &&
    include.projects.length === 0 &&
    include.labels.length === 0 &&
    include.statuses.length === 0 &&
    include.title.trim() === "" &&
    include.branch.trim() === ""
  );
}

/** The rule compiled; null when inclusion is off. */
export function compileInclude(include: GroupInclude): CompiledInclude | null {
  if (!include.enabled) return null;
  let title: RegExp | null = null;
  let branch: RegExp | null = null;
  let invalid = false;
  try {
    title = compilePattern(include.title);
    branch = compilePattern(include.branch);
  } catch {
    invalid = true;
  }
  return {
    hosts: include.hosts.length > 0 ? new Set(include.hosts) : null,
    projects: include.projects.length > 0 ? new Set(include.projects) : null,
    labels: include.labels.length > 0 ? include.labels : null,
    statuses: include.statuses.length > 0 ? new Set(include.statuses) : null,
    title,
    branch,
    invalid,
  };
}

/** The title a rule matches: the workspace title, else its name (as the row shows it by default). */
export const displayTitleOf = (subject: IncludeSubject): string => subject.title ?? subject.name;

/**
 * Every set constraint holds: host, project (by name, on any host), any selected label (or no labels for
 * Unlabelled), any selected status (the workspace's indicator), title pattern on the display title, branch pattern on the branch (no branch never matches a
 * branch pattern).
 */
export function matchesInclude(subject: IncludeSubject, rule: CompiledInclude): boolean {
  if (rule.invalid) return false;
  if (rule.hosts && !rule.hosts.has(subject.hostId)) return false;
  if (rule.projects && !rule.projects.has(projectNameKey(subject.projectName))) return false;
  if (rule.labels) {
    const keys = new Set(subject.labels.map(labelKey).filter(Boolean));
    if (!rule.labels.some((key) => (key === UNLABELLED_KEY ? keys.size === 0 : keys.has(key)))) return false;
  }
  if (rule.statuses && !rule.statuses.has(subject.indicator)) return false;
  if (rule.title && !rule.title.test(displayTitleOf(subject))) return false;
  if (rule.branch && (subject.branch === null || !rule.branch.test(subject.branch))) return false;
  return true;
}

/**
 * A workspace's pull request as bucketing reads it, from the descriptor feed (not the structural records, so
 * the list re-derives only when these change).
 */
export interface PullRequestIdentity {
  /** The PR's repository-qualified identity (`<repo>#<number>`); null without a numbered PR. */
  readonly pullRequest: string | null;
  readonly number: number | null;
  /** The PR's title, trimmed; null when the descriptor has none (or an empty one). */
  readonly title: string | null;
  /** The PR's stack: stable id and PR numbers base first; null when it is not in a stack. */
  readonly stack: { readonly id: string; readonly members: readonly number[] } | null;
}

/** One sub-group of a group's included workspaces: a stable key and the name it shows. */
export interface Bucket {
  /** Case-insensitive identity, namespaced by mode (`pr:`, `stack:`, `name:`). */
  readonly key: string;
  readonly name: string;
}

/** Separator between a single workspace's bucket name and its title (`#1961 · Title`). */
export const BUCKET_PREFIX_SEPARATOR = " · ";

/** Stacks longer than this show their first two PRs, an ellipsis, and the last. */
const STACK_NAME_LIMIT = 4;

/** A stack's name: its PR numbers base first, `#1 → #2 → … → #9` when long. */
export function stackBucketName(members: readonly number[]): string {
  const labels = members.map((number) => `#${number}`);
  const shown = labels.length > STACK_NAME_LIMIT ? [...labels.slice(0, 2), "…", labels[labels.length - 1]] : labels;
  return shown.join(" → ");
}

/** A stack member as the list knows it: its PR's title and the display title of its workspace. */
export interface StackMemberTitles {
  readonly pullRequestTitle: string | null;
  readonly workspaceTitle: string;
}

/**
 * A PR stack's heading: `#<number> <title>` of its base PR (the member closest to the base branch), the title
 * being the PR's own, else its workspace's display title. When the base PR has no workspace in the list, the
 * lowest member that has one names it (its number and title, so the two always belong together). Null when no
 * member has a workspace (the caller keeps `stackBucketName`).
 */
export function stackBucketTitle(
  members: readonly number[],
  memberOf: (number: number) => StackMemberTitles | null,
): string | null {
  for (const number of members) {
    const member = memberOf(number);
    if (!member) continue;
    const title = member.pullRequestTitle?.trim() || member.workspaceTitle.trim();
    return title ? `#${number} ${title}` : `#${number}`;
  }
  return null;
}

/** The pattern has at least one capture group (an empty-string alternative always matches, with every group unset). */
function hasCaptureGroup(pattern: RegExp | null): boolean {
  if (!pattern) return false;
  return (new RegExp(`${pattern.source}|`).exec("")?.length ?? 1) > 1;
}

/** Capture group 1 of a pattern on a text, when the pattern has one and it took part in the match. */
function firstCapture(pattern: RegExp | null, text: string | null): string | null {
  if (!pattern || text === null) return null;
  const captured = pattern.exec(text)?.[1];
  return captured !== undefined && captured.trim() !== "" ? captured.trim() : null;
}

/** A PR stack's bucket: keyed by the stack id, named with its PR numbers until the list titles it. */
const stackBucket = (stack: NonNullable<PullRequestIdentity["stack"]>): Bucket => ({
  key: `stack:${stack.id}`,
  name: stackBucketName(stack.members),
});

/**
 * The bucket a workspace falls into under a group's `groupBy`; null when it has none, and then (any mode but
 * "none") the group does not include it on its own (see `qualifiesForGroupBy`). Pull request: its PR's stack when
 * the PR is in one, else its PR (so stacks and PRs mix in one list); PR stack: its PR's stack only. "Name": capture
 * group 1 of the title pattern when it has one and it took part, else of the branch pattern; when neither pattern
 * has a capture group, the exact display title (every workspace has one). When a pattern has a capture group but
 * none captured, there is no bucket.
 */
export function bucketOf(
  subject: IncludeSubject,
  rule: CompiledInclude,
  groupBy: GroupInclude["groupBy"],
  identity: PullRequestIdentity | undefined,
): Bucket | null {
  switch (groupBy) {
    case "pullRequest":
      if (!identity?.pullRequest || identity.number === null) return null;
      return identity.stack
        ? stackBucket(identity.stack)
        : { key: `pr:${identity.pullRequest.toLowerCase()}`, name: `#${identity.number}` };
    case "pullRequestStack":
      return identity?.stack ? stackBucket(identity.stack) : null;
    case "name": {
      const captured = firstCapture(rule.title, displayTitleOf(subject)) ?? firstCapture(rule.branch, subject.branch);
      if (captured === null && (hasCaptureGroup(rule.title) || hasCaptureGroup(rule.branch))) return null;
      const name = captured ?? displayTitleOf(subject);
      return { key: `name:${name.toLowerCase()}`, name };
    }
    default:
      return null;
  }
}

/**
 * A matching workspace also meets its group's "Group by": any workspace without one ("none"); otherwise only one
 * with a bucket (a PR; a PR in a stack; a capture, when a pattern has a capture group). Its child workspaces follow
 * it without qualifying themselves.
 */
export function qualifiesForGroupBy(
  subject: IncludeSubject,
  rule: CompiledInclude,
  groupBy: GroupInclude["groupBy"],
  identity: PullRequestIdentity | undefined,
): boolean {
  return groupBy === "none" || bucketOf(subject, rule, groupBy, identity) !== null;
}

/**
 * The prefix a lone workspace of a bucket shows before its title; null when the title already starts with it. A
 * lone workspace of a PR or stack bucket shows its own PR number (`#1952`), not the bucket's heading.
 */
export function bucketPrefix(bucket: Bucket, subject: IncludeSubject, identity?: PullRequestIdentity): string | null {
  const pullRequestBucket = bucket.key.startsWith("stack:") || bucket.key.startsWith("pr:");
  const name = pullRequestBucket && identity?.number != null ? `#${identity.number}` : bucket.name;
  return displayTitleOf(subject).toLowerCase().startsWith(name.toLowerCase()) ? null : name;
}

/**
 * A bucket's key name, which a one-time sort by name puts before a title (`<key name> - <title>`, see
 * `shared/one-time-sort.ts`): PR and stack buckets sort by PR number, not PR title. A PR bucket: its PR number; a
 * stack's virtual group: its base PR's number; a lone workspace of a PR or stack bucket (`lone`): its own PR number,
 * as its row shows; a name bucket: its name.
 */
export function bucketKeyName(bucket: Bucket, identity: PullRequestIdentity | undefined, lone: boolean): string {
  if (!bucket.key.startsWith("pr:") && !bucket.key.startsWith("stack:")) return bucket.name;
  const base = identity?.stack?.members[0];
  if (!lone && bucket.key.startsWith("stack:") && base !== undefined) return `#${base}`;
  return identity?.number != null ? `#${identity.number}` : bucket.name;
}
