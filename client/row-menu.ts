import { createContext, useCallback, useContext, useEffect, useId, useSyncExternalStore } from "react";

/**
 * Which workspace row instance owns the open ⋮ menu, and rename requests from that menu.
 *
 * Keyed by row instance rather than workspace: in label grouping the same workspace shows in several
 * sections, and only the row the menu opened from keeps its actions revealed and starts editing its title.
 * A store rather than a row prop, so opening a menu re-renders the one row involved, not the whole list.
 */
export class RowMenuStore {
  private owner: string | null = null;
  private readonly listeners = new Set<() => void>();
  private readonly renameHandlers = new Map<string, () => void>();

  getOwner = (): string | null => this.owner;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  setOwner(owner: string | null): void {
    if (owner === this.owner) return;
    this.owner = owner;
    for (const listener of this.listeners) listener();
  }

  onRename(owner: string, handler: () => void): () => void {
    this.renameHandlers.set(owner, handler);
    return () => {
      if (this.renameHandlers.get(owner) === handler) this.renameHandlers.delete(owner);
    };
  }

  /** Starts the inline title editor of the row instance `owner`, if it is still mounted. */
  requestRename(owner: string): void {
    this.renameHandlers.get(owner)?.();
  }
}

export const RowMenuContext = createContext<RowMenuStore | null>(null);

const NO_SUBSCRIBE = () => () => {};

/**
 * A row's menu identity: its instance id, whether the open menu is its own, and its rename handler
 * registration (`onRename`, stable, runs when the menu asks this row to edit its title in place).
 */
export function useRowMenu(onRename: () => void): { id: string; menuOpen: boolean } {
  const store = useContext(RowMenuContext);
  const id = useId();
  // A boolean snapshot: only the rows whose answer changes re-render.
  const isOwner = useCallback(() => store?.getOwner() === id, [store, id]);
  const menuOpen = useSyncExternalStore(store?.subscribe ?? NO_SUBSCRIBE, isOwner, isOwner);
  useEffect(() => store?.onRename(id, onRename), [store, id, onRename]);
  return { id, menuOpen };
}
