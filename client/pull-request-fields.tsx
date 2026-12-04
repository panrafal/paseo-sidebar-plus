import type { PluginTheme } from "@getpaseo/plugin";
import type { WorkspaceRef } from "@getpaseo/plugin/client";
import { type ReactNode, useMemo } from "react";
import { openExternalUrl } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { Pressable, Text, View } from "react-native";
import { useRowRevealPart } from "./hover-reveal";
import type { ChecksDisplay } from "../shared/display-settings";
import { type ReviewSummary, readPullRequestReviews, selectReviewSummary } from "../shared/pull-request-review";
import { readReportedStack } from "../shared/pull-request-stack";
import { sidebarColors } from "./fork-sdk";
import type { FieldSpec, RowFieldValues } from "./field-line";
import { type Translate, useT } from "./i18n";
import { type WorkspaceDescriptor, useDerivedStackPosition, useWorkspaceDescriptor } from "./workspace-descriptors";

export type PullRequestState = "open" | "draft" | "merged" | "closed";
export type ChecksState = "success" | "pending" | "failure";

/** Pull request summary for a row. Primitives only. */
export interface PullRequestFieldData {
  readonly number: number | null;
  readonly url: string | null;
  readonly state: PullRequestState;
  readonly checks: ChecksState | null;
  readonly failedChecks: number;
  /** Who approved and who asked for changes; null when neither (pending, commented, no review). */
  readonly review: ReviewSummary | null;
}

type PullRequest = NonNullable<NonNullable<WorkspaceDescriptor["githubRuntime"]>["pullRequest"]>;

function pullRequestState(pr: PullRequest): PullRequestState {
  if (pr.isMerged) return "merged";
  const state = pr.state.toLowerCase();
  if (state === "merged") return "merged";
  if (state === "closed") return "closed";
  return pr.isDraft ? "draft" : "open";
}

function checksState(pr: PullRequest): ChecksState | null {
  if (pr.checksStatus === "success" || pr.checksStatus === "pending" || pr.checksStatus === "failure") {
    return pr.checksStatus;
  }
  if (pr.checksStatus === "none") return null;
  // Older hosts may send only the per-check list.
  const checks = pr.checks ?? [];
  if (checks.length === 0) return null;
  if (checks.some((check) => check.status === "failure")) return "failure";
  if (checks.some((check) => check.status === "pending")) return "pending";
  return "success";
}

export function selectPullRequestFields(descriptor: WorkspaceDescriptor | null): PullRequestFieldData | null {
  const pr = descriptor?.githubRuntime?.pullRequest;
  if (!pr) return null;
  return {
    number: pr.number ?? null,
    url: pr.url || null,
    state: pullRequestState(pr),
    checks: checksState(pr),
    failedChecks: (pr.checks ?? []).filter((check) => check.status === "failure").length,
    review: selectReviewSummary(pr.reviewDecision, readPullRequestReviews(pr)),
  };
}

/**
 * Paseo's sidebar merged purple; the plugin theme has no merged color, so pick by the app's color scheme, else
 * by surface brightness.
 */
function mergedColor(theme: PluginTheme): string {
  const scheme = sidebarColors(theme).colorScheme;
  if (scheme) return scheme === "light" ? "#7347af" : "#a890d5";
  const hex = theme.colors.surface0.replace("#", "");
  const full = hex.length === 3 ? hex.split("").map((c) => c + c).join("") : hex.slice(0, 6);
  const value = Number.parseInt(full, 16);
  if (Number.isNaN(value)) return "#a890d5";
  const luminance = 0.299 * (value >> 16) + 0.587 * ((value >> 8) & 255) + 0.114 * (value & 255);
  return luminance > 128 ? "#7347af" : "#a890d5";
}

function stateColor(theme: PluginTheme, state: PullRequestState): string {
  switch (state) {
    case "open":
      return theme.colors.statusWarning;
    case "merged":
      return mergedColor(theme);
    case "closed":
      return theme.colors.statusDanger;
    default:
      return theme.colors.foregroundMuted;
  }
}

/** PR number as #N, followed by "Merged" once merged, as in Paseo's sidebar. */
function pullRequestLabel(number: number | null, state: PullRequestState, t: Translate): string | null {
  const merged = state === "merged" ? t("pullRequest.merged") : null;
  if (number === null) return merged;
  return merged ? `#${number} ${merged}` : `#${number}`;
}

