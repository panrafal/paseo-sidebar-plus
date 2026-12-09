import type { PluginTheme, PluginWorkspaceSnapshot, WorkspaceIndicator } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { memo, useEffect } from "react";
import { Animated, Easing, Platform, View } from "react-native";
import { sidebarColors, themeScheme } from "./fork-sdk";
import { type MessageKey, useT } from "./i18n";
import { normalizeIndicator } from "../shared/indicator";

/** Status section names, as in Paseo's sidebar (`sidebar.statusBucket.*`). */
export const STATUS_TITLES: Record<WorkspaceIndicator, MessageKey> = {
  needs_input: "statusSection.needsInput",
  failed: "statusSection.failed",
  attention: "statusSection.readyToReview",
  running: "statusSection.working",
  done: "statusSection.done",
};

/** Width of the leading status slot on a workspace row; secondary lines indent by it. */
export const STATUS_SLOT_SIZE = 16;

/** Space between a row's leading status slot and its title; a heading's fold slot keeps the same space before its title. */
export const STATUS_SLOT_GAP = 8;

/** Size of the project icon in a row's leading slot; icons in a heading's fold slot are at least this large. */
export const ROW_PROJECT_ICON_SIZE = 16;

// Geometry from Paseo's row indicator.
const FILLED_DOT_SIZE = 6;
const OVERLAY_DOT_SIZE = FILLED_DOT_SIZE + 2;
const ALERT_SIZE = 12;
const KIND_ICON_SIZE = 14;
const RING_GAP = 1.5;
const RING_STROKE = 1.5;
const RING_SIZE = FILLED_DOT_SIZE + (RING_GAP + RING_STROKE) * 2;
const RING_FRAME_SIZE = RING_SIZE + 2;
const RING_TRACK_OPACITY = 0.3;
const RING_HEAD_OPACITY = 0.9;
const RING_PERIOD_MS = 900;
const DONE_OPACITY = 0.3;

/** The idle/done grey dot as rows draw it: its color and opacity (tree lines match it). */
export function doneDotTone(theme: PluginTheme): { color: string; opacity: number } {
  return { color: theme.colors.foregroundMuted, opacity: DONE_OPACITY };
}

/** A list divider's opacity over the muted grey: a little stronger on light surfaces, where the grey shows less. */
const DIVIDER_OPACITY = { dark: 0.16, light: 0.24 } as const;

/**
 * The tone of the list's thin dividers (below a project's pinned block, above a group's included workspaces, after
 * an unindented nested group): the muted grey, semi-transparent, subtler than the tree lines.
 */
export function dividerTone(theme: PluginTheme): { color: string; opacity: number } {
  return { color: theme.colors.foregroundMuted, opacity: DIVIDER_OPACITY[themeScheme(theme)] };
}

/** A status dot's color: the app's sidebar status dot tokens, else the status colors (see `sidebarColors`). */
export function indicatorColor(theme: PluginTheme, indicator: string): string {
  const dots = sidebarColors(theme).statusDot;
  switch (indicator) {
    case "needs_input":
      return dots.needsInput;
    case "attention":
      return dots.attention;
    case "failed":
      return dots.failed;
    case "running":
      return dots.running;
    default:
      return theme.colors.border;
  }
}

// One rotation shared by every ring, so rings that mount mid-turn stay in phase.
const rotation = new Animated.Value(0);
let ringCount = 0;
let ringLoop: Animated.CompositeAnimation | null = null;

function acquireRing() {
  ringCount += 1;
  if (ringCount > 1) return;
  rotation.setValue(0);
  ringLoop = Animated.loop(
    Animated.timing(rotation, {
      toValue: 1,
      duration: RING_PERIOD_MS,
      easing: Easing.linear,
      useNativeDriver: Platform.OS !== "web",
    }),
  );
  ringLoop.start();
}

function releaseRing() {
  ringCount -= 1;
  if (ringCount > 0) return;
  ringLoop?.stop();
  ringLoop = null;
}

const spin = rotation.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] });

