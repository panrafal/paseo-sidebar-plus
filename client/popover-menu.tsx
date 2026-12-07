import type { PluginTheme } from "@getpaseo/plugin";
import { Icon, Modal as SheetModal, TextInput } from "@getpaseo/plugin/client/ui";
import { type ReactNode, createContext, useContext, useEffect, useRef, useState } from "react";
import { Modal, type TextInput as NativeTextInput, Pressable, ScrollView, Text, View, type ViewStyle, useWindowDimensions } from "react-native";
import { placeholderColor } from "./form-controls";
import { Button } from "./group-editor";
import { useT } from "./i18n";
import { useBlurOpenerOnClose, useContextMenu, useEscapeKey, useShieldFocus } from "./web";

/**
 * Where a menu opens from, in window coordinates (`measureInWindow`, or the pointer of a right-click).
 * A point (zero width and height) opens the menu at the pointer; a box opens it below the box, right-aligned.
 */
export interface MenuAnchor {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Measures a trigger in window coordinates and hands the anchor on; null when there is nothing to measure. */
export function measureAnchor(node: View | null, then: (anchor: MenuAnchor | null) => void): void {
  if (!node || typeof node.measureInWindow !== "function") {
    then(null);
    return;
  }
  node.measureInWindow((x, y, width, height) => then({ x, y, width, height }));
}

/**
 * How a menu shows: an anchored popover (pointer layouts) or the SDK modal, which is a bottom sheet on
 * compact layouts (touch). Menu content reads it to size its rows.
 */
export type MenuPresentation = "popover" | "sheet";

const PresentationContext = createContext<MenuPresentation>("sheet");

export function useMenuPresentation(): MenuPresentation {
  return useContext(PresentationContext);
}

/** Popover width, as Paseo's sidebar menus. */
const MENU_WIDTH = 260;
/** Space kept between the popover and the window edges. */
const WINDOW_MARGIN = 8;
/** Space between the trigger and the popover. */
const ANCHOR_GAP = 4;
/** Vertical inset above the first row and below the last (Paseo's `MenuPage`). */
const PAGE_INSET = 4;

/** Popover row metrics, as Paseo's menu rows on pointer layouts: 28px tall, the fill inset 4px from the edges. */
const POPOVER_ROW = { minHeight: 28, marginHorizontal: 4, paddingHorizontal: 8, gap: 8, borderRadius: 6 } as const;
/** Sheet row metrics: the larger touch rows the menus had in the modal. */
const SHEET_ROW = { minHeight: 36, marginHorizontal: 0, paddingHorizontal: 10, gap: 10, borderRadius: 8 } as const;

export function menuRowMetrics(presentation: MenuPresentation) {
  return presentation === "popover" ? POPOVER_ROW : SHEET_ROW;
}

/**
 * A menu: one item list rendered into the container that suits the layout.
 *
 * - Pointer layouts (`touch` false): a popover anchored to `anchor` (the ⋮ button, or the pointer of a
 *   right-click), 260px wide, below the trigger and right-aligned to it (`align` "start": left-aligned and at
 *   least as wide, a dropdown), flipping above or left and clamped so it stays on screen. No title or close button; a press outside, Escape, or an action closes it.
 *   Sub-pages show a back row (`onBack`) with the page title at the top.
 * - Touch layouts: the SDK modal (a bottom sheet on compact layouts), titled, with a back button for sub-pages.
 *
 * The popover is a transparent React Native `Modal`, which keeps React context (react-native-web portals it),
 * so hooks inside the items keep working. Render it outside the rows: a portal still bubbles React events to
 * its React ancestors, and a row's press handler there would see presses on the menu.
 */
export function ActionMenu({
  open,
  touch,
  anchor,
  title,
  onBack,
  onClose,
  theme,
  align = "end",
  overModal = false,
  children,
}: {
  open: boolean;
  touch: boolean;
  anchor: MenuAnchor | null;
  /** Popover: "end" right-aligns it to a box anchor (a ⋮ menu); "start" drops it down from the box's left edge. */
  align?: "start" | "end";
  /**
   * The menu opens from inside a host modal (the group editor): the popover shields its focus from the modal's
   * focus trap (`useShieldFocus`). The modal still takes Escape first; its owner closes the menu instead of itself.
   */
  overModal?: boolean;
  /** Sheet title; the popover shows it only on sub-pages, in the back row, and names the menu for assistive tech. */
  title: string;
  /** Set on a sub-page: returns to the previous page. */
  onBack?: () => void;
  onClose(): void;
  theme: PluginTheme;
  children: ReactNode;
}) {
  if (touch)
    return (
      <SheetModal
        title={title}
        icon={onBack ? <BackButton onPress={onBack} theme={theme} /> : undefined}
        open={open}
        onOpenChange={(next) => {
          if (!next) onClose();
        }}
      >
        <SheetModal.Content contentContainerStyle={{ paddingHorizontal: 12, paddingVertical: 12, gap: 2 }}>
          <PresentationContext.Provider value="sheet">{children}</PresentationContext.Provider>
        </SheetModal.Content>
      </SheetModal>
    );
  if (!open) return null;
  return (
    <Popover anchor={anchor} align={align} overModal={overModal} label={title} onClose={onClose} theme={theme}>
      {onBack ? <BackRow title={title} onPress={onBack} theme={theme} /> : null}
      {onBack ? <MenuSeparator theme={theme} /> : null}
      {children}
    </Popover>
  );
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(value, max));
}

