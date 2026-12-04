import type { PluginTheme } from "@getpaseo/plugin";
import * as sdkClient from "@getpaseo/plugin/client";
import * as sdkUi from "@getpaseo/plugin/client/ui";
import type { ProjectRef } from "@getpaseo/plugin/client";
import type { ComponentType } from "react";

/**
 * Plugin surface of the owner's Paseo fork (build 0.19.0-panrafal.4 and later) that the published
 * `@getpaseo/plugin` types do not declare. Every access to it goes through this module: local copies of its
 * types, feature detection once at module load, and accessors that fall back to null. On a stock app or host
 * each member is undefined, and the view keeps its own fallbacks.
 *
 * Namespace imports, read member by member: an export missing from the app's SDK reads as undefined instead
 * of failing the bundle or throwing at import.
 */

export type PluginIdentityColor = "violet" | "sky" | "emerald" | "orange" | "pink" | "indigo" | "teal" | "red" | "amber" | "blue";

export type PluginHostIconName = "server" | "laptop" | "desktop" | "mini" | "workstation" | "cloud" | "container" | "board" | "terminal";

/** How a host looks in Paseo's own sidebar, from its host settings; live (host edits, light/dark switch). */
export interface PluginHostAppearance {
  readonly color: "none" | PluginIdentityColor;
  /** Glyph and name color for the current theme; null for "none" (use the muted foreground). */
  readonly foreground: string | null;
  /** Translucent ground in the host's color; null for "none". */
  readonly tint: string | null;
  readonly icon: PluginHostIconName;
  readonly badgeDisplay: "name" | "icon" | "hidden";
}

/** A workspace label with its colors for the current theme (name in `foreground` on a `tint` ground). */
export interface PluginWorkspaceLabel {
  readonly hostId: string;
  readonly name: string;
  readonly color: PluginIdentityColor;
  readonly foreground: string;
  readonly tint: string;
}

interface ForkClient {
  readonly useWorkspaceLabels?: (hostId?: string) => readonly PluginWorkspaceLabel[] | undefined;
}

interface ForkUi {
  readonly ProjectIcon?: ComponentType<{ project: ProjectRef; size?: number }>;
  readonly HostIcon?: ComponentType<{ hostId: string; size?: number; color?: string }>;
}

/** A component export: a function, or a memo/forwardRef object. */
function isComponent(value: unknown): boolean {
  return typeof value === "function" || (typeof value === "object" && value !== null && "$$typeof" in value);
}

const ui = sdkUi as unknown as ForkUi;
const client = sdkClient as unknown as ForkClient;

const sdkUseWorkspaceLabels = typeof client.useWorkspaceLabels === "function" ? client.useWorkspaceLabels : null;

/**
 * Every online host's workspace labels with their colors (live), or null on a stock app. The implementation is
 * chosen once at load, so the hook calls the same hooks on every render.
 */
export const useWorkspaceLabelColors: () => readonly PluginWorkspaceLabel[] | null = sdkUseWorkspaceLabels
  ? () => sdkUseWorkspaceLabels() ?? null
  : () => null;

/**
 * Paseo's project icon, exactly as its sidebar draws it (the repo's image, else its colored initial square);
 * null on a stock app.
 */
export const ForkProjectIcon: ForkUi["ProjectIcon"] | null = isComponent(ui.ProjectIcon) ? (ui.ProjectIcon ?? null) : null;

/** Paseo's host glyph (the host's own icon and color unless `color` is given); null on a stock app. */
export const ForkHostIcon: ForkUi["HostIcon"] | null = isComponent(ui.HostIcon) ? (ui.HostIcon ?? null) : null;

/** A `useHosts()` entry's appearance, or null on a stock app (or a malformed value). */
export function hostAppearanceOf(host: object): PluginHostAppearance | null {
  const appearance = (host as { appearance?: unknown }).appearance;
  if (typeof appearance !== "object" || appearance === null) return null;
  const value = appearance as Partial<PluginHostAppearance>;
  if (typeof value.badgeDisplay !== "string" || typeof value.icon !== "string") return null;
  return appearance as PluginHostAppearance;
}

/** Paseo's mark unread / mark read actions on a workspace handle. */
export interface WorkspaceReadMarks {
  /** Marks the most recently finished agent unread (leaving the open pane first); rejects with the host's error. */
  markUnread(): Promise<void>;
  /** Clears the unread and failed marks. */
  markRead(): Promise<void>;
}

