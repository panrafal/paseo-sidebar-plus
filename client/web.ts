import type { PluginTheme } from "@getpaseo/plugin";
import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { Linking, Platform, type View, type ViewStyle } from "react-native";
import type { MenuAnchor } from "./popover-menu";

// This plugin typechecks without the DOM library. Declare only what this module uses.
interface DomElement {
  parentElement: DomElement | null;
}
interface ContainerElement {
  contains(other: unknown): boolean;
}
interface ListenerTarget {
  addEventListener(type: "contextmenu", listener: (event: DomEvent) => void): void;
  removeEventListener(type: "contextmenu", listener: (event: DomEvent) => void): void;
}
const isListenerTarget = (value: unknown): value is ListenerTarget =>
  typeof value === "object" && value !== null && typeof (value as ListenerTarget).addEventListener === "function";
interface MatchableElement {
  matches(selector: string): boolean;
}
interface FocusableElement extends MatchableElement {
  blur(): void;
}
declare const document: { readonly activeElement: unknown };
declare const window: {
  open(url: string, target: string, features: string): unknown;
  getComputedStyle(element: DomElement): { backgroundColor: string };
  addEventListener(type: "click", listener: (event: DomEvent) => void, capture: boolean): void;
  removeEventListener(type: "click", listener: (event: DomEvent) => void, capture: boolean): void;
  addEventListener(type: "keydown", listener: (event: KeyEvent) => void): void;
  removeEventListener(type: "keydown", listener: (event: KeyEvent) => void): void;
  addEventListener(type: "focusin", listener: (event: FocusInEvent) => void, capture: boolean): void;
  removeEventListener(type: "focusin", listener: (event: FocusInEvent) => void, capture: boolean): void;
  addEventListener(type: "pagehide" | "beforeunload", listener: () => void): void;
  removeEventListener(type: "pagehide" | "beforeunload", listener: () => void): void;
  addEventListener(type: "pointerup" | "mouseup" | "pointercancel" | "blur", listener: () => void, capture?: boolean): void;
};
interface FocusInEvent {
  readonly target: unknown;
  stopImmediatePropagation(): void;
}
declare const navigator: { readonly userAgent?: string } | undefined;
interface DomEvent {
  stopPropagation(): void;
  preventDefault(): void;
  /** Pointer position in the viewport (mouse events). */
  clientX?: number;
  clientY?: number;
}
interface KeyEvent {
  key: string;
}

const IS_WEB = Platform.OS === "web";

/**
 * Web: run `onLeave` when the page is about to go (reload, close, navigating away): on `beforeunload`, and on
 * `pagehide` for browsers that skip it, so make it idempotent. It only gets to start work it can hand off at
 * once (a socket send): the page may be gone before a promise settles. Native: a no-op.
 */
export function usePageLeave(onLeave: () => void): void {
  const latest = useRef(onLeave);
  latest.current = onLeave;
  useEffect(() => {
    if (!IS_WEB) return;
    const leave = () => latest.current();
    window.addEventListener("beforeunload", leave);
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("beforeunload", leave);
      window.removeEventListener("pagehide", leave);
    };
  }, []);
}

