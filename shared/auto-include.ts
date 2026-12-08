import { UNLABELLED_KEY, labelKey } from "./filters";
import { type Condition, type ConditionField, type GroupInclude, isPatternField } from "./groups";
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

/** A condition ready to test: its values as a set, or its pattern compiled. */
interface CompiledCondition {
  readonly field: ConditionField;
  /** Choice fields: the values any of which matches (label keys for `label`, `UNLABELLED_KEY` for no labels). */
  readonly values: ReadonlySet<string>;
  /** Pattern fields: the regular expression. */
  readonly pattern: RegExp | null;
  readonly not: boolean;
}

/** A rule ready to test: any section matches when all its conditions hold (none: every workspace). */
export interface CompiledInclude {
  /** The sections, their conditions without a value (no constraint) left out. */
  readonly sections: readonly (readonly CompiledCondition[])[];
  /** A stored pattern does not compile: the rule matches nothing rather than everything. */
  readonly invalid: boolean;
  /** Group by Name's own naming pattern (`GroupInclude.namePattern`); null when unset. */
  readonly namePattern: RegExp | null;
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

/** A pattern condition's source (its one value; "" when it has none). */
export const patternOf = (condition: Condition): string => condition.values[0] ?? "";

/** The condition constrains something: a choice field with a value, a pattern field with a non-blank pattern. */
export function isEffective(condition: Condition): boolean {
  return isPatternField(condition.field) ? patternOf(condition).trim() !== "" : condition.values.length > 0;
}

/** The rule has no constraint at all (no section has an effective condition): with `enabled` it includes every workspace. */
export function isUnconstrained(include: GroupInclude): boolean {
  return include.sections.every((section) => !section.some(isEffective));
}

/**
 * Sections as saved: conditions without a value (and those `keep` rejects) dropped, then sections left empty
 * dropped while another section still has conditions (an empty row left behind would match everything).
 */
export function normalizeSections(
  sections: readonly (readonly Condition[])[],
  keep: (condition: Condition) => boolean = () => true,
): Condition[][] {
  const cleaned = sections.map((section) => section.filter((condition) => isEffective(condition) && keep(condition)));
  return cleaned.filter((section) => section.length > 0);
}

/** The rule's patterns that do not compile, for blocking save (none while inclusion is off). */
export function includeHasPatternErrors(include: GroupInclude): boolean {
  return (
    include.enabled &&
    include.sections.some((section) =>
      section.some((condition) => isPatternField(condition.field) && patternError(patternOf(condition)) !== null),
    ) ||
    (include.enabled && include.groupBy === "name" && patternError(include.namePattern) !== null)
  );
}

/** The rule compiled; null when inclusion is off. */
export function compileInclude(include: GroupInclude): CompiledInclude | null {
  if (!include.enabled) return null;
  let invalid = false;
  const sections = include.sections.map((section) =>
    section.filter(isEffective).map((condition): CompiledCondition => {
      let pattern: RegExp | null = null;
      if (isPatternField(condition.field)) {
        try {
          pattern = compilePattern(patternOf(condition));
        } catch {
          invalid = true;
        }
      }
      return { field: condition.field, values: new Set(condition.values), pattern, not: condition.not };
    }),
  );
  let namePattern: RegExp | null = null;
  if (include.groupBy === "name")
    try {
      namePattern = compilePattern(include.namePattern);
    } catch {
      invalid = true;
    }
  return { sections, invalid, namePattern };
}

/** The title a rule matches: the workspace title, else its name (as the row shows it by default). */
export const displayTitleOf = (subject: IncludeSubject): string => subject.title ?? subject.name;

/**
 * The condition holds, before negation: host, project (by name, on any host), any of its labels (or no labels for
 * Unlabelled), any of its statuses (the workspace's indicator), the title pattern on the display title, the branch
 * pattern on the branch (no branch never matches a branch pattern).
 */
function conditionMatches(subject: IncludeSubject, condition: CompiledCondition): boolean {
  switch (condition.field) {
    case "host":
      return condition.values.has(subject.hostId);
    case "project":
      return condition.values.has(projectNameKey(subject.projectName));
    case "label": {
      const keys = new Set(subject.labels.map(labelKey).filter(Boolean));
      for (const key of condition.values) if (key === UNLABELLED_KEY ? keys.size === 0 : keys.has(key)) return true;
      return false;
    }
    case "status":
      return condition.values.has(subject.indicator);
    case "title":
      return condition.pattern !== null && condition.pattern.test(displayTitleOf(subject));
    case "branch":
      return condition.pattern !== null && subject.branch !== null && condition.pattern.test(subject.branch);
  }
}

/** Every condition of the section holds (a negated one: does not match). */
function sectionMatches(subject: IncludeSubject, section: readonly CompiledCondition[]): boolean {
  return section.every((condition) => conditionMatches(subject, condition) !== condition.not);
}

/** Any section of the rule matches (a rule without sections matches every workspace); never with an invalid pattern. */
export function matchesInclude(subject: IncludeSubject, rule: CompiledInclude): boolean {
  if (rule.invalid) return false;
  return rule.sections.length === 0 || rule.sections.some((section) => sectionMatches(subject, section));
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
  /** Case-insensitive identity, namespaced by mode (`project:`, `pr:`, `stack:`, `name:`). */
  readonly key: string;
  readonly name: string;
}

/** A bucket of "Group by" project (`project:<project name key>`). */
export const isProjectBucket = (key: string): boolean => key.startsWith("project:");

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

/** A naming pattern on a text: capture group 1 when it took part, else the whole match; null when it does not match. */
function namedBy(pattern: RegExp, text: string | null): string | null {
  if (text === null) return null;
  const match = pattern.exec(text);
  if (!match) return null;
  const name = (match[1] ?? match[0]).trim();
  return name === "" ? null : name;
}

/** The first non-null result of `read` over `items`. */
function firstOf<T, R>(items: readonly T[], read: (item: T) => R | null): R | null {
  for (const item of items) {
    const result = read(item);
    if (result !== null) return result;
  }
  return null;
}

/** A PR stack's bucket: keyed by the stack id, named with its PR numbers until the list titles it. */
const stackBucket = (stack: NonNullable<PullRequestIdentity["stack"]>): Bucket => ({
  key: `stack:${stack.id}`,
  name: stackBucketName(stack.members),
});

/**
 * The bucket a workspace falls into under a group's `groupBy`; null when it has none, and then (any mode but
 * "none") the group does not include it on its own (see `qualifiesForGroupBy`). Pull request: its PR's stack when
 * the PR is in one, else its PR (so stacks and PRs mix in one list); PR stack: its PR's stack only. Project: its
 * project, by name (every workspace has one), named as written. "Name": capture
 * group 1 of the first title pattern that captured something, else of the first branch pattern that did, among the
 * non-negated conditions of the sections the workspace matched (in order); when none of those patterns has a capture
 * group, the exact display title (every workspace has one). When one has a capture group but none captured, there is
 * no bucket: a workspace qualifies when a section it matched yields a capture, or none of them has a capture group.
 */
export function bucketOf(
  subject: IncludeSubject,
  rule: CompiledInclude,
  groupBy: GroupInclude["groupBy"],
  identity: PullRequestIdentity | undefined,
): Bucket | null {
  switch (groupBy) {
    case "project": {
      // By name, so the project on every host is one bucket (in either project grouping).
      const name = subject.projectName.trim();
      return { key: `project:${projectNameKey(subject.projectName)}`, name };
    }
    case "pullRequest":
      if (!identity?.pullRequest || identity.number === null) return null;
      return identity.stack
        ? stackBucket(identity.stack)
        : { key: `pr:${identity.pullRequest.toLowerCase()}`, name: `#${identity.number}` };
    case "pullRequestStack":
      return identity?.stack ? stackBucket(identity.stack) : null;
    case "name": {
      if (rule.namePattern) {
        // The group's own naming pattern: its first capture group, else its whole match, on the title then the branch.
        const named = namedBy(rule.namePattern, displayTitleOf(subject)) ?? namedBy(rule.namePattern, subject.branch);
        return named === null ? null : { key: `name:${named.toLowerCase()}`, name: named };
      }
      // The sections the workspace matched name it (any section when it matched none: it follows its parent).
      const matched = rule.sections.filter((section) => sectionMatches(subject, section));
      const sections = matched.length > 0 ? matched : rule.sections;
      const patterns = (field: "title" | "branch") =>
        sections.flatMap((section) =>
          section.filter((condition) => condition.field === field && !condition.not).map((condition) => condition.pattern),
        );
      const titles = patterns("title");
      const branches = patterns("branch");
      const captured =
        firstOf(titles, (pattern) => firstCapture(pattern, displayTitleOf(subject))) ??
        firstOf(branches, (pattern) => firstCapture(pattern, subject.branch));
      if (captured === null && [...titles, ...branches].some(hasCaptureGroup)) return null;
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
  // A lone workspace of a project bucket shows its project's icon already.
  if (isProjectBucket(bucket.key)) return null;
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