const circle = {
  position: "absolute",
  width: RING_SIZE,
  height: RING_SIZE,
  borderRadius: RING_SIZE / 2,
  borderWidth: RING_STROKE,
} as const;

/** Running: a dot inside a track with a rotating quarter arc. */
export function StatusRing({ color }: { color: string }) {
  useEffect(() => {
    acquireRing();
    return releaseRing;
  }, []);
  return (
    <View style={{ width: RING_FRAME_SIZE, height: RING_FRAME_SIZE, alignItems: "center", justifyContent: "center" }}>
      <View style={[circle, { borderColor: color, opacity: RING_TRACK_OPACITY }]} />
      <Animated.View
        style={[
          circle,
          { borderColor: "transparent", borderTopColor: color, opacity: RING_HEAD_OPACITY, transform: [{ rotate: spin }] },
        ]}
      />
      <View style={{ width: FILLED_DOT_SIZE, height: FILLED_DOT_SIZE, borderRadius: FILLED_DOT_SIZE / 2, backgroundColor: color }} />
    </View>
  );
}

/** Needs input: a filled CircleAlert. The plugin Icon has no fill, so a disc sits under the glyph. */
export function NeedsInputAlert({ theme }: { theme: PluginTheme }) {
  const disc = ALERT_SIZE - 2;
  return (
    <View style={{ width: ALERT_SIZE, height: ALERT_SIZE, alignItems: "center", justifyContent: "center" }}>
      <View
        style={{
          position: "absolute",
          width: disc,
          height: disc,
          borderRadius: disc / 2,
          backgroundColor: indicatorColor(theme, "needs_input"),
        }}
      />
      <Icon name="CircleAlert" size={ALERT_SIZE} color={theme.colors.surface0} />
    </View>
  );
}

function kindIconName(kind: PluginWorkspaceSnapshot["kind"]): string {
  if (kind === "local_checkout") return "Monitor";
  if (kind === "worktree") return "FolderGit2";
  return "Folder";
}

/** The leading status mark of a workspace row, per state as in Paseo's row. */
export const StatusIndicator = memo(function StatusIndicator({
  indicator,
  kind,
  theme,
  height,
}: {
  indicator: WorkspaceIndicator;
  kind: PluginWorkspaceSnapshot["kind"];
  theme: PluginTheme;
  /** Slot height, so the mark centres on the title's first line. */
  height: number;
}) {
  const t = useT();
  let content;
  if (indicator === "running") {
    content = <StatusRing color={indicatorColor(theme, "running")} />;
  } else if (indicator === "needs_input") {
    content = <NeedsInputAlert theme={theme} />;
  } else if (indicator === "attention" || indicator === "done") {
    content = (
      <View
        style={{
          width: FILLED_DOT_SIZE,
          height: FILLED_DOT_SIZE,
          borderRadius: FILLED_DOT_SIZE / 2,
          backgroundColor: indicator === "attention" ? indicatorColor(theme, "attention") : doneDotTone(theme).color,
          opacity: indicator === "done" ? doneDotTone(theme).opacity : 1,
        }}
      />
    );
  } else {
    content = (
      <>
        <Icon name={kindIconName(kind)} size={KIND_ICON_SIZE} color={theme.colors.foregroundMuted} />
        <View
          style={{
            position: "absolute",
            right: 0,
            bottom: (height - STATUS_SLOT_SIZE) / 2,
            width: OVERLAY_DOT_SIZE,
            height: OVERLAY_DOT_SIZE,
            borderRadius: OVERLAY_DOT_SIZE / 2,
            borderWidth: 1,
            borderColor: theme.colors.surface0,
            backgroundColor: indicatorColor(theme, indicator),
          }}
        />
      </>
    );
  }
  return (
    <View
      accessibilityLabel={t("a11y.status", { status: t(`status.${normalizeIndicator(indicator)}`) })}
      style={{ width: STATUS_SLOT_SIZE, height, flexShrink: 0, alignItems: "center", justifyContent: "center" }}
    >
      {content}
    </View>
  );
});
