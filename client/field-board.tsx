import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useMemo, useRef, useState } from "react";
import { PanResponder, Platform, Pressable, Text, View, type ViewStyle } from "react-native";
import { FIELD_PLACEMENTS, type FieldPlacement, type RowField, fieldsOnLine } from "../shared/display-settings";
import type { DisplaySettings } from "../shared/display-settings";
import { DRAG_LONG_PRESS_MS } from "./drag";
import { type MessageKey, useT } from "./i18n";
import { swallowNextClick } from "./web";

const IS_WEB = Platform.OS === "web";
/** Pointer travel (web) before a press becomes a drag. */
const MOVE_THRESHOLD = 4;
const CHIP_HEIGHT = 26;
const CHIP_GAP = 6;

export const FIELD_LABELS: Record<RowField, MessageKey> = {
  host: "fields.host",
  branch: "fields.branch",
  project: "fields.project",
  pullRequest: "fields.pullRequest",
  checks: "fields.checks",
  pullRequestReview: "fields.pullRequestReview",
  pullRequestStack: "fields.pullRequestStack",
  services: "fields.services",
  labels: "fields.labels",
  diffStats: "fields.diffStats",
};

const FIELD_ICONS: Record<RowField, string> = {
  host: "Server",
  branch: "GitBranch",
  project: "Folder",
  pullRequest: "GitPullRequest",
  checks: "CircleCheck",
  pullRequestReview: "MessageSquareText",
  pullRequestStack: "Layers",
  services: "Plug",
  labels: "Tag",
  diffStats: "Diff",
};

const ZONE_LABELS: Record<FieldPlacement, MessageKey> = {
  line2: "options.line2",
  line3: "options.line3",
  hidden: "options.hidden",
};

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Measurable {
  measureInWindow(callback: (x: number, y: number, width: number, height: number) => void): void;
}

/** A drag in progress: the field, where the pointer grabbed the chip, and the pointer now (window coordinates). */
interface Drag {
  readonly field: RowField;
  readonly grab: { x: number; y: number };
  readonly pointer: { x: number; y: number };
  readonly size: { width: number; height: number };
}

/** Where a drop lands: a zone and the index among its other chips. */
interface Slot {
  readonly zone: FieldPlacement;
  readonly index: number;
}

const inside = (rect: Rect, x: number, y: number) =>
  x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height;

/**
 * The slot under the pointer: the zone it is over (else the nearest by height), and the index among that
 * zone's other chips in reading order: chips on rows above the pointer, and those left of it on its row.
 */
function slotAt(
  zones: ReadonlyMap<FieldPlacement, Rect>,
  chips: ReadonlyMap<RowField, Rect>,
  order: Record<FieldPlacement, readonly RowField[]>,
  dragged: RowField,
  x: number,
  y: number,
): Slot | null {
  let zone: FieldPlacement | null = null;
  let best = Infinity;
  for (const [id, rect] of zones) {
    if (inside(rect, x, y)) {
      zone = id;
      break;
    }
    const distance = y < rect.y ? rect.y - y : y > rect.y + rect.height ? y - rect.y - rect.height : 0;
    if (distance < best) {
      best = distance;
      zone = id;
    }
  }
  if (!zone) return null;
  let index = 0;
  for (const field of order[zone]) {
    if (field === dragged) continue;
    const rect = chips.get(field);
    if (!rect) continue;
    const before = y > rect.y + rect.height || (y >= rect.y && x > rect.x + rect.width / 2);
    if (before) index += 1;
  }
  return { zone, index };
}

/**
 * The fields of the row's secondary lines as a board: three wrapping zones (Line 2, Line 3, Hidden), each
 * listing its fields as chips in the order they render on the rows. Drag a chip to another zone or position
 * (web: press and move; touch: long-press, then move); a marker shows where it lands. Tapping a chip selects
 * it and shows buttons to move it to another zone or one place earlier or later, for keyboards, screen
 * readers, and touch layouts where dragging inside the sheet is awkward.
 *
 * The drag is self-contained: zones and chips are measured in window coordinates when it starts (nothing
 * scrolls during it), a copy of the chip follows the pointer, and the chip itself stays faded in place.
 */
