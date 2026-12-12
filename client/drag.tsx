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
import { beginListPress, isListPressHeld, swallowNextClick } from "./web";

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
 * What is being dragged: a group or subgroup (to a slot of the top level, or into a top-level group: on its heading's
 * into-zone, or at a slot among its entries, where it becomes that group's subgroup; a group with subgroups of its
 * own stays at the top level, as groups nest one level), a project (to any slot of the top level, a group or a
 * subgroup, or into a group), or a workspace row (reorder among its siblings when its container keeps a manual
 * order; in project groupings, to a slot of a group or subgroup, into one, or back to its project; a row a group
 * includes automatically reorders below the group's divider and is placed in the group at a slot above it; a
 * project's top-level row pins to the project above the project's divider, and unpins below it). Slots are among a container's arranged entries (see
 * `shared/arrangement.ts`): groups and projects at the top level; placed workspaces, subgroups and projects in a
 * group. A project's `groupId` is the group or subgroup the project sits in directly.
 */
export type DragItem =
  | { kind: "group"; id: string; /** It has subgroups: it cannot become a subgroup itself. */ parent: boolean }
  | { kind: "subgroup"; id: string; parentId: string }
  | { kind: "project"; key: string; groupId: string | null }
  | ProjectGroupDragItem
  | RowDragItem;

/**
 * A project group (see `GroupNode.id`): it moves like a project's top-level row and stays in its project. Over the
 * project heading (below its top edge) or the pinned block it pins at that slot, or reorders among the pins; over the
 * rest a pinned one unpins (with "Manual order" at the slot), an unpinned one reorders with "Manual order" only.
 * Anywhere else (another project, a group, the top level) it does not drop.
 */
export interface ProjectGroupDragItem {
  readonly kind: "projectGroup";
  /** Instance id. */
  readonly id: string;
  /** Its block element (a row of its project's pinned block or rest, see `ProjectGroupSlot.block`). */
  readonly block: string;
  /** The project node it shows under. */
  readonly project: string;
  readonly pinned: boolean;
  /** The project keeps a manual order. */
  readonly manual: boolean;
}

/** A project group as rendered, for row drops into it. */
export interface ProjectGroupSlot {
  /** Instance id. */
  readonly groupId: string;
  /** The project node it shows under: only that project's rows drop into it. */
  readonly project: string;
  /** Its block, registered as a row of its project's pinned block or rest. */
  readonly block: string;
  /** The element of its body (heading excluded), when it shows. */
  readonly body: string;
  readonly collapsed: boolean;
  /** The group can hold the workspace (see `ownsWorkspace`): in "Name" grouping a host project's group holds that host's only. */
  holds(workspaceKey: string): boolean;
}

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
  /**
   * The group whose own rows hold the row; null when it sits elsewhere (its project, Pinned). For a row a group
   * includes automatically: the group it is placed in, if any (usually null).
   */
  readonly groupId: string | null;
  /**
   * A row a group includes automatically: that group. Over its included rows (`element.autoRows`) it reorders as
   * before; elsewhere it is placed like any workspace row.
   */
  readonly auto: string | null;
  /** A top-level row of a group's own rows: that group, whose arranged entries it moves among. Null otherwise. */
  readonly arranged: string | null;
  /**
   * Project groupings: the project node the workspace belongs to. Only its own project's groups take it; over another
   * project's group the drop is refused.
   */
  readonly project: string | null;
  /** Element of its project's block while the row is placed in a group: dropping there sends it back. */
  readonly home: string | null;
  /**
   * A top-level row of a project (its pinned block or the rows below it; project groupings): the project node key,
   * whether the row is pinned to it, and whether the project keeps a manual order. Over the project heading or its
   * pinned block (the divider included) the row pins at that slot, or reorders among the pins; a pinned row over
   * the rows below the divider unpins. Rows of other projects never pin here. Null for other rows.
   */
  readonly pin: { readonly project: string; readonly pinned: boolean; readonly manual: boolean } | null;
}

/**
 * Where a drop lands: a new index for a row among its siblings (`position`); a slot among the arranged entries of
 * the top level (null) or a group (`slot`, an index among the entries shown, the dragged one left out); into a
 * group or subgroup (`group`, a project or row from elsewhere); for a row placed in a group, its own project
 * ("home"); for a project's top-level row, a slot among the project's pinned rows (`pin`, an index among them, the
 * dragged one left out), or out of them (`unpin`: with "Manual order", an index among the rows below the divider).
 */