function Popover({
  anchor,
  align,
  overModal,
  label,
  onClose,
  theme,
  children,
}: {
  anchor: MenuAnchor | null;
  align: "start" | "end";
  overModal: boolean;
  label: string;
  onClose(): void;
  theme: PluginTheme;
  children: ReactNode;
}) {
  const screen = useWindowDimensions();
  /** Natural content height, border included; null until measured (the surface stays invisible until then). */
  const [contentHeight, setContentHeight] = useState<number | null>(null);
  /**
   * Whether the popover opened above its anchor. Chosen at the first placement and held while it stays open,
   * so a page that grows (typing in the labels search) does not jump to the other side under the pointer.
   */
  const above = useRef<boolean | null>(null);
  useEffect(() => {
    above.current = null;
  }, [anchor]);
  useEscapeKey(true, onClose);
  useBlurOpenerOnClose();
  // Right-clicking outside closes the menu instead of showing the browser's menu over it.
  const backdropRef = useContextMenu(onClose);
  const overlayRef = useRef<View>(null);
  useShieldFocus(overlayRef, overModal);

  const point = anchor !== null && anchor.width === 0 && anchor.height === 0;
  const dropdown = align === "start" && anchor !== null && !point;
  const width = Math.min(dropdown ? Math.max(MENU_WIDTH, anchor.width) : MENU_WIDTH, screen.width - 2 * WINDOW_MARGIN);
  const maxHeight = Math.max(0, screen.height - 2 * WINDOW_MARGIN);
  const height = Math.min(contentHeight ?? 0, maxHeight);
  let left: number;
  let top: number;
  if (!anchor) {
    // Nothing to anchor to (a trigger that could not be measured): center it.
    left = (screen.width - width) / 2;
    top = (screen.height - height) / 2;
  } else {
    left = point || dropdown ? anchor.x : anchor.x + anchor.width - width;
    // A right-click near the right edge opens to the left of the pointer.
    if (point && left + width > screen.width - WINDOW_MARGIN) left = anchor.x - width;
    const below = anchor.y + anchor.height + (point ? 0 : ANCHOR_GAP);
    const aboveTop = anchor.y - (point ? 0 : ANCHOR_GAP) - height;
    if (above.current === null && contentHeight !== null) {
      const spaceBelow = screen.height - WINDOW_MARGIN - below;
      const spaceAbove = anchor.y - WINDOW_MARGIN;
      above.current = height > spaceBelow && spaceAbove > spaceBelow;
    }
    top = above.current ? aboveTop : below;
  }
  left = clamp(left, WINDOW_MARGIN, Math.max(WINDOW_MARGIN, screen.width - WINDOW_MARGIN - width));
  top = clamp(top, WINDOW_MARGIN, Math.max(WINDOW_MARGIN, screen.height - WINDOW_MARGIN - height));

  const surface: ViewStyle = {
    position: "absolute",
    left,
    top,
    width,
    maxHeight,
    backgroundColor: theme.colors.surface1,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: 8,
    overflow: "hidden",
    // The plugin theme has no shadow token; Paseo's menus use a soft black shadow on every theme.
    shadowColor: "#000",
    shadowOpacity: 0.2,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
    elevation: 8,
    // Invisible until measured, so it never flashes at the wrong spot.
    opacity: contentHeight === null ? 0 : 1,
  };
  return (
    <Modal transparent visible animationType="none" onRequestClose={onClose} supportedOrientations={["portrait", "landscape"]}>
      {/* One view around backdrop and surface: what the focus shield covers (`overModal`). */}
      <View ref={overlayRef} pointerEvents="box-none" style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }}>
        <Pressable
          ref={backdropRef}
          accessible={false}
          onPress={onClose}
          style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }}
        />
        <View accessibilityRole="menu" accessibilityLabel={label} style={surface}>
          <ScrollView
            style={{ flexGrow: 0, flexShrink: 1 }}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ paddingVertical: PAGE_INSET }}
            onContentSizeChange={(_, contentSize) => {
              const next = contentSize + 2;
              setContentHeight((current) => (current !== null && Math.abs(current - next) < 0.5 ? current : next));
            }}
          >
            <PresentationContext.Provider value="popover">{children}</PresentationContext.Provider>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