/** A workspace handle's read marks (`paseo.workspaces.ref(ref)`), or null when the app's handle lacks them. */
export function workspaceReadMarks(handle: object): WorkspaceReadMarks | null {
  const value = handle as Partial<Record<keyof WorkspaceReadMarks, unknown>>;
  if (typeof value.markUnread !== "function" || typeof value.markRead !== "function") return null;
  const markUnread = value.markUnread as () => Promise<void>;
  const markRead = value.markRead as () => Promise<void>;
  return { markUnread: () => markUnread.call(handle), markRead: () => markRead.call(handle) };
}

/** Sidebar tokens of the forked app's theme; all optional (undefined on a stock app). */
interface ForkThemeColors {
  readonly surfaceSidebar?: string;
  readonly surfaceSidebarHover?: string;
  readonly surfaceSidebarSelected?: string;
  readonly foregroundExtraMuted?: string;
  readonly statusDotSuccess?: string;
  readonly statusDotWarning?: string;
  readonly statusDotDanger?: string;
  readonly statusDotRunning?: string;
}

/** The view's sidebar colors: the forked app's sidebar tokens, else the documented fallbacks. */
export interface SidebarColors {
  /** The sidebar background. */
  readonly surface: string;
  /** A hovered row's fill: the hover token, or the foreground faintly over the row (opacity below 1). */
  readonly hover: { readonly color: string; readonly opacity: number };
  /** A selected row's fill. */
  readonly selected: string;
  /** Timestamps, counts and separators. */
  readonly tertiary: string;
  /** Status dots per indicator: running (blue), needs input, failed, ready to review (attention). */
  readonly statusDot: {
    readonly running: string;
    readonly needsInput: string;
    readonly failed: string;
    readonly attention: string;
  };
  /** The theme's light or dark scheme, when the app says; null leaves callers to guess. */
  readonly colorScheme: "light" | "dark" | null;
}

/** Paseo's working dot (`statusDotRunning`) per scheme, for apps without the token. */
const RUNNING_DOT = { light: "#268ae0", dark: "#5caaf6" } as const;

/**
 * The theme's light or dark scheme: the app's own when it says, else judged by the base surface's luminance
 * (dark when it cannot be read).
 */
export function themeScheme(theme: PluginTheme): "light" | "dark" {
  const scheme = (theme as { colorScheme?: unknown }).colorScheme;
  if (scheme === "light" || scheme === "dark") return scheme;
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(theme.colors.surface0);
  if (!match) return "dark";
  const [r, g, b] = match.slice(1).map((part) => Number.parseInt(part, 16));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 128 ? "dark" : "light";
}

/** Opacity of the foreground hover fill used without the hover token. */
const HOVER_OVERLAY_OPACITY = 0.06;

const cache = new WeakMap<PluginTheme, SidebarColors>();

/**
 * The one place that reads the forked theme tokens, with the fallbacks Paseo documents: surfaceSidebar →
 * surface0, surfaceSidebarSelected → surface2, foregroundExtraMuted → foregroundMuted, statusDotRunning →
 * Paseo's blue for the scheme (never the accent: working is blue in Paseo's sidebar), other dots → status*. Without surfaceSidebarHover the hover stays the 6% foreground overlay, which
 * reads on every sidebar surface (a solid surface1 can vanish).
 */
export function sidebarColors(theme: PluginTheme): SidebarColors {
  const cached = cache.get(theme);
  if (cached) return cached;
  const colors = theme.colors as PluginTheme["colors"] & ForkThemeColors;
  const scheme = (theme as { colorScheme?: unknown }).colorScheme;
  const value: SidebarColors = {
    surface: colors.surfaceSidebar ?? colors.surface0,
    hover: colors.surfaceSidebarHover
      ? { color: colors.surfaceSidebarHover, opacity: 1 }
      : { color: colors.foreground, opacity: HOVER_OVERLAY_OPACITY },
    selected: colors.surfaceSidebarSelected ?? colors.surface2,
    tertiary: colors.foregroundExtraMuted ?? colors.foregroundMuted,
    statusDot: {
      running: colors.statusDotRunning ?? RUNNING_DOT[themeScheme(theme)],
      needsInput: colors.statusDotWarning ?? colors.statusWarning,
      failed: colors.statusDotDanger ?? colors.statusDanger,
      attention: colors.statusDotSuccess ?? colors.statusSuccess,
    },
    colorScheme: scheme === "light" || scheme === "dark" ? scheme : null,
  };
  cache.set(theme, value);
  return value;
}
