import type { PluginTheme } from "@getpaseo/plugin";
import { type WorkspaceRef, usePaseo } from "@getpaseo/plugin/client";
import { Icon, useToast } from "@getpaseo/plugin/client/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Animated, AppState, Easing, Platform, Pressable, Text, View } from "react-native";
import { themeScheme } from "./fork-sdk";
import { useT } from "./i18n";
import { usePageLeave } from "./web";

/** How long the undo bar offers to take an archive back, as Paseo's archived toast does (about). */
export const UNDO_WINDOW_MS = 5000;

/**
 * How long an archive the host accepted keeps its rows hidden while the host's workspace list catches up. Past
 * it the rows show whatever the host still lists.
 */
const SETTLE_MS = 60_000;

/** One workspace waiting out its undo window before it is archived. */
export interface PendingArchive {
  readonly id: number;
  readonly key: string;
  readonly title: string;
  readonly reference: WorkspaceRef;
  /** When the window opened and when it closes (epoch ms). */
  readonly start: number;
  readonly deadline: number;
}

export interface ArchiveUndo {
  /** Workspaces the list leaves out: waiting out their window, or archived and not yet gone from the host's list. */
  readonly hidden: ReadonlySet<string>;
  /** Archives waiting out their window, oldest first. */
  readonly pending: readonly PendingArchive[];
  /** Hides the workspace now and archives it when its window closes. A workspace already on its way is ignored. */
  archiveLater(reference: WorkspaceRef, title: string): void;
  /** Takes every pending archive back: nothing was sent to the host, so the rows just show again. */
  undo(): void;
  /** Archives every pending workspace now (the bar's ✕, a sheet that lists workspaces opening). */
  commitAll(): void;
  /** Stops hiding archived workspaces the host no longer lists (`refs`: every workspace the host lists). */
  prune(refs: ReadonlyMap<string, WorkspaceRef>): void;
}