/** Popover sub-page header: back chevron and the page title, as one row that returns to the previous page. */
function BackRow({ title, onPress, theme }: { title: string; onPress(): void; theme: PluginTheme }) {
  const t = useT();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("common.back")}
      onPress={onPress}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
        ...POPOVER_ROW,
        flexDirection: "row",
        alignItems: "center",
        backgroundColor: pressed || hovered ? theme.colors.surface2 : "transparent",
      })}
    >
      <View style={{ width: 16, alignItems: "center" }}>
        <Icon name="ChevronLeft" color={theme.colors.foregroundMuted} size={14} />
      </View>
      <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, color: theme.colors.foreground, fontSize: 13, lineHeight: 18, fontWeight: "600" }}>
        {title}
      </Text>
    </Pressable>
  );
}

/** Sheet title back button (‹), for sub-pages of a menu shown in the SDK modal. */
export function BackButton({ onPress, theme }: { onPress(): void; theme: PluginTheme }) {
  const t = useT();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("common.back")}
      onPress={onPress}
      hitSlop={8}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
        width: 24,
        height: 24,
        borderRadius: 6,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: pressed || hovered ? theme.colors.surface2 : "transparent",
      })}
    >
      <Icon name="ChevronLeft" color={theme.colors.foreground} size={16} />
    </Pressable>
  );
}

/**
 * A menu row: leading icon, label, optional trailing content. Sized for the container it renders in
 * (`useMenuPresentation`): Paseo's 28px pointer rows in the popover, larger rows in the sheet.
 */
export function MenuItem({
  label,
  icon,
  leading,
  content,
  onPress,
  theme,
  disabled = false,
  trailing,
  role = "button",
  checked,
  danger = false,
  iconColor,
  labelColor,
  indent = 0,
}: {
  label: string;
  icon: string | null;
  /** Replaces the leading icon (a group's icon or color dot). */
  leading?: ReactNode;
  /** Replaces the label text (a label badge); `label` still names the row for assistive tech. */
  content?: ReactNode;
  onPress(): void;
  theme: PluginTheme;
  disabled?: boolean;
  trailing?: ReactNode;
  role?: "button" | "checkbox" | "radio";
  /** Checkbox: ticked; radio: the chosen option (shows a trailing check). */
  checked?: boolean;
  /** Danger color for destructive actions. */
  danger?: boolean;
  /** Overrides the leading icon color. */
  iconColor?: string;
  /** Overrides the label color (a group's set color). */
  labelColor?: string;
  /** Extra left padding (subgroups under their group). */
  indent?: number;
}) {
  const row = menuRowMetrics(useMenuPresentation());
  const color = danger ? theme.colors.statusDanger : theme.colors.foreground;
  const leadingContent =
    leading ?? (icon ? <Icon name={icon} color={iconColor ?? (danger ? color : theme.colors.foregroundMuted)} size={14} /> : null);
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityLabel={label}
      accessibilityState={role === "button" ? { disabled } : { checked, selected: role === "radio" ? checked : undefined, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
        ...row,
        paddingLeft: row.paddingHorizontal + indent,
        flexDirection: "row",
        alignItems: "center",
        backgroundColor: pressed || hovered ? theme.colors.surface2 : "transparent",
        // A chosen radio option stays legible while the list is disabled (saving).
        opacity: disabled && !(role === "radio" && checked) ? 0.5 : 1,
      })}
    >
      {leadingContent ? <View style={{ width: 18, alignItems: "center" }}>{leadingContent}</View> : null}
      {content !== undefined ? (
        <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center" }}>{content}</View>
      ) : (
        <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, color: labelColor ?? color, fontSize: 13, lineHeight: 18 }}>
          {label}
        </Text>
      )}
      {trailing}
      {role === "radio" && checked ? <Icon name="Check" color={theme.colors.foreground} size={14} /> : null}
    </Pressable>
  );
}

