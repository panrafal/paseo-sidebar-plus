import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { createContext, useContext } from "react";
import { Pressable, View } from "react-native";
import { isRangeSelectPress, isSelectModifierPress } from "./web";

/** A checkbox's state: every workspace under it selected, some of them, or none. */
export type CheckState = "checked" | "mixed" | "unchecked";

/**
 * Selection mode, as rows read it: the selected workspace keys and the toggle of one. Null outside selection mode
 * (no provider), where rows behave as usual.
 */
export interface RowSelection {
  readonly selected: ReadonlySet<string>;
  toggle(workspaceKey: string, rowId?: string): void;
}

export const RowSelectionContext = createContext<RowSelection | null>(null);

/** The view's selection mode for rows; null when the list is not selecting. */
export function useRowSelection(): RowSelection | null {
  return useContext(RowSelectionContext);
}

/**
 * Cmd/Ctrl+click (web): toggles the given workspaces in the selection, entering selection mode first when the list is
 * not selecting (see `pressOrSelect`). Provided by the view whether or not it is selecting.
 */
export type ModifierSelect = (workspaceKeys: readonly string[], mode?: SelectMode, at?: SelectTarget) => void;

/** Which place in the list a selection click was on: a row (`rowId`) or a heading (`spanId`, see `headingSpans`). */
export interface SelectTarget {
  readonly rowId?: string;
  readonly spanId?: string;
}

/** The row id of the row being drawn, so its clicks say which of a workspace's places they were on. */
export const RowIdContext = createContext<string | null>(null);

/** A modifier click: Cmd/Ctrl toggles the item; Shift selects (or deselects) everything from the anchor to it. */
export type SelectMode = "toggle" | "range";

export const ModifierSelectContext = createContext<ModifierSelect | null>(null);

/** The view's Cmd/Ctrl+click selection, for rows. */
export function useModifierSelect(): ModifierSelect | null {
  return useContext(ModifierSelectContext);
}

/**
 * A press handler that runs `select` for a press with the selection modifier held (⌘ or Ctrl, web; see
 * `isSelectModifierPress`) and `press` for any other press. `select` null: every press runs `press`.
 */
export function pressOrSelect(
  press: () => void,
  select: ((mode: SelectMode) => void) | null | undefined,
): (event: unknown) => void {
  return (event) => {
    if (select && isRangeSelectPress(event)) select("range");
    else if (select && isSelectModifierPress(event)) select("toggle");
    else press();
  };
}

/** A heading's checkbox in selection mode: its state over the workspaces under it, and what pressing it does. */
export interface HeadingCheck {
  readonly state: CheckState;
  /** Selects every workspace under the heading unless all are selected, else deselects them all. */
  /** Shift+press (`event`) selects the range from the anchor, as Shift+click on a heading does. */
  onPress(event?: unknown): void;
  /** Names the checkbox for assistive tech. */
  readonly label: string;
}

/** The state of a checkbox over `keys`: checked when every one is selected, mixed when some are, else unchecked. */
export function checkStateOf(keys: readonly string[], selected: ReadonlySet<string>): CheckState {
  let some = false;
  let all = keys.length > 0;
  for (const key of keys) {
    if (selected.has(key)) some = true;
    else all = false;
    if (some && !all) return "mixed";
  }
  return all ? "checked" : some ? "mixed" : "unchecked";
}

/** Paseo's selection checkbox: 15px on pointer layouts, 18px on touch. */
export function checkboxSize(touch: boolean): number {
  return touch ? 18 : 15;
}

/**
 * The checkbox of Paseo's sidebar selection mode, drawn only (the row or heading handles the press): a small rounded
 * square with a 1.5px border; checked, filled with the accent and a check in the accent's foreground; mixed (some of a
 * heading's workspaces), filled with a dash.
 */
export function SelectionCheckbox({ state, touch, theme }: { state: CheckState; touch: boolean; theme: PluginTheme }) {
  const size = checkboxSize(touch);
  const filled = state !== "unchecked";
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: 3,
        borderWidth: 1.5,
        borderColor: filled ? theme.colors.accent : theme.colors.foregroundMuted,
        backgroundColor: filled ? theme.colors.accent : "transparent",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {state === "checked" ? (
        <Icon name="Check" color={theme.colors.accentForeground} size={size - 3} />
      ) : state === "mixed" ? (
        <Icon name="Minus" color={theme.colors.accentForeground} size={size - 3} />
      ) : null}
    </View>
  );
}

/** A heading's checkbox in its fold slot: presses select or deselect everything under the heading. */
export function HeadingCheckButton({
  check,
  width,
  touch,
  theme,
}: {
  check: HeadingCheck;
  width: number;
  touch: boolean;
  theme: PluginTheme;
}) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={check.label}
      accessibilityState={{ checked: check.state === "mixed" ? "mixed" : check.state === "checked" }}
      aria-checked={check.state === "mixed" ? "mixed" : check.state === "checked"}
      onPress={check.onPress}
      hitSlop={6}
      style={{ width, alignItems: "center", justifyContent: "center" }}
    >
      <SelectionCheckbox state={check.state} touch={touch} theme={theme} />
    </Pressable>
  );
}