const STATE_ICONS: Record<PullRequestState, string> = {
  open: "GitPullRequest",
  draft: "GitPullRequestDraft",
  merged: "GitMerge",
  closed: "GitPullRequestClosed",
};

/** Secondary line font, so labels inside an icon group match the surrounding line text. */
export interface FieldFont {
  readonly fontSize: number;
  readonly lineHeight: number;
}

/** Icon plus label, vertically centered on the label's line box. */
function IconLabel({
  icon,
  label,
  color,
  font,
}: {
  icon: ReactNode;
  label: string | null;
  color: string;
  font: FieldFont;
}) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      {icon}
      {label !== null ? <Text style={{ color, fontSize: font.fontSize, lineHeight: font.lineHeight }}>{label}</Text> : null}
    </View>
  );
}

interface ChecksBadgeSpec {
  readonly icon: "CircleCheck" | "CircleDashed" | "CircleX";
  readonly text: string;
  readonly color: string;
}

function checksBadgeSpec(theme: PluginTheme, data: PullRequestFieldData, t: Translate): ChecksBadgeSpec | null {
  switch (data.checks) {
    case "success":
      return { icon: "CircleCheck", text: t("checks.passed"), color: theme.colors.statusSuccess };
    case "pending":
      return { icon: "CircleDashed", text: t("checks.pending"), color: theme.colors.statusWarning };
    case "failure":
      return {
        icon: "CircleX",
        text: data.failedChecks > 0 ? t("checks.failedCount", { count: data.failedChecks }) : t("checks.failed"),
        color: theme.colors.statusDanger,
      };
    default:
      return null;
  }
}

/**
 * Checks badge field in the chosen display mode; null when hidden or there are no checks. Fixed width; with
 * icon and text, its icon-only form is the compact variant for a line that does not fit.
 */
function checksBadge(
  theme: PluginTheme,
  data: PullRequestFieldData,
  font: FieldFont,
  display: ChecksDisplay,
  t: Translate,
): FieldSpec | null {
  if (display === "none") return null;
  const spec = checksBadgeSpec(theme, data, t);
  if (!spec) return null;
  const badge = (withText: boolean) => (
    <View accessible accessibilityLabel={t("a11y.checks", { status: spec.text })}>
      <IconLabel
        icon={<Icon name={spec.icon} color={spec.color} size={font.fontSize} />}
        label={withText ? spec.text : null}
        color={spec.color}
        font={font}
      />
    </View>
  );
  if (display === "icon") return { content: badge(false), shrink: "none" };
  return { content: badge(true), shrink: "none", compact: badge(false) };
}

/**
 * The review verdict, icons only, as in Paseo's sidebar: a green thumbs up when someone approved, a red thumbs
 * down when someone asked for changes, both when reviewers disagree. Who decided is in the accessibility label.
 */
function reviewBadge(theme: PluginTheme, review: ReviewSummary | null, font: FieldFont, t: Translate): FieldSpec | null {
  if (!review) return null;
  const parts: string[] = [];
  if (review.approved)
    parts.push(
      review.approvedBy.length > 0
        ? t("review.approvedBy", { names: review.approvedBy.join(", ") })
        : t("review.approved"),
    );
  if (review.changesRequested)
    parts.push(
      review.changesRequestedBy.length > 0
        ? t("review.changesRequestedBy", { names: review.changesRequestedBy.join(", ") })
        : t("review.changesRequested"),
    );
  return {
    content: (
      <View accessible accessibilityLabel={parts.join(", ")} style={{ flexDirection: "row", alignItems: "center", gap: 4, height: font.lineHeight }}>
        {review.approved ? <Icon name="ThumbsUp" color={theme.colors.statusSuccess} size={font.fontSize} /> : null}
        {review.changesRequested ? <Icon name="ThumbsDown" color={theme.colors.statusDanger} size={font.fontSize} /> : null}
      </View>
    ),
    shrink: "none",
  };
}

/**
 * The PR's place in its stack, as GitHub shows stacks: a layers icon and `position/size` (1 is closest to the
 * base), muted. Fixed width.
 */
