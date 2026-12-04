import type { PluginTheme } from "@getpaseo/plugin";
import { type ReactNode, useMemo, useRef, useState } from "react";
import {
  Animated,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  PanResponder,
  type PanResponderGestureState,
  Platform,
  type ScrollView,
  View,
  type ViewStyle,
} from "react-native";
import { swallowNextClick } from "./web";

// This plugin typechecks without the DOM library. Declare only what this module uses.
interface DomNode {
  isConnected: boolean;
  offsetHeight: number;
  parentElement: DomNode | null;
  getBoundingClientRect(): { top: number };
}
const isDomNode = (value: unknown): value is DomNode =>
  typeof value === "object" && value !== null && typeof (value as DomNode).getBoundingClientRect === "function";

/**
 * What is being dragged: a group (reorder), a subgroup (reorder among its parent's subgroups), a project
 * (reorder within its group, subgroup, or ungrouped, or move to another group or subgroup), or a workspace
 * row (reorder among its siblings when its container keeps a manual order; in project groupings, move into a
 * group or subgroup, or back to its project).
 * A project's `groupId` is the group or subgroup the project sits in directly.
 */
export type DragItem =
  | { kind: "group"; id: string }
  | { kind: "subgroup"; id: string; parentId: string }
  | { kind: "project"; key: string; groupId: string | null }
  | RowDragItem;

/** A workspace row being dragged. Elements are layout ids (see `useDragController`). */
export interface RowDragItem {
  readonly kind: "row";
  readonly rowId: string;
  /** Workspace key. */
  readonly key: string;
  readonly containerId: string;
  /** Element whose registered rows are this row's siblings (its container's rows block, or its parent's children block). */
  readonly scope: string;
  /** Element of the row's container (a project block, a group's rows block, the Pinned rows). */
  readonly container: string;
  /** The row can be reordered among its siblings. */
  readonly reorder: boolean;
  /** The row can move into groups (project groupings, rows outside Pinned). */
  readonly movable: boolean;
  /** The group whose own rows hold the row; null when it sits elsewhere (its project, Pinned). */
  readonly groupId: string | null;
  /** Element of its project's block while the row is placed in a group: dropping there sends it back. */
  readonly home: string | null;
}

/**
 * Where a drop lands: a new index for a group, subgroup, project within its group (or ungrouped), or row
 * among its siblings; a destination group or subgroup (null: ungrouped) for a project or row; or, for a row
 * placed in a group, its own project ("home").
 */
export type DropTarget =
  | { kind: "position"; index: number }
  | { kind: "group"; groupId: string | null }
  | { kind: "home" };

interface Span {
  y: number;
  height: number;
}

interface Session {
  item: DragItem;
  startScroll: number;
  startPointer: number;
  /** How far a stuck (sticky) heading sat below its layout slot when the drag started. */
  stuck: number;
  dy: number;
  target: DropTarget | null;
  timer: ReturnType<typeof setInterval>;
}

const IS_WEB = Platform.OS === "web";
/** Web: pointer travel that turns a press into a drag. */
const MOVE_THRESHOLD = 4;
/** Touch: hold time that arms a drag. */
export const DRAG_LONG_PRESS_MS = 350;
/** Auto-scroll band at the viewport edges, and top speed per tick. */
const EDGE = 48;
const MAX_SPEED = 14;

/**
 * Layout element ids. Every element registers its offset inside its parent element (null: the list content),
 * so its position in content coordinates is the sum along its parent chain. An element's parent must be its
 * direct parent view: react-native(-web) reports `onLayout` against it.
 */
