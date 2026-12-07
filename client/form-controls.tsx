import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { type ReactNode, useEffect, useRef } from "react";
import { Animated, Easing, Platform, Pressable, Text, View } from "react-native";
import { sidebarColors, themeScheme } from "./fork-sdk";
import { type MessageKey, useT } from "./i18n";

/**
 * Form controls shared by the display preferences and the group editor: an iOS-style segmented control and
 * switch row, and the multi-select pieces of the filters (a disclosure row, choices, and a summary).
 */

export interface Option<Value extends string> {
  readonly label: MessageKey;
  readonly value: Value;
}

/** Height of an option row. */
export const ROW_HEIGHT = 34;
/** Every segmented control has the same width, split evenly between its segments. */
export const SEGMENTED_WIDTH = 228;
/** Rows with four segments (Order, Indentation) take the width the other rows leave unused. */
export const WIDE_SEGMENTED_WIDTH = 268;

/** Blend a theme color toward transparent. Non-hex colors fall back to the solid color. */
function withAlpha(color: string, alpha: number): string {
  if (!/^#[0-9a-f]{6}$/i.test(color)) return color;
  return `${color}${Math.round(alpha * 255)
    .toString(16)
    .padStart(2, "0")}`;
}

/** Opacity of a text field's placeholder over the extra-muted foreground. */
const PLACEHOLDER_ALPHA = 0.6;

/**
 * A text field's placeholder color: the extra-muted foreground (`sidebarColors(theme).tertiary`) faded, so an
 * example never reads as an entered value. `#rgb`, `#rrggbb` and `rgb()` colors fade; others stay solid.
 */
export function placeholderColor(theme: PluginTheme): string {
  const color = sidebarColors(theme).tertiary.trim();
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(color);
  if (short) return withAlpha(`#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`, PLACEHOLDER_ALPHA);
  const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/i.exec(color);
  if (rgb) {
    const base = rgb[4] === undefined ? 1 : rgb[4].endsWith("%") ? Number.parseFloat(rgb[4]) / 100 : Number.parseFloat(rgb[4]);
    return `rgba(${rgb[1]}, ${rgb[2]}, ${rgb[3]}, ${Math.round(base * PLACEHOLDER_ALPHA * 1000) / 1000})`;
  }
  return withAlpha(color, PLACEHOLDER_ALPHA);
}

/** True when the theme is dark (see `themeScheme`). */
function isDarkTheme(theme: PluginTheme): boolean {
  return themeScheme(theme) === "dark";
}

/** iOS look: a raised surface is a light gray in dark mode and white with a soft shadow in light mode. */
function raisedStyle(theme: PluginTheme, darkAlpha: number) {
  const dark = isDarkTheme(theme);
  return {
    backgroundColor: dark ? withAlpha(theme.colors.foreground, darkAlpha) : theme.colors.surface0,
    shadowColor: theme.colors.foreground,
    shadowOpacity: dark ? 0 : 0.12,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
    elevation: dark ? 0 : 2,
  } as const;
}

const USE_NATIVE_DRIVER = Platform.OS !== "web";
const SLIDE = { duration: 200, easing: Easing.out(Easing.cubic), useNativeDriver: USE_NATIVE_DRIVER };

const TRACK_PADDING = 2;
const TRACK_HEIGHT = 28;

/** iOS segmented control: gray track, raised thumb that slides to the selection, equal-width segments. */
export function Segmented<Value extends string>({
  options,
  value,
  onChange,
  disabled,
  theme,
  label,
  width = SEGMENTED_WIDTH,
}: {
  options: readonly Option<Value>[];
  value: Value;
  onChange(value: Value): void;
  disabled: boolean;
  theme: PluginTheme;
  label: string;
  /** Overrides the shared width, for controls with more options than the rest. */
  width?: number;
}) {
  const t = useT();
  const segmentWidth = (width - TRACK_PADDING * 2) / options.length;
  const selectedIndex = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  );
  const position = useRef(new Animated.Value(selectedIndex)).current;
  useEffect(() => {
    Animated.timing(position, { ...SLIDE, toValue: selectedIndex }).start();
  }, [position, selectedIndex]);
  const dark = isDarkTheme(theme);
  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={label}
      style={{
        width,
        height: TRACK_HEIGHT,
        flexDirection: "row",
        padding: TRACK_PADDING,
        borderRadius: 9,
        backgroundColor: withAlpha(theme.colors.foreground, dark ? 0.1 : 0.06),
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <Animated.View
        pointerEvents="none"
        style={[
          raisedStyle(theme, 0.22),
          {
            position: "absolute",
            top: TRACK_PADDING,
            left: TRACK_PADDING,
            width: segmentWidth,
            height: TRACK_HEIGHT - TRACK_PADDING * 2,
            borderRadius: 7,
            transform: [
              {
                translateX: position.interpolate({
                  inputRange: [0, Math.max(1, options.length - 1)],
                  outputRange: [0, segmentWidth * Math.max(1, options.length - 1)],
                }),
              },
            ],
          },
        ]}
      />
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="radio"
            accessibilityState={{ selected, disabled }}
            accessibilityLabel={t("a11y.option", { name: label, value: t(option.label) })}
            disabled={disabled}
            onPress={() => {
              if (!selected) onChange(option.value);
            }}
            style={({ pressed }) => ({
              width: segmentWidth,
              alignItems: "center",
              justifyContent: "center",
              opacity: pressed && !selected ? 0.5 : 1,
            })}
          >
            <Text
              numberOfLines={1}
              style={{
                fontSize: 13,
                lineHeight: 18,
                fontWeight: selected ? "600" : "500",
                color: theme.colors.foreground,
              }}
            >
              {t(option.label)}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const SWITCH_WIDTH = 42;
const SWITCH_HEIGHT = 26;
const KNOB_SIZE = 22;

/** iOS switch row: label on the left, track and sliding knob on the right. */
export function SwitchRow({
  label,
  value,
  onChange,
  disabled,
  theme,
}: {
  label: string;
  value: boolean;
  onChange(value: boolean): void;
  disabled: boolean;
  theme: PluginTheme;
}) {
  const progress = useRef(new Animated.Value(value ? 1 : 0)).current;
  useEffect(() => {
    Animated.timing(progress, { ...SLIDE, toValue: value ? 1 : 0 }).start();
  }, [progress, value]);
  const dark = isDarkTheme(theme);
  const travel = SWITCH_WIDTH - KNOB_SIZE - 4;
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked: value, disabled }}
      accessibilityLabel={label}
      disabled={disabled}
      onPress={() => onChange(!value)}
      style={{
        minHeight: ROW_HEIGHT,
        marginVertical: 2,
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, color: theme.colors.foreground, fontSize: 13 }}>
        {label}
      </Text>
      <View
        style={{
          width: SWITCH_WIDTH,
          height: SWITCH_HEIGHT,
          borderRadius: SWITCH_HEIGHT / 2,
          padding: 2,
          justifyContent: "center",
          backgroundColor: value ? theme.colors.accent : withAlpha(theme.colors.foreground, dark ? 0.16 : 0.1),
        }}
      >
        <Animated.View
          style={[
            raisedStyle(theme, 1),
            {
              width: KNOB_SIZE,
              height: KNOB_SIZE,
              borderRadius: KNOB_SIZE / 2,
              transform: [{ translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [0, travel] }) }],
            },
          ]}
        />
      </View>
    </Pressable>
  );
}