export type DropTarget =
  | { kind: "position"; index: number }
  | { kind: "slot"; groupId: string | null; index: number }
  | { kind: "group"; groupId: string }
  | { kind: "home" }
  | { kind: "pin"; project: string; index: number }
  | { kind: "unpin"; project: string; index: number | null };

/** One arranged entry of a container as rendered, for the drag geometry. */
export interface ArrangedSlot {
  /** Its layout element (`group`, `subgroup`, `project` or `row`). */
  readonly element: string;
  /** A group or subgroup entry: its id (it takes drops into it). Null for projects and rows. */
  readonly groupId: string | null;
  /** A group entry is folded (its heading is all that shows). */
  readonly collapsed: boolean;
  /** The entry's heading has space above it (group and project headings). */
  readonly spaced: boolean;
}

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
  /** A group's body (its arranged entries, then its included rows), inside `group`. */
  groupBody: (id: string) => `body:${id}`,
  /** A subgroup, inside its parent's `groupBody`. */
  subgroup: (id: string) => `subgroup:${id}`,
  /** A subgroup's body, inside `subgroup`. */
  subgroupBody: (id: string) => `subgroupBody:${id}`,
  /**
   * A project block (heading and rows), inside a group or subgroup body, or the list content. Its rows below the
   * pinned block register right in it.
   */
  project: (key: string) => `project:${key}`,
  /** A project's pinned rows and the divider under them, inside `project`. */
  projectPins: (key: string) => `pins:${key}`,
  pinnedSection: "pinnedSection",
  /** The Pinned rows block, inside `pinnedSection`. */
  pinnedList: "pinnedList",
  /** The rows a group includes automatically, inside its `groupBody` or `subgroupBody` (after its arranged entries). */
  autoRows: (groupId: string) => `auto:${groupId}`,
  /**
   * A virtual group's rows (by its container id), inside its block, which registers as a `row` (the token's row
   * id) among the plain rows of `autoRows`.
   */
  virtualRows: (containerId: string) => `vgRows:${containerId}`,
  /**
   * A row block (the row, and its children's block when they show), inside its container's rows block (a
   * project block, `autoRows`, `pinnedList`; a group's own rows sit right in its `groupBody` or `subgroupBody`)
   * or its parent's `children` block.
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
        : item.kind === "projectGroup"
          ? item.block
          : element.row(item.rowId);
const itemKey = itemElement;
// Targets are small flat objects built in a fixed key order.
const sameTarget = (a: DropTarget | null, b: DropTarget | null) => a === b || JSON.stringify(a) === JSON.stringify(b);

/**
 * Pointer zones of a group heading among its container's entries: on a folded heading, its top and bottom
 * `FOLDED_EDGE` insert before and after the group, the middle drops into it; on an expanded heading, its top
 * `EXPANDED_EDGE` inserts before the group, the rest drops into it (the slots between its children are the
 * group's own).
 */
const FOLDED_EDGE = 0.3;
const EXPANDED_EDGE = 0.25;
/**
 * The bottom strip of an expanded subgroup inserts after it in its parent group: with the subgroup last in its
 * group, there is no next entry whose upper half would. (A top-level group has the next entry, or the space
 * below the list.)
 */
const SUBGROUP_TAIL = 8;
/** Fallback heading height before one is measured. */
const HEADING_FALLBACK = 24;

/**
 * Drag state for the sidebar list. Positions come from `onLayout` (offsets inside each element's parent,
 * see `element`), so the pointer is tracked as start position + drag distance + scroll since start.
 */
/** The layout elements of a group, subgroup or project group, and how far its content is shifted right of the list. */
export interface GroupElements {
  /** Its block: heading and body (`element.group`, `element.subgroup`, or a project group's block among its project's rows). */
  readonly block: string;
  /** The element holding its arranged entries (`element.groupBody` or `element.subgroupBody`). */
  readonly body: string;
  /** Leading inset of its content, for the insertion line. */
  readonly inset: number;
}