export const element = {
  group: (id: string) => `group:${id}`,
  /** A group's body (subgroups and projects), inside `group`. */
  groupBody: (id: string) => `body:${id}`,
  /** A subgroup, inside its parent's `groupBody`. */
  subgroup: (id: string) => `subgroup:${id}`,
  /** A subgroup's body, inside `subgroup`. */
  subgroupBody: (id: string) => `subgroupBody:${id}`,
  /** A project block (heading and rows), inside a group or subgroup body, or `ungrouped`. */
  project: (key: string) => `project:${key}`,
  ungrouped: "ungrouped",
  pinnedSection: "pinnedSection",
  /** The Pinned rows block, inside `pinnedSection`. */
  pinnedList: "pinnedList",
  /** A group's (or subgroup's) own rows, inside its `groupBody` or `subgroupBody`. */
  groupRows: (groupId: string) => `rows:${groupId}`,
  /** The rows a group includes automatically, inside its `groupBody` or `subgroupBody` (after `groupRows`). */
  autoRows: (groupId: string) => `auto:${groupId}`,
  /**
   * A virtual group's rows (by its container id), inside its block, which registers as a `row` (the token's row
   * id) among the plain rows of `autoRows`.
   */
  virtualRows: (containerId: string) => `vgRows:${containerId}`,
  /**
   * A row block (the row, and its children's block when they show), inside its container's rows block (a
   * project block, `groupRows`, `autoRows`, `pinnedList`) or its parent's `children` block.
   */
  row: (rowId: string) => `row:${rowId}`,
  /** A parent row's children block, inside its `row` block. */
  children: (rowId: string) => `kids:${rowId}`,
};

const CHILDREN_PREFIX = element.children("");
/** The element is a parent row's children block (a child row's `RowDragItem.scope`). */
const isChildrenBlock = (id: string) => id.startsWith(CHILDREN_PREFIX);

const itemElement = (item: DragItem): string =>
  item.kind === "group"
    ? element.group(item.id)
    : item.kind === "subgroup"
      ? element.subgroup(item.id)
      : item.kind === "project"
        ? element.project(item.key)
        : element.row(item.rowId);
const itemKey = itemElement;
const sameTarget = (a: DropTarget | null, b: DropTarget | null) =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.kind === b.kind &&
    (a.kind === "position"
      ? a.index === (b as typeof a).index
      : a.kind === "group"
        ? a.groupId === (b as typeof a).groupId
        : true));

/**
 * Drag state for the sidebar list. Positions come from `onLayout` (offsets inside each element's parent,
 * see `element`), so the pointer is tracked as start position + drag distance + scroll since start.
 */