/** A rule between groups of rows; full width in the popover, as in Paseo's menus. */
export function MenuSeparator({ theme }: { theme: PluginTheme }) {
  return <View style={{ height: 1, backgroundColor: theme.colors.border, marginVertical: useMenuPresentation() === "popover" ? 4 : 6 }} />;
}

/** Padding for free content in a menu page (confirmation text, a form), lined up with the row labels. */
function useBlockPadding(): ViewStyle {
  return useMenuPresentation() === "popover"
    ? { paddingHorizontal: 12, paddingVertical: 6 }
    : { paddingHorizontal: 8, paddingVertical: 4 };
}

/** A confirmation page: the question, then Cancel and the confirming button. */
export function MenuConfirm({
  message,
  confirmLabel,
  tone = "danger",
  disabled = false,
  onCancel,
  onConfirm,
  theme,
}: {
  message: string;
  confirmLabel: string;
  tone?: "primary" | "danger";
  disabled?: boolean;
  onCancel(): void;
  onConfirm(): void;
  theme: PluginTheme;
}) {
  const t = useT();
  return (
    <View style={{ gap: 12, ...useBlockPadding() }}>
      <Text style={{ color: theme.colors.foreground, fontSize: 13, lineHeight: 18 }}>{message}</Text>
      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
        <Button label={t("common.cancel")} onPress={onCancel} theme={theme} />
        <Button label={confirmLabel} tone={tone} disabled={disabled} onPress={onConfirm} theme={theme} />
      </View>
    </View>
  );
}

/** Free content in a menu page (a small form), with the page's padding. */
export function MenuBlock({ children }: { children: ReactNode }) {
  return <View style={{ gap: 12, ...useBlockPadding() }}>{children}</View>;
}

/** An error line under the menu rows. */
export function MenuError({ message, theme }: { message: string | null | undefined; theme: PluginTheme }) {
  const row = menuRowMetrics(useMenuPresentation());
  if (!message) return null;
  return (
    <Text
      style={{
        color: theme.colors.statusDanger,
        fontSize: 12,
        lineHeight: 16,
        marginTop: 6,
        marginBottom: 2,
        paddingHorizontal: row.marginHorizontal + row.paddingHorizontal,
      }}
    >
      {message}
    </Text>
  );
}

/** A text field in a menu (the labels search, the rename field), its text on the row labels' rail. */
export function MenuTextField({
  value,
  onChangeText,
  onSubmitEditing,
  placeholder,
  accessibilityLabel,
  maxLength,
  selectTextOnFocus,
  theme,
}: {
  value: string;
  onChangeText(text: string): void;
  onSubmitEditing(): void;
  placeholder: string;
  accessibilityLabel: string;
  maxLength: number;
  selectTextOnFocus?: boolean;
  theme: PluginTheme;
}) {
  const presentation = useMenuPresentation();
  const row = menuRowMetrics(presentation);
  const input = useRef<NativeTextInput>(null);
  // In a popover over the group editor, autoFocus loses to the editor modal's focus handling: focus once settled.
  useEffect(() => {
    const timer = setTimeout(() => input.current?.focus(), 50);
    return () => clearTimeout(timer);
  }, []);
  return (
    <View style={{ marginHorizontal: row.marginHorizontal, paddingBottom: presentation === "popover" ? 4 : 6 }}>
      <TextInput
        ref={input}
        value={value}
        onChangeText={onChangeText}
        onSubmitEditing={onSubmitEditing}
        placeholder={placeholder}
        placeholderTextColor={placeholderColor(theme)}
        maxLength={maxLength}
        autoFocus
        selectTextOnFocus={selectTextOnFocus}
        accessibilityLabel={accessibilityLabel}
        style={{
          minHeight: presentation === "popover" ? 28 : 34,
          // 1px border + padding puts the text where row labels start.
          paddingHorizontal: row.paddingHorizontal - 1,
          paddingVertical: 0,
          borderRadius: row.borderRadius,
          borderWidth: 1,
          borderColor: theme.colors.border,
          backgroundColor: presentation === "popover" ? theme.colors.surface2 : theme.colors.surface1,
          color: theme.colors.foreground,
          fontSize: 13,
        }}
      />
    </View>
  );
}