interface Entry {
  readonly archive: PendingArchive;
  readonly timer: ReturnType<typeof setTimeout>;
}

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * Archive with an undo window, inside the plugin. Paseo's own sidebar hides an archived row at once and offers
 * Undo on a toast, undoing on the host; a plugin's workspace handle has no undo, so here the archive itself waits:
 * the row hides at once, `archive()` is called when the window closes (or the bar's ✕ is pressed), and Undo just
 * shows the row again, nothing having reached the host.
 *
 * Pending archives are never dropped: they are sent when the view unmounts (another sidebar view, a plugin
 * reload), when the page is about to go (web), and when the app goes to the background (native). A crash or a
 * killed tab still loses them: the workspace then simply stays unarchived.
 */
export function useArchiveUndo(): ArchiveUndo {
  const paseo = usePaseo();
  const toast = useToast();
  const t = useT();
  /** Read by the timers and the unmount commit, which outlive the render that set them up. */
  const host = useRef({ paseo, toast, t });
  host.current = { paseo, toast, t };
  const entries = useRef(new Map<number, Entry>());
  const nextId = useRef(1);
  const [pending, setPending] = useState<readonly PendingArchive[]>([]);
  /** Archives sent to the host: in flight, or accepted and waiting for the host's list to drop the workspace. */
  const [sent, setSent] = useState<ReadonlyMap<string, "sending" | "archived">>(() => new Map());
  const sentRef = useRef(sent);
  sentRef.current = sent;

  const sync = useCallback(() => setPending([...entries.current.values()].map((entry) => entry.archive)), []);
  const updateSent = useCallback((key: string, state: "sending" | "archived" | null) => {
    setSent((current) => {
      if (state === null ? !current.has(key) : current.get(key) === state) return current;
      const next = new Map(current);
      if (state === null) next.delete(key);
      else next.set(key, state);
      return next;
    });
  }, []);

  const commit = useCallback(
    (ids: readonly number[] | null) => {
      const chosen = [...entries.current.values()].filter((entry) => ids === null || ids.includes(entry.archive.id));
      if (chosen.length === 0) return;
      for (const entry of chosen) {
        clearTimeout(entry.timer);
        entries.current.delete(entry.archive.id);
      }
      sync();
      for (const { archive } of chosen) {
        updateSent(archive.key, "sending");
        let request: Promise<unknown>;
        try {
          // Started synchronously, so a page that is going still gets to send it.
          request = Promise.resolve(host.current.paseo.workspaces.ref(archive.reference).archive());
        } catch (failure) {
          request = Promise.reject(failure);
        }
        request.then(
          () => {
            updateSent(archive.key, "archived");
            setTimeout(() => updateSent(archive.key, null), SETTLE_MS);
          },
          (failure: unknown) => {
            // The row shows again, and the toast says why.
            updateSent(archive.key, null);
            const { toast: toasts, t: translate } = host.current;
            toasts.error(translate("archiveUndo.failed", { name: archive.title, message: errorText(failure) }));
          },
        );
      }
    },
    [sync, updateSent],
  );

  const archiveLater = useCallback(
    (reference: WorkspaceRef, title: string) => {
      const key = reference.key;
      if (sentRef.current.has(key) || [...entries.current.values()].some((entry) => entry.archive.key === key)) return;
      const id = nextId.current++;
      const start = Date.now();
      const archive: PendingArchive = { id, key, title, reference, start, deadline: start + UNDO_WINDOW_MS };
      entries.current.set(id, { archive, timer: setTimeout(() => commit([id]), UNDO_WINDOW_MS) });
      sync();
    },
    [commit, sync],
  );

  const undo = useCallback(() => {
    for (const entry of entries.current.values()) clearTimeout(entry.timer);
    entries.current.clear();
    sync();
  }, [sync]);

  const commitAll = useCallback(() => commit(null), [commit]);

  const prune = useCallback((refs: ReadonlyMap<string, WorkspaceRef>) => {
    setSent((current) => {
      const gone = [...current].filter(([key, state]) => state === "archived" && !refs.has(key));
      if (gone.length === 0) return current;
      const next = new Map(current);
      for (const [key] of gone) next.delete(key);
      return next;
    });
  }, []);

  // Never drop a pending archive: send it when the view goes away, the page is about to, or the app leaves the
  // foreground (native; on web AppState follows tab visibility, which a tab switch changes too).
  useEffect(() => () => commit(null), [commit]);
  usePageLeave(commitAll);
  useEffect(() => {
    if (Platform.OS === "web") return;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "background") commit(null);
    });
    return () => subscription.remove();
  }, [commit]);

  const hidden = useMemo(() => new Set([...pending.map((archive) => archive.key), ...sent.keys()]), [pending, sent]);
  return useMemo(
    () => ({ hidden, pending, archiveLater, undo, commitAll, prune }),
    [hidden, pending, archiveLater, undo, commitAll, prune],
  );
}

/** Gap between the bar and the bottom of the view (the jump pills' own gap). */
export const UNDO_BAR_BOTTOM = 8;
/** Space between the bar and the jump pills stacked above it. */
export const UNDO_BAR_GAP = 8;

/**
 * The undo bar at the bottom of the list, styled like Paseo's toast (raised surface, border, rounded, shadow):
 * "Archived <title>" (or how many), Undo, a ✕ that archives now, and a line running down to the moment the
 * newest archive goes to the host. Undo takes back every pending archive. Announced to screen readers; Escape
 * does not undo. Reports its height (0 when hidden) so the pills and the list's bottom padding make room.
 */