export function useDragController({
  groupIds,
  subgroupIds,
  parentOf,
  projectKeys,
  rowIds,
  onDrop,
}: {
  /** Top-level group ids in display order. */
  groupIds: string[];
  /** Subgroup ids of a top-level group as rendered, in display order (empty while the group is collapsed). */
  subgroupIds(groupId: string): string[];
  /** The parent group id of a subgroup; null for a top-level group. */
  parentOf(groupId: string): string | null;
  /** Project keys directly in a group or subgroup (null: ungrouped) in display order. */
  projectKeys(groupId: string | null): string[];
  /** Row ids rendered in a rows block (`RowDragItem.scope`), in display order. */
  rowIds(scope: string): readonly string[];
  onDrop(item: DragItem, target: DropTarget): void;
}) {
  const scrollRef = useRef<ScrollView>(null);
  const translate = useRef(new Animated.Value(0)).current;
  const [dragging, setDragging] = useState<DragItem | null>(null);
  const [armed, setArmed] = useState(false);
  const [target, setTarget] = useState<DropTarget | null>(null);
  const live = useRef({ groupIds, subgroupIds, parentOf, projectKeys, rowIds, onDrop });
  live.current = { groupIds, subgroupIds, parentOf, projectKeys, rowIds, onDrop };
  const session = useRef<Session | null>(null);
  const armedRef = useRef(false);
  const layout = useRef({
    /** Offset and height of each element inside its parent element. */
    spans: new Map<string, Span>(),
    /** Parent element of each element; null: the list content. */
    parents: new Map<string, string | null>(),
    /** Handle (heading) height per item key. */
    headers: new Map<string, number>(),
    viewport: 0,
    content: 0,
    scrollY: 0,
  }).current;
  /**
   * Web: react-native-web fires `onLayout` only when an element resizes (ResizeObserver), not when it moves,
   * so offsets go stale after a reorder, a collapse, or a change above. Each element's node is kept to
   * re-measure all offsets when a drag starts.
   */
  const nodes = useRef(new Map<string, { node: DomNode; apply(y: number, height: number): void }>()).current;

  return useMemo(() => {
    /** Applies a layout event and, on web, keeps the node for `remeasure`. */
    const track = (key: string, event: LayoutChangeEvent, apply: (y: number, height: number) => void) => {
      const { y, height } = event.nativeEvent.layout;
      apply(y, height);
      const node = (event.nativeEvent as unknown as { target?: unknown }).target;
      if (IS_WEB && isDomNode(node)) nodes.set(key, { node, apply });
    };

    /** Web: measures every tracked element against its parent node, as react-native-web's `onLayout` does. */
    const remeasure = () => {
      if (!IS_WEB) return;
      for (const [key, { node, apply }] of nodes) {
        const parent = node.parentElement;
        if (!node.isConnected || !parent) {
          nodes.delete(key);
          continue;
        }
        apply(node.getBoundingClientRect().top - parent.getBoundingClientRect().top, node.offsetHeight);
      }
    };

    /** An element's top in content coordinates. */
    const topOf = (id: string): number => {
      let top = 0;
      let current: string | null | undefined = id;
      const seen = new Set<string>();
      while (current && !seen.has(current)) {
        seen.add(current);
        top += layout.spans.get(current)?.y ?? 0;
        current = layout.parents.get(current);
      }
      return top;
    };

    /** An element's bounds in content coordinates; null until it has reported layout. */
    const boundsOf = (id: string): Span | null => {
      const span = layout.spans.get(id);
      return span ? { y: topOf(id), height: span.height } : null;
    };

    const register = (id: string, parent: string | null) => {
      layout.parents.set(id, parent);
      return (event: LayoutChangeEvent) => {
        layout.parents.set(id, parent);
        track(id, event, (y, height) => layout.spans.set(id, { y, height }));
      };
    };

    /** Top of the body holding a group's or subgroup's direct projects, in content coordinates. */
    const containerElement = (groupId: string | null): string =>
      groupId === null
        ? element.ungrouped
        : live.current.parentOf(groupId)
          ? element.subgroupBody(groupId)
          : element.groupBody(groupId);

    /**
     * Ungrouped drop zone. When no ungrouped project is rendered, the bottom of the last group is
     * still a valid place to drop a project to ungroup it; a small band there keeps that target
     * reachable instead of leaving a gap where no drop is detected at all.
     */
    const ungroupedBounds = (): Span | null => {
      const ungrouped = layout.spans.get(element.ungrouped);
      if (ungrouped && ungrouped.height > 0) return ungrouped;
      const ids = live.current.groupIds;
      const last = ids.length > 0 ? boundsOf(element.group(ids[ids.length - 1])) : null;
      return last ? { y: last.y + last.height, height: 64 } : null;
    };

    /** Index among `keys` (element ids, `self` excluded) whose midpoints lie above the pointer. */
    const indexAt = (ids: readonly string[], self: string, pointer: number): number =>
      ids.filter((id) => {
        if (id === self) return false;
        const bounds = boundsOf(id);
        return bounds ? bounds.y + bounds.height / 2 < pointer : false;
      }).length;

    const position = (ids: readonly string[], self: string, pointer: number): DropTarget | null => {
      const index = indexAt(ids, self, pointer);
      return index === ids.indexOf(self) ? null : { kind: "position", index };
    };

    const inside = (id: string, pointer: number): boolean => {
      const bounds = boundsOf(id);
      return bounds !== null && pointer >= bounds.y && pointer < bounds.y + bounds.height;
    };

    /**
     * A row: reorder among its siblings while over them (manual order); otherwise, for a movable row, back to
     * its project over the project block, or into the group or subgroup under the pointer.
     */
    const rowTarget = (item: RowDragItem, pointer: number): DropTarget | null => {
      // A child reorders among its siblings while over its parent's block (the parent row and the children):
      // above the first sibling (over the parent row) it goes first. Elsewhere in its container the drop
      // cancels rather than landing among rows of another level.
      const zone = isChildrenBlock(item.scope) ? (layout.parents.get(item.scope) ?? item.scope) : item.scope;
      if (item.reorder && (!item.movable || inside(zone, pointer)))
        return position(live.current.rowIds(item.scope).map(element.row), element.row(item.rowId), pointer);
      if (!item.movable || inside(item.container, pointer)) return null;
      if (item.home && inside(item.home, pointer)) return { kind: "home" };
      let destination: string | null = null;
      for (const id of live.current.groupIds) {
        if (!inside(element.group(id), pointer)) continue;
        destination = id;
        for (const subgroupId of live.current.subgroupIds(id))
          if (inside(element.subgroup(subgroupId), pointer)) destination = subgroupId;
      }
      return destination === null || destination === item.groupId ? null : { kind: "group", groupId: destination };
    };

    const computeTarget = (item: DragItem, pointer: number): DropTarget | null => {
      if (item.kind === "row") return rowTarget(item, pointer);
      if (item.kind === "subgroup") {
        // Only among the parent's subgroups: moving to another group stays in the menu.
        return position(live.current.subgroupIds(item.parentId).map(element.subgroup), element.subgroup(item.id), pointer);
      }
      const ids = live.current.groupIds;
      if (item.kind === "group") return position(ids.map(element.group), element.group(item.id), pointer);
      // Nearest zone wins. Keying only on "pointer inside a group span" leaves dead gaps between
      // groups, above the first group, and in the ungrouped area, where a drop silently does nothing.
      const zones: { id: string | null; span: Span }[] = [];
      for (const id of ids) {
        const span = boundsOf(element.group(id));
        if (span) zones.push({ id, span });
      }
      const ungrouped = ungroupedBounds();
      if (ungrouped) zones.push({ id: null, span: ungrouped });
      if (zones.length === 0) return null;
      const distance = (span: Span) =>
        pointer < span.y ? span.y - pointer : pointer > span.y + span.height ? pointer - span.y - span.height : 0;
      let nearest = zones[0];
      let nearestDistance = distance(nearest.span);
      for (const zone of zones) {
        const candidate = distance(zone.span);
        if (candidate < nearestDistance) {
          nearest = zone;
          nearestDistance = candidate;
        }
      }
      let destination: string | null = nearest.id;
      if (destination !== null) {
        // Over one of the group's subgroups (heading or body): that subgroup is the destination.
        for (const id of live.current.subgroupIds(destination)) {
          const span = boundsOf(element.subgroup(id));
          if (span && pointer >= span.y && pointer < span.y + span.height) destination = id;
        }
      }
      if (destination === item.groupId) {
        // Within its own group (or ungrouped): reorder among the sibling projects.
        return position(live.current.projectKeys(item.groupId).map(element.project), element.project(item.key), pointer);
      }
      return { kind: "group", groupId: destination };
    };

    const update = () => {
      const s = session.current;
      if (!s) return;
      const delta = layout.scrollY - s.startScroll;
      translate.setValue(s.stuck + s.dy + delta);
      const next = computeTarget(s.item, s.startPointer + s.dy + delta);
      if (!sameTarget(next, s.target)) {
        s.target = next;
        setTarget(next);
      }
    };

    const autoScroll = () => {
      const s = session.current;
      if (!s || layout.viewport <= 0) return;
      // Pointer in viewport coordinates: content position minus scroll offset.
      const pointer = s.startPointer + s.dy - s.startScroll;
      let speed = 0;
      if (pointer < EDGE) speed = -MAX_SPEED * Math.min(1, (EDGE - pointer) / EDGE);
      else if (pointer > layout.viewport - EDGE)
        speed = MAX_SPEED * Math.min(1, (pointer - (layout.viewport - EDGE)) / EDGE);
      if (speed === 0) return;
      const max = Math.max(0, layout.content - layout.viewport);
      const next = Math.min(max, Math.max(0, layout.scrollY + speed));
      if (next === layout.scrollY) return;
      layout.scrollY = next;
      scrollRef.current?.scrollTo({ y: next, animated: false });
      update();
    };

    const start = (item: DragItem, pageY?: number) => {
      if (session.current) return;
      remeasure();
      const key = itemKey(item);
      const header = layout.headers.get(key) ?? 24;
      // Where inside the heading the pointer was actually grabbed. Assuming the middle of the
      // heading offset every drop target by up to half a heading (a whole row on touch), so a drag
      // that looked centered on a boundary landed on the wrong side of it.
      let grab = header / 2;
      const rect = nodes.get(`header:${key}`)?.node.getBoundingClientRect();
      if (rect && typeof pageY === "number" && Number.isFinite(pageY)) {
        grab = Math.min(Math.max(pageY - rect.top, 0), header);
      }
      // Web: a stuck group or project heading sits below its layout slot (the top of its block), so the
      // grab point is measured from where it shows, not from the block top. The drag turns sticking off, so
      // the lifted block starts shifted by the same amount to stay under the pointer.
      let stuck = 0;
      const block = item.kind === "group" || item.kind === "project" ? nodes.get(key)?.node.getBoundingClientRect() : undefined;
      if (rect && block) stuck = Math.max(0, rect.top - block.top);
      session.current = {
        item,
        startScroll: layout.scrollY,
        startPointer: topOf(itemElement(item)) + stuck + grab,
        stuck,
        dy: 0,
        target: null,
        timer: setInterval(autoScroll, 16),
      };
      translate.setValue(stuck);
      setTarget(null);
      setDragging(item);
    };

    const end = (commit: boolean) => {
      const s = session.current;
      armedRef.current = false;
      setArmed(false);
      if (!s) return;
      clearInterval(s.timer);
      session.current = null;
      swallowNextClick();
      translate.setValue(0);
      setDragging(null);
      setTarget(null);
      if (commit && s.target) live.current.onDrop(s.item, s.target);
    };

    /** Elements holding the dragged one: each must stack above its siblings while the drag runs. */
    const raisedElements = new Set<string>();
    if (dragging) {
      let current = layout.parents.get(itemElement(dragging));
      while (current && !raisedElements.has(current)) {
        raisedElements.add(current);
        current = layout.parents.get(current);
      }
    }

    /** Top of the insertion line before sibling `index` (the dragged one excluded), in content coordinates. */
    const insertionY = (ids: readonly string[], self: string, index: number): number | null => {
      const others = ids.filter((id) => id !== self);
      const before = others[index] === undefined ? null : boundsOf(others[index]);
      if (before) return before.y;
      const last = others.length > 0 ? boundsOf(others[others.length - 1]) : null;
      return last ? last.y + last.height : null;
    };

    return {
      scrollRef,
      translate,
      dragging,
      target,
      /** Lock scrolling while a touch drag is armed or running. */
      locked: armed || dragging !== null,
      canStart(gesture: PanResponderGestureState): boolean {
        if (session.current) return false;
        if (IS_WEB) return Math.abs(gesture.dy) > MOVE_THRESHOLD || Math.abs(gesture.dx) > MOVE_THRESHOLD;
        return armedRef.current;
      },
      arm() {
        armedRef.current = true;
        setArmed(true);
      },
      disarm() {
        if (session.current) return;
        armedRef.current = false;
        setArmed(false);
      },
      start,
      move(dy: number) {
        if (!session.current) return;
        session.current.dy = dy;
        update();
      },
      end,
      isDragging(item: DragItem): boolean {
        return dragging !== null && itemKey(dragging) === itemKey(item);
      },
      /** The element holds the dragged item (directly or further down): it stacks above its siblings. */
      raised(id: string): boolean {
        return raisedElements.has(id);
      },
      /** Registers an element's layout; `parent` is the element it sits in directly (null: the list content). */
      onLayout: register,
      /** Top of the insertion line for a reorder drop, in content coordinates. */
      insertionY(item: DragItem, index: number): number | null {
        if (item.kind === "row") return insertionY(live.current.rowIds(item.scope).map(element.row), element.row(item.rowId), index);
        if (item.kind === "subgroup")
          return insertionY(live.current.subgroupIds(item.parentId).map(element.subgroup), element.subgroup(item.id), index);
        if (item.kind === "project")
          return insertionY(live.current.projectKeys(item.groupId).map(element.project), element.project(item.key), index);
        const y = insertionY(live.current.groupIds.map(element.group), element.group(item.id), index);
        // Group headings have space above them: the line sits a little inside it.
        const others = live.current.groupIds.filter((id) => id !== item.id);
        return y !== null && index < others.length ? y + 6 : y;
      },
      /** Bounds of a layout element, in content coordinates. */
      boundsOf,
      /** Bounds to highlight for a project or row drop into a group, in content coordinates. */
      dropBounds(groupId: string | null): Span | null {
        if (groupId === null) return ungroupedBounds();
        return boundsOf(live.current.parentOf(groupId) ? element.subgroup(groupId) : element.group(groupId));
      },
      /** The element holding a group's direct projects (null: ungrouped). */
      projectParent: containerElement,
      onHeaderLayout: (item: DragItem) => (event: LayoutChangeEvent) =>
        track(`header:${itemKey(item)}`, event, (_y, height) => layout.headers.set(itemKey(item), height)),
      onViewportLayout(event: LayoutChangeEvent) {
        layout.viewport = event.nativeEvent.layout.height;
      },
      onContentSizeChange(_width: number, height: number) {
        layout.content = height;
      },
      onScroll(event: NativeSyntheticEvent<NativeScrollEvent>) {
        layout.scrollY = event.nativeEvent.contentOffset.y;
        update();
      },
    };
  }, [armed, dragging, target, layout, nodes, translate]);
}

