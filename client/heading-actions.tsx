import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useRef } from "react";
import { Pressable, View } from "react-native";
import type { WorkspaceIndicator } from "@getpaseo/plugin";
import { CountChip, CountColumn, LEAD_SPACE } from "./count-chip";
import { type HoverReveal, useClearOnUnmount } from "./hover-reveal";
import { type MenuAnchor, measureAnchor } from "./popover-menu";
import { UrgentDot } from "./urgent-status";

/**
 * Size of a heading's trailing icon buttons (+ and ⋮). Matches the view header buttons, so with the
 * same right padding the ⋮ lines up under the view options button and is easy to tap on touch.
 */
export const HEADING_BUTTON = 28;
/** Pulls the buttons into the heading's padding so the larger target keeps the heading height. */
const HEADING_BUTTON_INSET = -3;
/** Space between a heading's trailing buttons, as between the view header buttons. */
const BUTTON_GAP = 2;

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
  theme,
}: {
  action: HeadingAction;
  visible: boolean;
  reveal?: HoverReveal;
  theme: PluginTheme;
}) {
  useClearOnUnmount(reveal, action.id);
  const ref = useRef<View>(null);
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
 * `status` (a collapsed heading's most urgent workspace status) shows as a dot right before the count, and
 * hides with it on hover.
 */
export function HeadingTrailing({
  count,
  actions,
  touch,
  reveal,
  countColumn = true,
  status = null,
  theme,
}: {
  /** null: the heading shows no count. */
  count: number | null;
  /** Status dot shown before the count; null shows none. */
  status?: WorkspaceIndicator | null;
  actions: readonly HeadingAction[];
  touch: boolean;
  reveal: HoverReveal;
  /** Touch: center the count in a button-wide column (headings with one button) rather than a bare chip. */
  countColumn?: boolean;
  theme: PluginTheme;
}) {
  const lead = status && count !== null ? <UrgentDot indicator={status} theme={theme} /> : undefined;
  // The dot takes no layout space of its own: keep its room free before the trailing part.
  const leadRoom = lead ? LEAD_SPACE : 0;
  if (touch)
    return (
      <View style={{ flexDirection: "row", alignItems: "center", gap: BUTTON_GAP, marginLeft: leadRoom }}>
        {count === null ? null : countColumn ? (
          <CountColumn count={count} lead={lead} theme={theme} />
        ) : (
          <CountChip count={count} lead={lead} theme={theme} />
        )}
        {actions.map((action) => (
          <HeadingButton key={action.id} action={action} visible theme={theme} />
        ))}
      </View>
    );
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: BUTTON_GAP, marginLeft: leadRoom }}>
      {actions.map((action) => (
        <HeadingButton key={action.id} action={action} visible={reveal.revealed} reveal={reveal} theme={theme} />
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
          <CountChip count={count} lead={lead} theme={theme} />
        </View>
      ) : null}
    </View>
  );
}
