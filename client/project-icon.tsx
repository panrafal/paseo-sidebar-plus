import type { PluginTheme, WorkspaceIndicator } from "@getpaseo/plugin";
import type { ProjectRef } from "@getpaseo/plugin/client";
import { createContext, useContext } from "react";
import { Text, View } from "react-native";
import type { Appearance } from "../shared/appearance";
import { ForkProjectIcon } from "./fork-sdk";
import { GroupIconView, groupColorValue } from "./group-editor";
import { NeedsInputAlert, StatusRing, indicatorColor } from "./status-indicator";

/**
 * Fill colors of the default project icon, as Paseo's identity colors: muted tones that all carry a white
 * letter at about the same contrast, so no project's color makes it louder than another's. Order matters: a
 * project's color is picked by index, so reordering recolors every icon.
 */
const PROJECT_ICON_COLORS = [
  "#7a6aa8",
  "#3d7ea6",
  "#388068",
  "#a4673a",
  "#b05c80",
  "#6a70b8",
  "#368080",
  "#b06260",
  "#8f7838",
  "#5179b0",
] as const;

function hashKey(key: string): number {
  let hash = 0;
  for (const character of key) hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  return hash;
}

/** The default icon's fill for a project name: the same name gets the same color everywhere. */
export function projectIconColor(name: string): string {
  return PROJECT_ICON_COLORS[hashKey(name.trim().toLowerCase()) % PROJECT_ICON_COLORS.length];
}

/** The letter on the default icon: the first character of the name's last path segment, as in Paseo. */
export function projectInitial(name: string): string {
  const trimmed = name.trim();
  const segments = trimmed.split("/").filter(Boolean);
  return (segments[segments.length - 1] ?? trimmed).charAt(0).toUpperCase();
}

/** A project, for its icon: its display name and, when known, its ref (one host's project). */
export interface ProjectIconSource {
  readonly name: string;
  readonly ref: ProjectRef | null;
}

/**
 * The default project icon, like Paseo's fallback: a rounded square in a color derived from the project name,
 * with the name's initial in white. `color` (a Sidebar++ project color) replaces the derived one.
 */
export function ProjectInitialIcon({ name, size, color }: { name: string; size: number; color?: string }) {
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.25),
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: color ?? projectIconColor(name),
      }}
    >
      <Text
        style={{ color: "#ffffff", fontSize: Math.round(size * 0.6), lineHeight: size, fontWeight: "600", textAlign: "center" }}
      >
        {projectInitial(name)}
      </Text>
    </View>
  );
}

/**
 * The project's icon where it has no Sidebar++ icon: Paseo's own project icon (the repo's image, or its
 * initial square, kept as is) when the app provides it and the project's ref is known, else the view's initial
 * square, in `color` when the project has a Sidebar++ color.
 */
export function DefaultProjectIcon({ project, size, color }: { project: ProjectIconSource; size: number; color?: string }) {
  if (ForkProjectIcon && project.ref) return <ForkProjectIcon project={project.ref} size={size} />;
  return <ProjectInitialIcon name={project.name} size={size} color={color} />;
}

/**
 * A project's icon: its Sidebar++ icon (in its Sidebar++ color) when set, else the default icon (tinted with a
 * Sidebar++ color set alone).
 */
export function ProjectIconView({
  project,
  appearance,
  size,
  theme,
}: {
  project: ProjectIconSource;
  appearance: Appearance;
  size: number;
  theme: PluginTheme;
}) {
  if (appearance.icon) return <GroupIconView icon={appearance.icon} color={groupColorValue(appearance.color, theme)} size={size} />;
  return (
    <DefaultProjectIcon project={project} size={size} color={appearance.color ? groupColorValue(appearance.color, theme) : undefined} />
  );
}

/**
 * The background a row currently shows, for the knockout around a status badge: the sidebar surface, plus the
 * hover fill while hovered, or the selected fill.
 */
export interface RowBackdrop {
  readonly surface: string;
  readonly overlay: { readonly color: string; readonly opacity: number } | null;
}

/** The sidebar surface behind the rows (the knockout's base). */
export const RowSurfaceContext = createContext<string | null>(null);

export function useRowSurface(theme: PluginTheme): string {
  return useContext(RowSurfaceContext) ?? theme.colors.surface0;
}

/** Size of the project icon in a row's leading slot. */
export const ROW_PROJECT_ICON_SIZE = 16;
/** The status badge's shell, straddling the icon's bottom-right corner, as in Paseo's project icon. */
const BADGE_SIZE = 12;
const BADGE_OFFSET = -4;
const DOT_SIZE = 6;
/** The running ring is wider than the shell: it gets a shell of its own size, centred on the same spot. */
const RING_SHELL = 14;

/**
 * A workspace row's project icon with its status drawn as Paseo draws it on its project icons: a small dot at
 * the icon's bottom-right corner, inside a "knockout" shell filled with the row's current background, so it
 * reads as a gap in the icon on any row state. Ready to review (unread) is green, needs input the alert, failed
 * red, running the animated ring; idle and done show no dot.
 */
export function ProjectStatusIcon({
  project,
  appearance,
  indicator,
  backdrop,
  theme,
}: {
  project: ProjectIconSource;
  appearance: Appearance;
  indicator: WorkspaceIndicator;
  backdrop: RowBackdrop;
  theme: PluginTheme;
}) {
  const size = ROW_PROJECT_ICON_SIZE;
  const shellSize = indicator === "running" ? RING_SHELL : BADGE_SIZE;
  const offset = BADGE_OFFSET - (shellSize - BADGE_SIZE) / 2;
  let badge = null;
  if (indicator === "running") badge = <StatusRing color={indicatorColor(theme, "running")} />;
  else if (indicator === "needs_input") badge = <NeedsInputAlert theme={theme} />;
  else if (indicator === "attention" || indicator === "failed")
    badge = (
      <View style={{ width: DOT_SIZE, height: DOT_SIZE, borderRadius: DOT_SIZE / 2, backgroundColor: indicatorColor(theme, indicator) }} />
    );
  return (
    <View style={{ width: size, height: size }}>
      <ProjectIconView project={project} appearance={appearance} size={size} theme={theme} />
      {badge ? (
        <View
          style={{
            position: "absolute",
            right: offset,
            bottom: offset,
            width: shellSize,
            height: shellSize,
            borderRadius: shellSize / 2,
            overflow: "hidden",
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: backdrop.surface,
          }}
        >
          {backdrop.overlay ? (
            <View
              pointerEvents="none"
              style={{
                position: "absolute",
                top: 0,
                right: 0,
                bottom: 0,
                left: 0,
                backgroundColor: backdrop.overlay.color,
                opacity: backdrop.overlay.opacity,
              }}
            />
          ) : null}
          {badge}
        </View>
      ) : null}
    </View>
  );
}
