import { useRef } from "react";

/** Most time between the two clicks of a double click. */
export const DOUBLE_PRESS_MS = 300;

/**
 * Press handler that tells a single click from a double click without delaying the single one: the first
 * click runs `single` right away, and a second click within `DOUBLE_PRESS_MS` runs `double` instead.
 * The caller undoes the first click in `double` when it should not stick (a heading toggled by it).
 * `double` null: every click is a single click.
 */
export function useDoublePress(single: () => void, double: (() => void) | null): () => void {
  const last = useRef(0);
  return () => {
    const now = Date.now();
    if (double && now - last.current < DOUBLE_PRESS_MS) {
      // A third click starts over rather than counting as another double click.
      last.current = 0;
      double();
      return;
    }
    last.current = now;
    single();
  };
}
