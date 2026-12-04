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