/** A filter's heading row: name, current selection, and a chevron that shows or hides its choices. */
export function FilterDisclosure({
  label,
  summary,
  active,
  expanded,
  onToggle,
  disabled,
  theme,
  accessibilityLabel,
}: {
  label: string;
  summary: string;
  active: boolean;
  expanded: boolean;
  onToggle(): void;
  disabled: boolean;
  theme: PluginTheme;
  accessibilityLabel?: string;
}) {
  const t = useT();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? t("a11y.filter", { name: label, value: summary })}
      accessibilityState={{ expanded, disabled }}
      disabled={disabled}
      onPress={onToggle}
      style={({ pressed }) => ({
        minHeight: ROW_HEIGHT,
        marginVertical: 2,
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        opacity: disabled ? 0.5 : pressed ? 0.6 : 1,
      })}
    >
      <Text numberOfLines={1} style={{ color: theme.colors.foreground, fontSize: 13 }}>
        {label}
      </Text>
      <Text
        numberOfLines={1}
        style={{
          flex: 1,
          minWidth: 0,
          textAlign: "right",
          color: active ? theme.colors.accent : theme.colors.foregroundMuted,
          fontSize: 13,
        }}
      >
        {summary}
      </Text>
      <Icon name={expanded ? "ChevronDown" : "ChevronRight"} color={theme.colors.foregroundMuted} size={14} />
    </Pressable>
  );
}

/** One filter choice: optional leading icon, name (or `content`), optional muted detail, and a check when selected. */
export function FilterChoice({
  label,
  icon,
  content,
  detail,
  selected,
  onPress,
  disabled,
  theme,
}: {
  label: string;
  icon?: string;
  /** Replaces the name text (a label badge); `label` still names the choice for assistive tech. */
  content?: ReactNode;
  detail?: string;
  selected: boolean;
  onPress(): void;
  disabled: boolean;
  theme: PluginTheme;
}) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityState={{ checked: selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 30,
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        opacity: disabled ? 0.5 : pressed ? 0.6 : 1,
      })}
    >
      {icon ? <Icon name={icon} color={theme.colors.foregroundMuted} size={13} /> : null}
      {content !== undefined ? (
        <View style={{ flexShrink: 1, minWidth: 0, flexDirection: "row", alignItems: "center" }}>{content}</View>
      ) : (
        <Text numberOfLines={1} style={{ flexShrink: 1, color: theme.colors.foreground, fontSize: 13 }}>
          {label}
        </Text>
      )}
      <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, color: theme.colors.foregroundMuted, fontSize: 12 }}>
        {detail ?? ""}
      </Text>
      <View style={{ width: 16, alignItems: "center" }}>
        {selected ? <Icon name="Check" color={theme.colors.accent} size={14} /> : null}
      </View>
    </Pressable>
  );
}

/** "All", one name, or a count. */
export function filterSummary(
  selected: readonly string[],
  all: string,
  nameOf: (key: string) => string,
  countOf: (count: number) => string,
): string {
  if (selected.length === 0) return all;
  if (selected.length === 1) return nameOf(selected[0]);
  return countOf(selected.length);
}