export function useDragController({
  entries,
  groupElements,
  projectGroups,
  rowIds,
  autoOnly,
  onDrop,
  disabled = false,
}: {
  /**
   * Arranged entries of the top level (null) or a group or subgroup, as rendered, in display order (empty while
   * the group is folded).
   */
  entries(groupId: string | null): readonly ArrangedSlot[];
  /** A group's (subgroup's, project group's) layout elements, by its instance id (see `GroupNode.id`). */
  groupElements(groupId: string): GroupElements;
  /** The project groups rendered (their project expanded). */
  projectGroups(): readonly ProjectGroupSlot[];
  /** Row ids rendered in a rows block (`RowDragItem.scope`), in display order. */
  rowIds(scope: string): readonly string[];
  /**
   * The group or subgroup is expanded and shows only workspaces it includes automatically (no arranged entries):
   * a row dropped on its heading takes its first slot, at the top of its body.
   */
  autoOnly(groupId: string): boolean;
  onDrop(item: DragItem, target: DropTarget): void;
  /** No drag starts (selection mode): rows and headings only press. */
  disabled?: boolean;
}) {
  const scrollRef = useRef<ScrollView>(null);
  const translate = useRef(new Animated.Value(0)).current;
  const [dragging, setDragging] = useState<DragItem | null>(null);
  const [armed, setArmed] = useState(false);
  const [target, setTarget] = useState<DropTarget | null>(null);
  const live = useRef({ entries, groupElements, projectGroups, rowIds, autoOnly, onDrop });
  live.current = { entries, groupElements, projectGroups, rowIds, autoOnly, onDrop };
  const session = useRef<Session | null>(null);
  const armedRef = useRef(false);
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;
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
          layout.spans.delete(key);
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

    /** The element holding a container's arranged entries: the list content (null), or a group's or subgroup's body. */
    const containerElement = (groupId: string | null): string | null =>
      groupId === null ? null : live.current.groupElements(groupId).body;

    /** Index among `keys` (element ids, `self` excluded) whose midpoints lie above the pointer. */
    const indexAt = (ids: readonly string[], self: string | null, pointer: number): number =>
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

    /** The dragged item's entry among arranged entries, and its container; null for a row that is not one. */
    const ownEntry = (item: DragItem): { element: string; container: string | null } | null => {
      switch (item.kind) {
        case "group":
          return { element: element.group(item.id), container: null };
        case "subgroup":
          return { element: element.subgroup(item.id), container: item.parentId };
        case "project":
          return { element: element.project(item.key), container: item.groupId };
        case "row":
          return item.arranged !== null ? { element: element.row(item.rowId), container: item.arranged } : null;
        case "projectGroup":
          return null;
      }
    };

    /** A container's arranged entries as rendered, the dragged one left out. */
    const othersIn = (groupId: string | null, self: string | null) =>
      live.current.entries(groupId).filter((entry) => entry.element !== self);

    type Landing = { kind: "slot"; groupId: string | null; index: number } | { kind: "group"; groupId: string };

    /**
     * Where the pointer lands among a container's entries: a slot by the entries' midpoints; over a group heading,
     * before, into or after it (see `FOLDED_EDGE`); over an expanded group's body, somewhere in that group. `depth`
     * is how many levels of groups it may go into (groups and subgroups: one, the top-level groups); at 0 it keeps
     * to this container's slots.
     */
    const landing = (groupId: string | null, self: string | null, pointer: number, depth: number): Landing => {
      const others = othersIn(groupId, self);
      if (depth > 0)
        for (let index = 0; index < others.length; index += 1) {
          const entry = others[index];
          if (entry.groupId === null) continue;
          const bounds = boundsOf(entry.element);
          if (!bounds || pointer < bounds.y || pointer >= bounds.y + bounds.height) continue;
          const heading = Math.min(bounds.height, layout.headers.get(entry.element) ?? HEADING_FALLBACK);
          const offset = pointer - bounds.y;
          if (offset < heading) {
            if (entry.collapsed) {
              if (offset < heading * FOLDED_EDGE) return { kind: "slot", groupId, index };
              if (offset >= heading * (1 - FOLDED_EDGE)) return { kind: "slot", groupId, index: index + 1 };
            } else if (offset < heading * EXPANDED_EDGE) return { kind: "slot", groupId, index };
            return { kind: "group", groupId: entry.groupId };
          }
          if (groupId !== null && pointer >= bounds.y + bounds.height - SUBGROUP_TAIL)
            return { kind: "slot", groupId, index: index + 1 };
          const body = containerElement(entry.groupId);
          return body && inside(body, pointer)
            ? landing(entry.groupId, self, pointer, depth - 1)
            : { kind: "group", groupId: entry.groupId };
        }
      return { kind: "slot", groupId, index: indexAt(others.map((entry) => entry.element), null, pointer) };
    };

    /** A landing as the dragged item's target; null where it cannot go or would not move. */
    const accept = (item: DragItem, land: Landing): DropTarget | null => {
      // A row over the heading of a group showing only included rows takes the group's first slot (its body top).
      if (land.kind === "group" && item.kind === "row" && live.current.autoOnly(land.groupId))
        return accept(item, { kind: "slot", groupId: land.groupId, index: 0 });
      if (land.kind === "group") {
        // A group goes into another one only without subgroups of its own; a subgroup into another group than its own.
        if (item.kind === "group") return item.parent ? null : land;
        if (item.kind === "subgroup") return land.groupId !== item.parentId ? land : null;
        return (item.kind === "project" || item.kind === "row") && land.groupId !== item.groupId ? land : null;
      }
      // A group with subgroups stays at the top level.
      if (item.kind === "group" && item.parent && land.groupId !== null) return null;
      // Workspaces sit in projects and groups, not at the top level.
      if (item.kind === "row" && land.groupId === null) return null;
      const own = ownEntry(item);
      if (own && own.container === land.groupId) {
        const ids = live.current.entries(land.groupId).map((entry) => entry.element);
        return ids.indexOf(own.element) === land.index ? null : land;
      }
      // A child row elsewhere in its own group's slots: it follows its parent there.
      if (item.kind === "row" && land.groupId === item.groupId) return null;
      return land;
    };

    /**
     * A row: reorder among its siblings while over them (manual order); a top-level row of a group's own rows moves
     * among the group's arranged entries instead. A movable row also goes back to its project over the project
     * block, or to a slot of (or into) a group or subgroup.
     */
    /**
     * A project's top-level row over its own project: over the heading (below its top edge, which is the slot before
     * the project) or the pinned block, divider included, it pins at that slot (a project without pins takes it as
     * its first one, at the top of its body); a pinned row below the divider unpins. Undefined where the row's other
     * rules apply: outside the project, and an unpinned row over the rows below the divider.
     */
    const pinTarget = (item: RowDragItem, pin: NonNullable<RowDragItem["pin"]>, pointer: number): DropTarget | null | undefined => {
      const block = element.project(pin.project);
      const bounds = boundsOf(block);
      if (!bounds) return undefined;
      const heading = Math.min(bounds.height, layout.headers.get(block) ?? HEADING_FALLBACK);
      if (pointer < bounds.y + heading * EXPANDED_EDGE || pointer >= bounds.y + bounds.height) return undefined;
      const self = element.row(item.rowId);
      const pinsElement = element.projectPins(pin.project);
      const pinned = live.current.rowIds(pinsElement).map(element.row);
      const overHeading = pointer < bounds.y + heading;
      if (overHeading || (pinned.length > 0 && inside(pinsElement, pointer))) {
        const index = overHeading ? 0 : indexAt(pinned, self, pointer);
        if (pin.pinned && index === pinned.indexOf(self)) return null;
        return { kind: "pin", project: pin.project, index };
      }
      if (!pin.pinned) return undefined;
      const rest = live.current.rowIds(block).map(element.row);
      return { kind: "unpin", project: pin.project, index: pin.manual ? indexAt(rest, null, pointer) : null };
    };

    /**
     * A row over a project group: refused for another project's rows; over the heading's middle it drops into the group
     * (its first slot when it shows only included rows), over the body at a slot among its placed rows. Undefined
     * where the row's other rules apply: outside every project group, over the heading's top edge or a folded
     * heading's bottom edge (a slot among the project's rows), and over the group's included rows for its own
     * included or placed rows.
     */
    const projectGroupRowTarget = (item: RowDragItem, pointer: number): DropTarget | null | undefined => {
      const group = live.current.projectGroups().find((entry) => inside(entry.block, pointer));
      if (!group) return undefined;
      if (item.project !== group.project || !group.holds(item.key)) return null;
      const autoRows = element.autoRows(group.groupId);
      if ((item.auto === group.groupId || item.groupId === group.groupId) && live.current.rowIds(autoRows).length > 0 && inside(autoRows, pointer))
        return undefined;
      const bounds = boundsOf(group.block);
      if (!bounds) return undefined;
      const heading = Math.min(bounds.height, layout.headers.get(group.block) ?? HEADING_FALLBACK);
      const offset = pointer - bounds.y;
      if (offset < heading) {
        if (group.collapsed ? offset < heading * FOLDED_EDGE || offset >= heading * (1 - FOLDED_EDGE) : offset < heading * EXPANDED_EDGE)
          return undefined;
        return accept(item, { kind: "group", groupId: group.groupId });
      }
      if (!group.collapsed && inside(group.body, pointer))
        return accept(item, landing(group.groupId, ownEntry(item)?.element ?? null, pointer, Infinity));
      return accept(item, { kind: "group", groupId: group.groupId });
    };

    const rowTarget = (item: RowDragItem, pointer: number): DropTarget | null => {
      const intoGroup = projectGroupRowTarget(item, pointer);
      if (intoGroup !== undefined) return intoGroup;
      if (item.pin) {
        const pinned = pinTarget(item, item.pin, pointer);
        if (pinned !== undefined) return pinned;
      }
      /** Over a project block below the top edge of its heading (that edge is the slot before the project). */
      const withinProject = (id: string) => {
        const bounds = boundsOf(id);
        const edge = (layout.headers.get(id) ?? HEADING_FALLBACK) * EXPANDED_EDGE;
        return bounds !== null && pointer >= bounds.y + edge && pointer < bounds.y + bounds.height;
      };
      /** Over the rows a group includes automatically (below its divider); none shown reads as not over them. */
      const overAuto = (groupId: string) =>
        live.current.rowIds(element.autoRows(groupId)).length > 0 && inside(element.autoRows(groupId), pointer);
      if (item.auto !== null && item.movable) {
        // Below its group's divider it reorders among the included rows (or stays put without "Manual order");
        // above it, and anywhere else, it is placed like any workspace row.
        if (overAuto(item.auto))
          return item.reorder
            ? position(live.current.rowIds(item.scope).map(element.row), element.row(item.rowId), pointer)
            : null;
      } else if (item.movable && item.groupId !== null && overAuto(item.groupId)) {
        // A row placed in a group does not go among the rows the group includes automatically.
        return null;
      } else if (item.arranged === null) {
        // A child reorders among its siblings while over its parent's block (the parent row and the children):
        // above the first sibling (over the parent row) it goes first. Elsewhere in its container the drop
        // cancels rather than landing among rows of another level.
        const zone = isChildrenBlock(item.scope) ? (layout.parents.get(item.scope) ?? item.scope) : item.scope;
        const inZone = zone === item.container ? withinProject(zone) : inside(zone, pointer);
        if (item.reorder && (!item.movable || inZone))
          return position(live.current.rowIds(item.scope).map(element.row), element.row(item.rowId), pointer);
        if (!item.movable || withinProject(item.container)) return null;
      }
      // Over its own project block it goes back there.
      if (item.home && withinProject(item.home)) return { kind: "home" };
      return accept(item, landing(null, ownEntry(item)?.element ?? null, pointer, Infinity));
    };

    /** A project group: see `ProjectGroupDragItem`. */
    const projectGroupTarget = (item: ProjectGroupDragItem, pointer: number): DropTarget | null => {
      const block = element.project(item.project);
      const bounds = boundsOf(block);
      if (!bounds) return null;
      const heading = Math.min(bounds.height, layout.headers.get(block) ?? HEADING_FALLBACK);
      if (pointer < bounds.y + heading * EXPANDED_EDGE || pointer >= bounds.y + bounds.height) return null;
      const self = item.block;
      const pinsElement = element.projectPins(item.project);
      const pinned = live.current.rowIds(pinsElement).map(element.row);
      const overHeading = pointer < bounds.y + heading;
      if (overHeading || (pinned.length > 0 && inside(pinsElement, pointer))) {
        const index = overHeading ? 0 : indexAt(pinned, self, pointer);
        if (item.pinned && index === pinned.indexOf(self)) return null;
        return { kind: "pin", project: item.project, index };
      }
      const rest = live.current.rowIds(block).map(element.row);
      if (item.pinned) return { kind: "unpin", project: item.project, index: item.manual ? indexAt(rest, null, pointer) : null };
      if (!item.manual) return null;
      const index = indexAt(rest, self, pointer);
      return index === rest.indexOf(self) ? null : { kind: "unpin", project: item.project, index };
    };

    const computeTarget = (item: DragItem, pointer: number): DropTarget | null => {
      if (item.kind === "row") return rowTarget(item, pointer);
      if (item.kind === "projectGroup") return projectGroupTarget(item, pointer);
      const own = ownEntry(item);
      if (!own) return null;
      // Projects go anywhere (from the top level down); groups and subgroups to the top level or one level into it.
      return accept(item, landing(null, own.element, pointer, item.kind === "project" ? Infinity : 1));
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

    /** Top of the insertion line before sibling row `index` (the dragged one excluded), in content coordinates. */
    const insertionY = (ids: readonly string[], self: string, index: number): number | null => {
      const others = ids.filter((id) => id !== self);
      const before = others[index] === undefined ? null : boundsOf(others[index]);
      if (before) return before.y;
      const last = others.length > 0 ? boundsOf(others[others.length - 1]) : null;
      return last ? last.y + last.height : null;
    };

    /**
     * The insertion line of a pin or unpin drop, in content coordinates: among the project's pinned rows (at the top
     * of its body while it has none), or among the rows below its divider (their top without "Manual order").
     */
    const pinLine = (item: DragItem, target: DropTarget): number | null => {
      if ((item.kind !== "row" && item.kind !== "projectGroup") || (target.kind !== "pin" && target.kind !== "unpin")) return null;
      const block = element.project(target.project);
      const self = itemElement(item);
      if (target.kind === "pin") {
        const pinned = live.current.rowIds(element.projectPins(target.project)).map(element.row);
        if (pinned.filter((id) => id !== self).length > 0) return insertionY(pinned, self, target.index);
        const bounds = boundsOf(block);
        return bounds ? bounds.y + Math.min(bounds.height, layout.headers.get(block) ?? HEADING_FALLBACK) : null;
      }
      const rest = live.current.rowIds(block).map(element.row);
      if (rest.filter((id) => id !== self).length > 0) return insertionY(rest, self, target.index ?? 0);
      const pins = boundsOf(element.projectPins(target.project));
      return pins ? pins.y + pins.height : null;
    };

    /**
     * The insertion line for slot `index` of a container (the dragged entry left out): top and left inset (the
     * container's nesting), in content coordinates. Headings with space above them take it a little inside it.
     */
    const slotLine = (item: DragItem, groupId: string | null, index: number): { y: number; inset: number } | null => {
      const others = othersIn(groupId, ownEntry(item)?.element ?? null);
      const before = others[index];
      let y: number | null = null;
      if (before) {
        const bounds = boundsOf(before.element);
        if (bounds) y = bounds.y + (before.spaced ? 6 : 0);
      } else if (others.length > 0) {
        const last = boundsOf(others[others.length - 1].element);
        if (last) y = last.y + last.height;
      } else {
        const body = containerElement(groupId);
        const bounds = body ? boundsOf(body) : null;
        if (bounds) y = bounds.y;
      }
      return y === null ? null : { y, inset: groupId === null ? 0 : live.current.groupElements(groupId).inset };
    };

    return {
      scrollRef,
      translate,
      dragging,
      target,
      /** Lock scrolling while a touch drag is armed or running. */
      locked: armed || dragging !== null,
      canStart(gesture: PanResponderGestureState): boolean {
        if (session.current || disabledRef.current) return false;
        // Only a press that began on a draggable item (not one carried in from outside the list) starts a drag.
        if (IS_WEB) return isListPressHeld() && (Math.abs(gesture.dy) > MOVE_THRESHOLD || Math.abs(gesture.dx) > MOVE_THRESHOLD);
        return armedRef.current;
      },
      arm() {
        if (disabledRef.current) return;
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
      /** Top of the insertion line for a row reorder drop, in content coordinates. */
      insertionY(item: DragItem, index: number): number | null {
        return item.kind === "row"
          ? insertionY(live.current.rowIds(item.scope).map(element.row), element.row(item.rowId), index)
          : null;
      },
      slotLine,
      pinLine,
      /** Bounds of a layout element, in content coordinates. */
      boundsOf,
      /** Bounds to highlight for a project or row drop into a group, in content coordinates. */
      dropBounds(groupId: string): Span | null {
        return boundsOf(live.current.groupElements(groupId).block);
      },
      /** The element holding a container's arranged entries (null: the list content). */
      entryParent: containerElement,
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
        // Never claims the press itself; notes that it began here, so a later move may start a drag (`canStart`).
        onStartShouldSetPanResponderCapture: () => {
          beginListPress();
          return false;
        },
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
  if (target.kind === "position" || target.kind === "slot" || target.kind === "pin" || target.kind === "unpin") {
    const line =
      target.kind === "slot"
        ? drag.slotLine(dragging, target.groupId, target.index)
        : target.kind === "position"
          ? { y: drag.insertionY(dragging, target.index), inset: 0 }
          : { y: drag.pinLine(dragging, target), inset: 0 };
    if (!line || line.y === null) return null;
    return (
      <View
        pointerEvents="none"
        style={{
          position: "absolute",
          top: line.y - 1,
          left: 8 + line.inset,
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