function stackBadge(theme: PluginTheme, stack: string | null, font: FieldFont, t: Translate): FieldSpec | null {
  if (stack === null) return null;
  const [position, size] = stack.split("/");
  return {
    content: (
      <View accessible accessibilityLabel={t("a11y.stack", { position: position ?? "", size: size ?? "" })}>
        <IconLabel
          icon={<Icon name="Layers" color={theme.colors.foregroundMuted} size={font.fontSize} />}
          label={stack}
          color={theme.colors.foregroundMuted}
          font={font}
        />
      </View>
    ),
    shrink: "none",
  };
}

/**
 * The PR badge: state icon and number, pressable to open the PR in the browser. Hovering it (pointer) turns
 * the text to the foreground color and swaps the state icon for an external-link icon of the same size, as
 * in Paseo's sidebar, so it reads as a link out of the app.
 */
function PullRequestBadge({
  number,
  url,
  state,
  theme,
  font,
}: {
  number: number | null;
  url: string | null;
  state: PullRequestState;
  theme: PluginTheme;
  font: FieldFont;
}) {
  const t = useT();
  const rowPart = useRowRevealPart("pullRequest");
  const color = stateColor(theme, state);
  return (
    // Own press target, so pressing the badge opens the PR and not the workspace.
    <Pressable
      accessibilityRole={url !== null ? "link" : undefined}
      accessibilityLabel={
        number !== null
          ? t("a11y.pullRequestNumber", { number, state: t(`pullRequest.state.${state}`) })
          : t("a11y.pullRequest", { state: t(`pullRequest.state.${state}`) })
      }
      disabled={url === null}
      hitSlop={4}
      {...rowPart}
      onPress={() => {
        if (url !== null) void openExternalUrl(url);
      }}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      {({ hovered }: { pressed: boolean; hovered?: boolean }) => {
        const link = hovered === true && url !== null;
        return (
          <IconLabel
            icon={
              <Icon
                name={link ? "ExternalLink" : STATE_ICONS[state]}
                color={link ? theme.colors.foreground : color}
                size={font.fontSize}
              />
            }
            label={pullRequestLabel(number, state, t)}
            color={link ? theme.colors.foreground : color}
            font={font}
          />
        );
      }}
    </Pressable>
  );
}

/** Pull request and checks field content for a row, from the live descriptor feed. */
export function usePullRequestFieldValues(
  reference: WorkspaceRef,
  theme: PluginTheme,
  /** Secondary line font; icons are sized to its font size. */
  font: FieldFont,
  checksDisplay: ChecksDisplay,
): Pick<RowFieldValues, "pullRequest" | "checks" | "pullRequestReview" | "pullRequestStack"> | null {
  const t = useT();
  const descriptor = useWorkspaceDescriptor(reference);
  const data = selectPullRequestFields(descriptor);
  // The host's own stack position when it reports one; otherwise derived from branch chains.
  const derivedStack = useDerivedStackPosition(reference);
  const pr = descriptor?.githubRuntime?.pullRequest;
  const reported = pr ? readReportedStack(pr) : null;
  const stack = reported ? `${reported.position}/${reported.size}` : derivedStack;
  const number = data?.number ?? null;
  const url = data?.url ?? null;
  const state = data?.state ?? null;
  const checks = data?.checks ?? null;
  const failedChecks = data?.failedChecks ?? 0;
  // Primitives, so a descriptor update that changes nothing here keeps the memoized content.
  const approvedBy = data?.review?.approvedBy.join("\n") ?? null;
  const changesRequestedBy = data?.review?.changesRequestedBy.join("\n") ?? null;
  const approved = data?.review?.approved ?? false;
  const changesRequested = data?.review?.changesRequested ?? false;
  return useMemo(() => {
    if (state === null) return null;
    const names = (joined: string | null) => (joined ? joined.split("\n") : []);
    const review: ReviewSummary | null =
      approved || changesRequested
        ? { approvedBy: names(approvedBy), changesRequestedBy: names(changesRequestedBy), approved, changesRequested }
        : null;
    const summary: PullRequestFieldData = { number, url, state, checks, failedChecks, review };
    const badge = checksBadge(theme, summary, font, checksDisplay, t);
    return {
      pullRequest: {
        content: <PullRequestBadge number={number} url={url} state={state} theme={theme} font={font} />,
        shrink: "none",
      },
      checks: badge,
      pullRequestReview: reviewBadge(theme, review, font, t),
      pullRequestStack: stackBadge(theme, stack, font, t),
    };
  }, [theme, font, number, url, state, checks, failedChecks, approvedBy, changesRequestedBy, approved, changesRequested, stack, checksDisplay, t]);
}
