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
}

/** A rule ready to test: each null field is no constraint. */
export interface CompiledInclude {
  readonly hosts: ReadonlySet<string> | null;
  /** Project-name keys. */
  readonly projects: ReadonlySet<string> | null;
  /** Label keys; `UNLABELLED_KEY` matches workspaces without labels. */
  readonly labels: readonly string[] | null;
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
    title,
    branch,
    invalid,
  };
}

/** The title a rule matches: the workspace title, else its name (as the row shows it by default). */
export const displayTitleOf = (subject: IncludeSubject): string => subject.title ?? subject.name;

/**
 * Every set constraint holds: host, project (by name, on any host), any selected label (or no labels for
 * Unlabelled), title pattern on the display title, branch pattern on the branch (no branch never matches a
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
  if (rule.title && !rule.title.test(displayTitleOf(subject))) return false;
  if (rule.branch && (subject.branch === null || !rule.branch.test(subject.branch))) return false;
  return true;
}