export type DragController = ReturnType<typeof useDragController>;

/** Wraps a heading so pressing and moving it (web) or long-pressing then moving it (touch) drags `item`. */
export function DragHandle({
  drag,
  item,
  style,
  onLayout,
  children,
}: {
  drag: DragController;
  item: DragItem;
  /** Extra style (a sticky heading). */
  style?: ViewStyle;
  /** Also reports the heading's layout. */
  onLayout?(event: LayoutChangeEvent): void;
  children: ReactNode;
}) {
  const live = useRef({ drag, item });
  live.current = { drag, item };
  const responder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponderCapture: (_event, gesture) => live.current.drag.canStart(gesture),
        onPanResponderGrant: (event) => live.current.drag.start(live.current.item, event.nativeEvent.pageY),
        onPanResponderMove: (_event, gesture) => live.current.drag.move(gesture.dy),
        onPanResponderRelease: () => live.current.drag.end(true),
        onPanResponderTerminate: () => live.current.drag.end(false),
        onPanResponderTerminationRequest: () => false,
        onShouldBlockNativeResponder: () => true,
      }),
    [],
  );
  return (
    <View
      {...responder.panHandlers}
      onLayout={(event) => {
        drag.onHeaderLayout(item)(event);
        onLayout?.(event);
      }}
      // Web: keep a mouse drag from selecting heading text.
      style={IS_WEB ? [{ userSelect: "none" } as ViewStyle, style] : style}
    >
      {children}
    </View>
  );
}

