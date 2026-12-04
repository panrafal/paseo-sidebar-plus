/** A reviewer's latest verdict on a pull request. */
export interface PullRequestReview {
  readonly author: string;
  readonly state: "approved" | "changes_requested";
}

/**
 * Where a pull request's review stands, reduced to the two verdicts that decide a merge, as in Paseo's
 * `selectReviewSummary`. Both can be true: one reviewer approved while another asked for changes. The names
 * are empty when the host reports only the overall decision.
 */
export interface ReviewSummary {
  readonly approvedBy: readonly string[];
  readonly changesRequestedBy: readonly string[];
  readonly approved: boolean;
  readonly changesRequested: boolean;
}

function normalizeState(state: string): "approved" | "changes_requested" | "dismissed" | null {
  const value = state.trim().toLowerCase();
  if (value === "approved") return "approved";
  if (value === "changes_requested") return "changes_requested";
  if (value === "dismissed") return "dismissed";
  // Comments and pending reviews say nothing about the merge.
  return null;
}

/**
 * Per-reviewer verdicts from a descriptor's `pullRequest.reviews`, when the host sends them (not every host
 * does, and the published types do not declare it). Read defensively: anything not shaped like
 * `{ author: string; state: string }` is skipped. Each reviewer keeps their latest decisive verdict (a later
 * comment does not undo an approval; a dismissal does).
 */
export function readPullRequestReviews(pullRequest: object): PullRequestReview[] {
  const raw: unknown = Reflect.get(pullRequest, "reviews");
  if (!Array.isArray(raw)) return [];
  const latest = new Map<string, PullRequestReview["state"] | "dismissed">();
  for (const entry of raw as unknown[]) {
    if (typeof entry !== "object" || entry === null) continue;
    const author: unknown = Reflect.get(entry, "author");
    const state: unknown = Reflect.get(entry, "state");
    if (typeof author !== "string" || author === "" || typeof state !== "string") continue;
    const verdict = normalizeState(state);
    if (verdict !== null) latest.set(author, verdict);
  }
  return [...latest].flatMap(([author, state]) => (state === "dismissed" ? [] : [{ author, state }]));
}

/**
 * Per-reviewer verdicts name who decided; the overall decision still counts when it names nobody. Null when
 * nobody approved or asked for changes (pending, commented, or no review).
 */
export function selectReviewSummary(
  reviewDecision: string | null | undefined,
  reviews: readonly PullRequestReview[],
): ReviewSummary | null {
  const approvedBy: string[] = [];
  const changesRequestedBy: string[] = [];
  for (const review of reviews) {
    if (review.state === "approved") approvedBy.push(review.author);
    else changesRequestedBy.push(review.author);
  }
  const approved = approvedBy.length > 0 || reviewDecision === "approved";
  const changesRequested = changesRequestedBy.length > 0 || reviewDecision === "changes_requested";
  if (!approved && !changesRequested) return null;
  return { approvedBy, changesRequestedBy, approved, changesRequested };
}