export function FieldBoard({
  settings,
  onMove,
  disabled,
  theme,
}: {
  settings: Pick<DisplaySettings, "fields" | "fieldOrder">;
  /** Moves a field to a zone, before the chip now at `index` there (the moved one left out). */
  onMove(field: RowField, zone: FieldPlacement, index: number): void;
  disabled: boolean;
  theme: PluginTheme;
}) {
  const t = useT();
  const order = useMemo(
    () =>
      Object.fromEntries(FIELD_PLACEMENTS.map((zone) => [zone, fieldsOnLine(settings, zone)])) as Record<
        FieldPlacement,
        RowField[]
      >,
    [settings],
  );
  const [selected, setSelected] = useState<RowField | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [slot, setSlot] = useState<Slot | null>(null);
  const boardRef = useRef<View>(null);
  const [boardOrigin, setBoardOrigin] = useState({ x: 0, y: 0 });
  const zoneRefs = useRef(new Map<FieldPlacement, Measurable>());
  const chipRefs = useRef(new Map<RowField, Measurable>());
  const rects = useRef({ zones: new Map<FieldPlacement, Rect>(), chips: new Map<RowField, Rect>() });
  const live = useRef({ order, onMove, drag, slot, disabled });
  live.current = { order, onMove, drag, slot, disabled };
  const armed = useRef<RowField | null>(null);

  /** Measures the board, its zones and chips; the drag reads them while it runs. */
  const measureAll = () => {
    const zones = new Map<FieldPlacement, Rect>();
    const chips = new Map<RowField, Rect>();
    rects.current = { zones, chips };
    (boardRef.current as unknown as Measurable | null)?.measureInWindow((x, y) => setBoardOrigin({ x, y }));
    for (const [id, node] of zoneRefs.current) node.measureInWindow((x, y, width, height) => zones.set(id, { x, y, width, height }));
    for (const [id, node] of chipRefs.current) node.measureInWindow((x, y, width, height) => chips.set(id, { x, y, width, height }));
  };

  const responders = useMemo(() => {
    const make = (field: RowField) =>
      PanResponder.create({
        onMoveShouldSetPanResponderCapture: (_event, gesture) => {
          if (live.current.disabled || live.current.drag) return false;
          if (IS_WEB) return Math.abs(gesture.dx) > MOVE_THRESHOLD || Math.abs(gesture.dy) > MOVE_THRESHOLD;
          return armed.current === field;
        },
        onPanResponderGrant: (_event, gesture) => {
          const node = chipRefs.current.get(field);
          measureAll();
          node?.measureInWindow((x, y, width, height) => {
            const start = { x: gesture.x0, y: gesture.y0 };
            setDrag({ field, grab: { x: start.x - x, y: start.y - y }, pointer: start, size: { width, height } });
          });
          setSelected(null);
        },
        onPanResponderMove: (_event, gesture) => {
          const current = live.current.drag;
          if (!current) return;
          const pointer = { x: gesture.moveX, y: gesture.moveY };
          setDrag({ ...current, pointer });
          setSlot(slotAt(rects.current.zones, rects.current.chips, live.current.order, field, pointer.x, pointer.y));
        },
        onPanResponderRelease: () => {
          const target = live.current.slot;
          if (live.current.drag && target) live.current.onMove(field, target.zone, target.index);
          if (live.current.drag) swallowNextClick();
          armed.current = null;
          setDrag(null);
          setSlot(null);
        },
        onPanResponderTerminate: () => {
          armed.current = null;
          setDrag(null);
          setSlot(null);
        },
        onPanResponderTerminationRequest: () => false,
        onShouldBlockNativeResponder: () => true,
      });
    return new Map<RowField, ReturnType<typeof PanResponder.create>>(
      Object.keys(FIELD_LABELS).map((field) => [field as RowField, make(field as RowField)]),
    );
  }, []);

  const marker = (
    <View
      key="marker"
      style={{ width: 2, height: CHIP_HEIGHT, borderRadius: 1, backgroundColor: theme.colors.accent }}
    />
  );

  const chip = (field: RowField, zone: FieldPlacement, floating = false) => {
    const isSelected = selected === field;
    const content = (
      <View
        style={{
          height: CHIP_HEIGHT,
          paddingHorizontal: 8,
          borderRadius: 6,
          flexDirection: "row",
          alignItems: "center",
          gap: 5,
          borderWidth: 1,
          borderColor: isSelected || floating ? theme.colors.accent : theme.colors.border,
          backgroundColor: theme.colors.surface1,
        }}
      >
        <Icon name={FIELD_ICONS[field]} color={zone === "hidden" ? theme.colors.foregroundMuted : theme.colors.foreground} size={13} />
        <Text
          numberOfLines={1}
          style={{ color: zone === "hidden" ? theme.colors.foregroundMuted : theme.colors.foreground, fontSize: 12, lineHeight: 16 }}
        >
          {t(FIELD_LABELS[field])}
        </Text>
      </View>
    );
    if (floating) return content;
    const responder = responders.get(field);
    return (
      <View
        key={field}
        ref={(node) => {
          if (node) chipRefs.current.set(field, node as unknown as Measurable);
          else chipRefs.current.delete(field);
        }}
        collapsable={false}
        {...responder?.panHandlers}
        style={[
          { opacity: drag?.field === field ? 0.35 : 1 },
          IS_WEB ? ({ userSelect: "none", cursor: disabled ? "default" : "grab" } as unknown as ViewStyle) : null,
        ]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("board.chipA11y", { field: t(FIELD_LABELS[field]), zone: t(ZONE_LABELS[zone]) })}
          accessibilityState={{ selected: isSelected, disabled }}
          disabled={disabled}
          onPress={() => setSelected((current) => (current === field ? null : field))}
          onLongPress={
            IS_WEB
              ? undefined
              : () => {
                  armed.current = field;
                }
          }
          onPressOut={() => {
            if (!live.current.drag) armed.current = null;
          }}
          delayLongPress={DRAG_LONG_PRESS_MS}
        >
          {content}
        </Pressable>
      </View>
    );
  };

  const selectedZone = selected ? FIELD_PLACEMENTS.find((zone) => order[zone].includes(selected)) ?? null : null;
  const selectedIndex = selected && selectedZone ? order[selectedZone].indexOf(selected) : -1;

  return (
    <View ref={boardRef} collapsable={false} style={{ gap: 8 }}>
      {FIELD_PLACEMENTS.map((zone) => {
        const fields = order[zone];
        const items = fields.map((field) => chip(field, zone));
        if (drag && slot?.zone === zone) {
          // The marker goes before the chip at the slot's index among the others (the dragged one left out).
          const others = fields.filter((field) => field !== drag.field);
          const before = others[slot.index];
          const at = before === undefined ? items.length : fields.indexOf(before);
          items.splice(at, 0, marker);
        }
        return (
          <View key={zone} style={{ gap: 4 }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, lineHeight: 16 }}>{t(ZONE_LABELS[zone])}</Text>
            <View
              ref={(node) => {
                if (node) zoneRefs.current.set(zone, node as unknown as Measurable);
                else zoneRefs.current.delete(zone);
              }}
              collapsable={false}
              style={{
                minHeight: CHIP_HEIGHT + 12,
                padding: 5,
                borderRadius: 8,
                borderWidth: 1,
                borderStyle: fields.length === 0 ? "dashed" : "solid",
                borderColor: slot?.zone === zone ? theme.colors.accent : theme.colors.border,
                flexDirection: "row",
                flexWrap: "wrap",
                alignItems: "center",
                gap: CHIP_GAP,
              }}
            >
              {items}
              {fields.length === 0 && !(drag && slot?.zone === zone) ? (
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, lineHeight: 16, paddingHorizontal: 4 }}>
                  {t("board.empty")}
                </Text>
              ) : null}
            </View>
          </View>
        );
      })}
      {selected && selectedZone ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, lineHeight: 16 }}>
            {t("board.moveField", { field: t(FIELD_LABELS[selected]) })}
          </Text>
          {FIELD_PLACEMENTS.filter((zone) => zone !== selectedZone).map((zone) => (
            <BoardButton
              key={zone}
              label={t(zone === "hidden" ? "board.hide" : "board.moveTo", { zone: t(ZONE_LABELS[zone]) })}
              onPress={() => {
                onMove(selected, zone, order[zone].length);
                setSelected(null);
              }}
              disabled={disabled}
              theme={theme}
            />
          ))}
          <BoardButton
            label={t("board.earlier")}
            icon="ChevronLeft"
            onPress={() => onMove(selected, selectedZone, selectedIndex - 1)}
            disabled={disabled || selectedIndex <= 0}
            theme={theme}
          />
          <BoardButton
            label={t("board.later")}
            icon="ChevronRight"
            onPress={() => onMove(selected, selectedZone, selectedIndex + 1)}
            disabled={disabled || selectedIndex >= order[selectedZone].length - 1}
            theme={theme}
          />
        </View>
      ) : (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, lineHeight: 16 }}>{t("board.hint")}</Text>
      )}
      {drag ? (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            left: drag.pointer.x - drag.grab.x - boardOrigin.x,
            top: drag.pointer.y - drag.grab.y - boardOrigin.y,
            opacity: 0.9,
            shadowColor: "#000000",
            shadowOpacity: 0.2,
            shadowRadius: 6,
            shadowOffset: { width: 0, height: 2 },
            elevation: 4,
          }}
        >
          {chip(drag.field, FIELD_PLACEMENTS.find((zone) => order[zone].includes(drag.field)) ?? "line2", true)}
        </View>
      ) : null}
    </View>
  );
}

function BoardButton({
  label,
  icon,
  onPress,
  disabled,
  theme,
}: {
  label: string;
  /** Icon-only button (the label is its accessibility label). */
  icon?: string;
  onPress(): void;
  disabled: boolean;
  theme: PluginTheme;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        height: 24,
        minWidth: 24,
        paddingHorizontal: icon ? 0 : 8,
        borderRadius: 6,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: pressed ? theme.colors.surface2 : theme.colors.surface1,
        borderWidth: 1,
        borderColor: theme.colors.border,
        opacity: disabled ? 0.4 : 1,
      })}
    >
      {icon ? (
        <Icon name={icon} color={theme.colors.foreground} size={14} />
      ) : (
        <Text style={{ color: theme.colors.foreground, fontSize: 12, lineHeight: 16 }}>{label}</Text>
      )}
    </Pressable>
  );
}