/** Long-press props for a heading: on touch, long-press arms a drag; on web, drag starts on move. */
export function dragPressProps(drag: DragController) {
  if (IS_WEB) return {};
  return { onLongPress: () => drag.arm(), onPressOut: () => drag.disarm(), delayLongPress: DRAG_LONG_PRESS_MS };
}

/** A draggable block (group section, subgroup, or project): follows the pointer and stacks above siblings while dragged. */
export function DragBlock({
  drag,
  lifted,
  raised,
  onLayout,
  theme,
  children,
}: {
  drag: DragController;
  /** This block is the one being dragged. */
  lifted: boolean;
  /** Stack above siblings (a group holding the dragged project). */
  raised?: boolean;
  onLayout(event: LayoutChangeEvent): void;
  theme: PluginTheme;
  children: ReactNode;
}) {
  return (
    <Animated.View
      onLayout={onLayout}
      style={
        lifted
          ? {
              zIndex: 10,
              opacity: 0.9,
              borderRadius: 6,
              backgroundColor: theme.colors.surface1,
              transform: [{ translateY: drag.translate }],
            }
          : raised
            ? { zIndex: 10 }
            : undefined
      }
    >
      {children}
    </Animated.View>
  );
}

/**
 * Drop indicator inside the ScrollView content: insertion line for reorders, highlight for a project or row
 * moving to another group, or a row going back to its project.
 */
export function DropIndicator({ drag, theme }: { drag: DragController; theme: PluginTheme }) {
  const { dragging, target } = drag;
  if (!dragging || !target) return null;
  if (target.kind === "position") {
    const y = drag.insertionY(dragging, target.index);
    if (y === null) return null;
    return (
      <View
        pointerEvents="none"
        style={{
          position: "absolute",
          top: y - 1,
          left: 8,
          right: 8,
          height: 2,
          borderRadius: 1,
          backgroundColor: theme.colors.accent,
        }}
      />
    );
  }
  const bounds =
    target.kind === "home"
      ? dragging.kind === "row" && dragging.home
        ? drag.boundsOf(dragging.home)
        : null
      : drag.dropBounds(target.groupId);
  if (!bounds) return null;
  return (
    <View
      pointerEvents="none"
      style={{
        position: "absolute",
        top: bounds.y,
        height: bounds.height,
        left: 4,
        right: 4,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: theme.colors.accent,
        overflow: "hidden",
      }}
    >
      <View style={{ flex: 1, backgroundColor: theme.colors.accent, opacity: 0.1 }} />
    </View>
  );
}