export function UndoArchiveBar({
  archives,
  theme,
  fontSize,
  lineHeight,
  onHeight,
}: {
  archives: ArchiveUndo;
  theme: PluginTheme;
  fontSize: number;
  lineHeight: number;
  onHeight(height: number): void;
}) {
  const t = useT();
  const latest = archives.pending[archives.pending.length - 1];
  const count = archives.pending.length;
  useEffect(() => {
    if (!latest) onHeight(0);
  }, [latest, onHeight]);
  if (!latest) return null;
  const dark = themeScheme(theme) === "dark";
  const message = count === 1 ? t("archiveUndo.archived", { name: latest.title }) : t("archiveUndo.archivedCount", { count });
  return (
    <View
      pointerEvents="box-none"
      onLayout={(event) => onHeight(event.nativeEvent.layout.height)}
      style={{ position: "absolute", left: 8, right: 8, bottom: UNDO_BAR_BOTTOM, alignItems: "center", zIndex: 3 }}
    >
      <View
        accessibilityRole="alert"
        accessibilityLiveRegion="polite"
        style={{
          width: "100%",
          maxWidth: 420,
          flexDirection: "row",
          alignItems: "center",
          gap: 4,
          paddingVertical: 4,
          paddingLeft: 12,
          paddingRight: 4,
          borderRadius: 12,
          borderWidth: 1,
          borderColor: theme.colors.border,
          backgroundColor: theme.colors.surface1,
          overflow: "hidden",
          shadowColor: "#000000",
          shadowOpacity: dark ? 0.35 : 0.12,
          shadowRadius: 10,
          shadowOffset: { width: 0, height: 4 },
          elevation: 6,
        }}
      >
        <Text numberOfLines={1} style={{ flex: 1, color: theme.colors.foreground, fontSize, lineHeight }}>
          {message}
        </Text>
        <BarButton
          label={t("archiveUndo.undo")}
          accessibilityLabel={t("archiveUndo.undoA11y")}
          onPress={archives.undo}
          theme={theme}
          fontSize={fontSize}
          lineHeight={lineHeight}
        />
        <BarButton
          icon="X"
          accessibilityLabel={t("archiveUndo.archiveNow")}
          onPress={archives.commitAll}
          theme={theme}
          fontSize={fontSize}
          lineHeight={lineHeight}
        />
        <Countdown key={latest.id} archive={latest} color={theme.colors.foregroundMuted} />
      </View>
    </View>
  );
}

/** A thin line along the bar's bottom edge, shrinking until the newest archive is sent. */
function Countdown({ archive, color }: { archive: PendingArchive; color: string }) {
  const [progress] = useState(() => {
    const span = archive.deadline - archive.start;
    return new Animated.Value(span > 0 ? Math.max(0, (archive.deadline - Date.now()) / span) : 0);
  });
  useEffect(() => {
    const animation = Animated.timing(progress, {
      toValue: 0,
      duration: Math.max(0, archive.deadline - Date.now()),
      easing: Easing.linear,
      useNativeDriver: false,
    });
    animation.start();
    return () => animation.stop();
  }, [archive, progress]);
  return (
    <Animated.View
      pointerEvents="none"
      style={{
        position: "absolute",
        left: 0,
        bottom: 0,
        height: 2,
        opacity: 0.45,
        backgroundColor: color,
        width: progress.interpolate({ inputRange: [0, 1], outputRange: ["0%", "100%"] }),
      }}
    />
  );
}

function BarButton({
  label,
  icon,
  accessibilityLabel,
  onPress,
  theme,
  fontSize,
  lineHeight,
}: {
  label?: string;
  icon?: string;
  accessibilityLabel: string;
  onPress(): void;
  theme: PluginTheme;
  fontSize: number;
  lineHeight: number;
}) {
  const [hovered, setHovered] = useState(false);
  const color = label ? theme.colors.accent : hovered ? theme.colors.foreground : theme.colors.foregroundMuted;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      hitSlop={4}
      style={({ pressed }) => ({
        minHeight: 28,
        minWidth: 28,
        paddingHorizontal: label ? 10 : 6,
        borderRadius: 8,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: hovered || pressed ? theme.colors.surface2 : "transparent",
        opacity: pressed ? 0.8 : 1,
      })}
    >
      {label ? (
        <Text style={{ color, fontSize, lineHeight, fontWeight: "600" }}>{label}</Text>
      ) : icon ? (
        <Icon name={icon} color={color} size={fontSize + 2} />
      ) : null}
    </Pressable>
  );
}
