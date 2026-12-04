import type { PluginTheme } from "@getpaseo/plugin";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { View } from "react-native";
import { sidebarColors } from "./fork-sdk";
import { isFocusVisible } from "./web";

/** Hover and focus handlers for one part of a row (the row itself, or one of its buttons). */
export interface RevealHandlers {
  onHoverIn(): void;
  onHoverOut(): void;
  onFocus(event: unknown): void;
  onBlur(): void;
}

export interface HoverReveal {
  /** The pointer is over the row or one of its parts, or one of them has keyboard focus. */
  readonly revealed: boolean;
  /** Handlers for a part, keyed by a name unique within the row. */
  handlers(part: string): RevealHandlers;
  /** Drops a part's state; a part calls it when it unmounts, since it gets no hover-out then. */
  clear(part: string): void;
}

const EMPTY: ReadonlySet<string> = new Set();

/**
 * Hover state for a row or heading whose actions show on hover, as in Paseo's sidebar.
 *
 * react-native-web's Pressable fires the row's hover-out when the pointer moves onto a nested Pressable
 * (and hover-in again when it comes back), so each part reports its own hover and the row counts as
 * hovered while any part is. Keyboard focus (`:focus-visible` only, so a click does not leave the actions
 * showing) reveals too.
 *
 * `held` keeps it revealed regardless (its menu is open): the popover covers the row, so the pointer leaving
 * for the menu must not hide the button the menu hangs from. Hover state itself keeps tracking underneath, so
 * nothing sticks once the menu closes.
 *
 * Turning a part off waits for the next tick: moving from the row onto a button (hover, or Tab from the row to
 * its first button) ends one part before the next begins, and in between the buttons would unmount, flicker,
 * or lose the focus that is moving to them.
 */
export function useHoverReveal(held = false): HoverReveal {
  const [active, setActive] = useState<ReadonlySet<string>>(EMPTY);
  const pending = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const timers = pending.current;
    return () => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, []);
  const set = useCallback((key: string, on: boolean) => {
    const apply = () =>
      setActive((current) => {
        if (current.has(key) === on) return current;
        const next = new Set(current);
        if (on) next.add(key);
        else next.delete(key);
        return next;
      });
    const timer = pending.current.get(key);
    if (timer !== undefined) {
      clearTimeout(timer);
      pending.current.delete(key);
    }
    if (on) apply();
    else
      pending.current.set(
        key,
        setTimeout(() => {
          pending.current.delete(key);
          apply();
        }, 0),
      );
  }, []);
  const handlers = useCallback(
    (part: string): RevealHandlers => ({
      onHoverIn: () => set(`hover:${part}`, true),
      onHoverOut: () => set(`hover:${part}`, false),
      onFocus: (event) => set(`focus:${part}`, isFocusVisible(event)),
      onBlur: () => set(`focus:${part}`, false),
    }),
    [set],
  );
  const clear = useCallback(
    (part: string) => {
      set(`hover:${part}`, false);
      set(`focus:${part}`, false);
    },
    [set],
  );
  const revealed = held || active.size > 0;
  return useMemo(() => ({ revealed, handlers, clear }), [revealed, handlers, clear]);
}

/**
 * The reveal state of the row around a nested pressable that renders elsewhere (a field such as the PR
 * badge): it reports its hover there too, or hovering it would end the row's hover. Null outside a row and
 * on touch layouts.
 */
export const RowRevealContext = createContext<HoverReveal | null>(null);

/** Handlers that keep the surrounding row revealed while this nested part is hovered or focused. */
export function useRowRevealPart(part: string): RevealHandlers | null {
  const reveal = useContext(RowRevealContext);
  useClearOnUnmount(reveal ?? undefined, part);
  return reveal ? reveal.handlers(part) : null;
}

/** Clears a part's reveal state when it unmounts (a hidden button gets no hover-out or blur). */
export function useClearOnUnmount(reveal: HoverReveal | undefined, part: string): void {
  const clear = reveal?.clear;
  useEffect(() => () => clear?.(part), [clear, part]);
}

/**
 * Hover fill for a row or heading: the app's sidebar hover color when its theme has one (forked app), else the
 * foreground color at low opacity over whatever is behind, so it reads on every theme (a solid `surface1`
 * vanishes where the host sidebar is itself `surface1` or `surface2`). See `sidebarColors`. The active row keeps
 * its selected fill and draws no fill.
 *
 * The fill sits below its siblings (`zIndex: -1`). On web an absolutely positioned view paints above every
 * sibling that is not positioned itself, whatever their order: a bare Lucide icon is a static `<svg>`, so a
 * heading's chevron and icons vanished under the fill while hovered (the title, a positioned text view, did
 * not). Below its siblings it stays above the heading's own background, inside the heading's stacking context.
 */
export function HoverFill({
  visible,
  top = 0,
  theme,
}: {
  visible: boolean;
  /** Leaves the top of the box unfilled: a heading's extra space above, so the fill hugs its line. */
  top?: number;
  theme: PluginTheme;
}) {
  if (!visible) return null;
  const hover = sidebarColors(theme).hover;
  return (
    <View
      pointerEvents="none"
      style={{
        position: "absolute",
        zIndex: -1,
        top,
        right: 0,
        bottom: 0,
        left: 0,
        backgroundColor: hover.color,
        opacity: hover.opacity,
      }}
    />
  );
}