/** Web: run `onEscape` while `active`, so a popover or tooltip can be dismissed from the keyboard. */
export function useEscapeKey(active: boolean, onEscape: () => void): void {
  useEffect(() => {
    if (!IS_WEB || !active) return;
    const onKey = (event: KeyEvent) => {
      if (event.key === "Escape") onEscape();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, onEscape]);
}

/**
 * Web: while `active`, hides focus moving into the element behind `ref` from listeners further down the page, so an
 * overlay rendered over a host modal (a dropdown in the group editor) can take focus: the host modal traps focus
 * and pulls it back into its own card on every `focusin` outside it, while the overlay's own trap pulls it back,
 * which would never settle. The window's capture listener runs before the host's (on the document). React's
 * `onFocus` inside the element no longer fires, so use it only for overlays that do not need it. Native: a no-op.
 */
export function useShieldFocus(ref: RefObject<View | null>, active: boolean): void {
  useEffect(() => {
    if (!IS_WEB || !active) return;
    const onFocusIn = (event: FocusInEvent) => {
      const node = ref.current as unknown as Partial<ContainerElement> | null;
      const target = event.target as Partial<ContainerElement> | null;
      // Inside the overlay, or the overlay's own focus trap around it (React Native Web's modal focuses that).
      const inside =
        node !== null &&
        typeof node.contains === "function" &&
        (node.contains(target) || (target !== null && typeof target.contains === "function" && target.contains(node)));
      if (inside) event.stopImmediatePropagation();
    };
    window.addEventListener("focusin", onFocusIn, true);
    return () => window.removeEventListener("focusin", onFocusIn, true);
  }, [ref, active]);
}

/**
 * Web: right-clicking the element behind the returned callback ref runs `onOpen` (the item's ⋮ menu) instead
 * of the browser's context menu, with the pointer position as the menu's anchor (a point). React Native has no `onContextMenu` prop, so this listens on the DOM node
 * react-native-web renders for the ref'd view (a `View` or `Pressable`). Native: a no-op ref; touch opens
 * menus by long-press or the ⋮ button. `onOpen` may change every render; the listener stays attached.
 */
export function useContextMenu(onOpen: ((anchor: MenuAnchor | null) => void) | null): (node: View | null) => void {
  const latest = useRef(onOpen);
  latest.current = onOpen;
  const attached = useRef<ListenerTarget | null>(null);
  const listener = useRef((event: DomEvent) => {
    if (!latest.current) return;
    event.preventDefault();
    // A nested item (a row's PR badge) and its row would both open a menu.
    event.stopPropagation();
    const { clientX, clientY } = event;
    latest.current(
      typeof clientX === "number" && typeof clientY === "number" ? { x: clientX, y: clientY, width: 0, height: 0 } : null,
    );
  });
  return useCallback((node: View | null) => {
    if (!IS_WEB) return;
    attached.current?.removeEventListener("contextmenu", listener.current);
    attached.current = isListenerTarget(node) ? node : null;
    attached.current?.addEventListener("contextmenu", listener.current);
  }, []);
}

function matchesFocusVisible(element: MatchableElement): boolean {
  try {
    return element.matches(":focus-visible");
  } catch {
    return true;
  }
}

/**
 * Web: for an overlay (a popover menu) opened with the pointer, drops the focus the overlay hands back to its
 * opener (the row or ⋮ button) when it closes. Otherwise closing with Escape leaves that row focused, and
 * since a key closed it the browser counts the focus as `:focus-visible`: the row keeps its actions revealed
 * and a focus ring until the next click. Openers focused from the keyboard keep their focus.
 * Call it in the overlay's own component; it reads the focused element on the first render, before the overlay
 * takes focus. Native: a no-op.
 */
export function useBlurOpenerOnClose(): void {
  const [opener] = useState(() => {
    if (!IS_WEB) return null;
    const element = document.activeElement;
    if (typeof element !== "object" || element === null) return null;
    const focusable = element as Partial<FocusableElement>;
    if (typeof focusable.blur !== "function" || typeof focusable.matches !== "function") return null;
    return matchesFocusVisible(focusable as FocusableElement) ? null : (focusable as FocusableElement);
  });
  useEffect(
    () => () => {
      if (!opener) return;
      // After the overlay has unmounted and restored focus.
      setTimeout(() => {
        if (document.activeElement === opener) opener.blur();
      }, 0);
    },
    [opener],
  );
}

/**
 * Web: whether a press (a `Pressable`'s `onPress` event, whose `nativeEvent` is the DOM click) was made with the
 * selection modifier held: ⌘ on macOS, Ctrl elsewhere; either is accepted on every system. Native: false.
 */
export function isSelectModifierPress(event: unknown): boolean {
  if (!IS_WEB || typeof event !== "object" || event === null) return false;
  const native = (event as { nativeEvent?: unknown }).nativeEvent;
  const source = (typeof native === "object" && native !== null ? native : event) as { metaKey?: unknown; ctrlKey?: unknown };
  return source.metaKey === true || source.ctrlKey === true;
}

/** Web: the press was a Shift+click (range selection). Native: always false. */
export function isRangeSelectPress(event: unknown): boolean {
  if (!IS_WEB || typeof event !== "object" || event === null) return false;
  const native = (event as { nativeEvent?: unknown }).nativeEvent;
  const source = (typeof native === "object" && native !== null ? native : event) as { shiftKey?: unknown };
  return source.shiftKey === true;
}

/**
 * Web: whether a focus event comes from keyboard navigation (CSS `:focus-visible`) rather than a click, so
 * hover-only actions show for keyboard users without sticking around after a mouse click. Native: false.
 */
export function isFocusVisible(event: unknown): boolean {
  if (!IS_WEB || typeof event !== "object" || event === null) return false;
  const target = (event as { target?: unknown }).target;
  if (typeof target !== "object" || target === null || typeof (target as MatchableElement).matches !== "function") return false;
  try {
    return (target as MatchableElement).matches(":focus-visible");
  } catch {
    // Browsers without :focus-visible: treat focus as keyboard focus.
    return true;
  }
}

/**
 * Whether emoji are drawn with Apple Color Emoji: iOS, and web on Apple systems (the desktop app on macOS, Safari).
 * Its glyphs run about 1.2 font sizes wide and tall, larger than Android's and Linux's Noto Color Emoji.
 */
export const APPLE_EMOJI_FONT =
  Platform.OS === "ios" ||
  (IS_WEB && typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/.test(navigator?.userAgent ?? ""));

export async function openExternal(url: string): Promise<void> {
  if (IS_WEB) {
    window.open(url, "_blank", "noopener,noreferrer");
    return;
  }
  await Linking.openURL(url);
}

/**
 * Web: a mouse or pointer press that started inside the list, held until it is released anywhere. A drag may only
 * start from such a press, so entering the sidebar with the button already held (from a drag elsewhere, a text
 * selection) moves nothing. `begin` records it; the release, even outside the window, clears it. Native: no-op
 * (touch drags arm by long-press).
 */
let pressHeld = false;
let pressListening = false;
export function beginListPress(): void {
  if (!IS_WEB) return;
  pressHeld = true;
  if (pressListening) return;
  pressListening = true;
  const release = () => {
    pressHeld = false;
  };
  window.addEventListener("pointerup", release, true);
  window.addEventListener("mouseup", release, true);
  window.addEventListener("pointercancel", release, true);
  window.addEventListener("blur", release);
}
/** A press began inside the list and is still held (web); always true on native. */
export function isListPressHeld(): boolean {
  return !IS_WEB || pressHeld;
}

/**
 * Web: the browser still fires `click` on the heading after a mouse drag ends, which react-native-web turns into
 * a press (toggling the dropped group or project, or opening the dropped workspace). Swallow that one click.
 */
export function swallowNextClick(): void {
  if (!IS_WEB) return;
  const swallow = (event: DomEvent) => {
    event.stopPropagation();
    event.preventDefault();
    remove();
  };
  const remove = () => {
    window.removeEventListener("click", swallow, true);
    clearTimeout(timer);
  };
  window.addEventListener("click", swallow, true);
  // No click follows when the pointer is released outside the window.
  const timer = setTimeout(remove, 100);
}

const isTransparent = (color: string) => color === "" || color === "transparent" || /^rgba\(.*,\s*0\)$/.test(color);

/**
 * Web: the first opaque background behind `ref` (the host's sidebar surface, which the plugin theme does not
 * expose), so stuck headings cover the rows scrolling under them. Native and unmeasured: `surface0`.
 */
export function useSurfaceBehind(ref: RefObject<View | null>, theme: PluginTheme): string {
  const [color, setColor] = useState(theme.colors.surface0);
  useEffect(() => {
    if (!IS_WEB) return;
    let element = ref.current as unknown as DomElement | null;
    while (element) {
      const background = window.getComputedStyle(element).backgroundColor;
      if (!isTransparent(background)) {
        setColor(background);
        return;
      }
      element = element.parentElement;
    }
    setColor(theme.colors.surface0);
  }, [ref, theme]);
  return color;
}

/**
 * Sticky heading style: pinned at `top` of the scroll view while its block scrolls (CSS sticky).
 * Web and desktop only; React Native's ScrollView cannot pin nested headings, so native stays unpinned.
 */
export function stickyStyle(top: number, background: string, zIndex: number): ViewStyle | undefined {
  if (!IS_WEB) return undefined;
  return { position: "sticky", top, zIndex, backgroundColor: background } as unknown as ViewStyle;
}
