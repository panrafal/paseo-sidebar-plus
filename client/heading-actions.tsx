import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useRef } from "react";
import { Pressable, View } from "react-native";
import type { WorkspaceIndicator } from "@getpaseo/plugin";
import type { StatusCounts } from "../shared/list-model";
import { CountChip, CountColumn, StatusCountColumn } from "./count-chip";
import { type HoverReveal, useClearOnUnmount } from "./hover-reveal";
import { type MenuAnchor, measureAnchor } from "./popover-menu";
import { useStatusChip, useStatusCountChips } from "./urgent-status";

/**
 * Size of a heading's trailing icon buttons (+ and ⋮). Matches the view header buttons, so with the
 * same right padding the ⋮ lines up under the view options button and is easy to tap on touch.
 */
export const HEADING_BUTTON = 28;
/** Pulls the buttons into the heading's padding so the larger target keeps the heading height. */
const HEADING_BUTTON_INSET = -3;
/** Space between a heading's trailing buttons, as between the view header buttons. */
const BUTTON_GAP = 2;
/** Height a heading button takes in the layout (its inset pulls it into the heading's padding). */
const BUTTON_ROW_HEIGHT = HEADING_BUTTON + 2 * HEADING_BUTTON_INSET;

export interface HeadingAction {
  /** Name of the button in the heading's reveal state, unique within the heading. */
  readonly id: string;
  readonly icon: string;
  readonly label: string;
  /** `anchor`: the button in window coordinates, so a menu can open against it. */
  onPress(anchor: MenuAnchor | null): void;
}

/** A heading's trailing icon button. Reports its hover and focus to the heading, whose hover-out it fires on web. */
function HeadingButton({
  action,
  visible,
  reveal,
  inert = false,
  theme,
}: {
  action: HeadingAction;
  visible: boolean;
  reveal?: HoverReveal;
  /** Selection mode: an empty slot of the button's size, so the count stays where it was. */
  inert?: boolean;
  theme: PluginTheme;
}) {
  useClearOnUnmount(reveal, action.id);
  const ref = useRef<View>(null);
  if (inert) return <View style={{ width: HEADING_BUTTON, height: HEADING_BUTTON, marginVertical: HEADING_BUTTON_INSET }} />;
  return (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={action.label}
      {...reveal?.handlers(action.id)}
      onPress={() => measureAnchor(ref.current, action.onPress)}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
        width: HEADING_BUTTON,
        height: HEADING_BUTTON,
        marginVertical: HEADING_BUTTON_INSET,
        borderRadius: 6,
        alignItems: "center",
        justifyContent: "center",
        opacity: visible ? 1 : 0,
        backgroundColor: pressed || hovered ? theme.colors.surface2 : "transparent",
      })}
    >
      {({ hovered }: { pressed: boolean; hovered?: boolean }) => (
        <Icon name={action.icon} color={hovered ? theme.colors.foreground : theme.colors.foregroundMuted} size={14} />
      )}
    </Pressable>
  );
}

/**
 * The end of a heading: its item count and its buttons (+, ⋮).
 *
 * Pointer layouts, as in Paseo's sidebar: the buttons show only while the heading is hovered or has keyboard
 * focus, in place of the count, which then hides. The buttons keep their slot while hidden (transparent, still
 * focusable), so hovering never moves the title, and the count sits centered in the last button's column, the
 * same column on every heading. Touch layouts have no hover: count and buttons always show side by side.
 *
 * `status` (a collapsed heading's most urgent workspace status) tints the count chip (see `useStatusChip`); an
 * expanded heading's count is outlined instead of filled. `statusCounts` (a collapsed heading with "Count workspaces
 * by status") shows a chip per status instead (see `useStatusCountChips`); on pointer layouts the row of chips keeps
 * its width while the buttons show in its place, so a row wider than the buttons never moves the title.
 */
export function HeadingTrailing({
  count,
  actions,
  touch,
  reveal,
  countColumn = true,
  status = null,
  statusCounts = null,
  expanded = false,
  inert = false,
  theme,
}: {
  /**
   * Selection mode: the buttons are left out (their slots kept, so the count stays in its column) and the count shows
   * as when the heading is not hovered.
   */
  inert?: boolean;
  /** null: the heading shows no count. */
  count: number | null;
  /** Status the count chip is tinted with; null leaves it neutral. */
  status?: WorkspaceIndicator | null;
  /** Workspaces per status: shown as a chip per status instead of the count; null shows the count. */
  statusCounts?: StatusCounts | null;
  /** The heading is expanded: its count is an outlined chip rather than a filled one (see `CountChip`). */
  expanded?: boolean;
  actions: readonly HeadingAction[];
  touch: boolean;
  reveal: HoverReveal;
  /** Touch: center the count in a button-wide column (headings with one button) rather than a bare chip. */
  countColumn?: boolean;
  theme: PluginTheme;
}) {
  const chip = { ...useStatusChip(status, count ?? 0, theme), outlined: expanded };
  if (inert) reveal = { ...reveal, revealed: false };
  const perStatus = useStatusCountChips(statusCounts ?? {}, theme);
  const byStatus = count !== null && statusCounts !== null;
  if (touch)
    return (
      <View style={{ flexDirection: "row", alignItems: "center", gap: BUTTON_GAP }}>
        {count === null ? null : byStatus ? (
          <StatusCountColumn {...perStatus} column={countColumn} theme={theme} />
        ) : countColumn ? (
          <CountColumn count={count} {...chip} theme={theme} />
        ) : (
          <CountChip count={count} {...chip} theme={theme} />
        )}
        {actions.map((action) => (
          <HeadingButton key={action.id} action={action} visible inert={inert} theme={theme} />
        ))}
      </View>
    );
  if (byStatus)
    return (
      // The buttons, then the chips over them (pulled up by the buttons' height): the wider of the two sets the
      // width, so the chips stay drawn (transparent) while the buttons show, and nothing moves on hover.
      <View style={{ alignItems: "flex-end" }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: BUTTON_GAP }}>
          {/* Hovered, the chips stay, before the buttons (the same tree, so the buttons keep their hover). */}
          {reveal.revealed ? <StatusCountColumn {...perStatus} theme={theme} /> : null}
          {actions.map((action) => (
            <HeadingButton key={action.id} action={action} visible={reveal.revealed} reveal={reveal} inert={inert} theme={theme} />
          ))}
        </View>
        <View pointerEvents="none" style={{ marginTop: -BUTTON_ROW_HEIGHT, height: BUTTON_ROW_HEIGHT, justifyContent: "center" }}>
          <StatusCountColumn
            {...perStatus}
            accessibilityLabel={reveal.revealed ? undefined : perStatus.accessibilityLabel}
            // The column's width while not hovered; hovered, the chips show before the buttons instead.
            style={{ opacity: reveal.revealed ? 0 : 1 }}
            theme={theme}
          />
        </View>
      </View>
    );
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: BUTTON_GAP }}>
      {/* Hovered, the count stays, before the buttons (the same tree, so the buttons keep their hover). */}
      {count !== null && reveal.revealed ? <CountChip count={count} {...chip} theme={theme} /> : null}
      {actions.map((action) => (
        <HeadingButton key={action.id} action={action} visible={reveal.revealed} reveal={reveal} inert={inert} theme={theme} />
      ))}
      {count !== null && !reveal.revealed ? (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            top: 0,
            right: 0,
            bottom: 0,
            minWidth: HEADING_BUTTON,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <CountChip count={count} {...chip} theme={theme} />
        </View>
      ) : null}
    </View>
  );
}
