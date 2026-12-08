import type { PluginTheme, WorkspaceIndicator } from "@getpaseo/plugin";
import { Icon, Modal, TextInput } from "@getpaseo/plugin/client/ui";
import { type ReactNode, memo, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import type { HostColor } from "../shared/display-settings";
import type { Appearance } from "../shared/appearance";
import { mutedColor } from "../shared/color";
import { themeScheme } from "./fork-sdk";
import {
  BASE_GROUP_COLORS,
  CONDITION_FIELDS,
  type BaseGroupColor,
  type ChildTree,
  type Condition,
  DEFAULT_INCLUDE,
  MUTED_GROUP_COLORS,
  type Group,
  type GroupColor,
  type GroupIcon,
  isProjectGroup,
} from "../shared/groups";
import type { IncludeChoices, StatusCounts } from "../shared/list-model";
import { type GroupDraft, useGroups } from "./groups";
import { useDoublePress } from "./double-press";
import { type Option, Segmented, SwitchRow, placeholderColor } from "./form-controls";
import { HeadingTrailing } from "./heading-actions";
import { HoverFill, useHoverReveal } from "./hover-reveal";
import { includeHasPatternErrors, normalizeSections } from "../shared/auto-include";
import { IncludeFields } from "./include-editor";
import { LIST_INSET } from "../shared/display-settings";
import { ROW_PROJECT_ICON_SIZE, STATUS_SLOT_GAP, STATUS_SLOT_SIZE } from "./status-indicator";
import { useT } from "./i18n";
import { type HeadingCheck, HeadingCheckButton, type SelectMode, pressOrSelect } from "./selection-checkbox";
import type { MenuAnchor } from "./popover-menu";
import { APPLE_EMOJI_FONT, useContextMenu } from "./web";

/**
 * Display colors for named group colors, matching the Tailwind-named palette Paseo uses for labels.
 * Gray follows the theme so it stays legible in light and dark mode.
 */
const GROUP_COLOR_VALUES: Record<Exclude<BaseGroupColor, "gray">, string> = {
  red: "#ef4444",
  orange: "#f97316",
  yellow: "#eab308",
  green: "#22c55e",
  teal: "#14b8a6",
  blue: "#3b82f6",
  purple: "#a855f7",
  pink: "#ec4899",
};

/** Display color of a host tag: muted for none, the theme accent, or a group color. */
export function hostColorValue(color: HostColor, theme: PluginTheme): string {
  if (color === "none") return theme.colors.foregroundMuted;
  return color === "accent" ? theme.colors.accent : groupColorValue(color, theme);
}

/** The display color of a named color: the one mapping every tint (names, icons, chips, swatches) goes through. */
export function groupColorValue(color: GroupColor | null, theme: PluginTheme): string {
  if (!color || color === "gray") return theme.colors.foregroundMuted;
  if (color.endsWith("-muted")) {
    const base = color.slice(0, -"-muted".length) as Exclude<BaseGroupColor, "gray">;
    return mutedColor(GROUP_COLOR_VALUES[base], themeScheme(theme));
  }
  return GROUP_COLOR_VALUES[color as Exclude<BaseGroupColor, "gray">];
}

/** Curated Lucide icons offered in the picker (PascalCase export names). */
const LUCIDE_CHOICES = [
  "Folder",
  "FolderGit2",
  "FolderOpen",
  "FolderCode",
  "FolderKanban",
  "FolderTree",
  "FolderArchive",
  "FolderLock",
  "FolderHeart",
  "FolderCog",
  "Folders",
  "File",
  "FileText",
  "FileCode",
  "Files",
  "Notebook",
  "NotebookPen",
  "BookMarked",
  "Library",
  "ScrollText",
  "ClipboardList",
  "Briefcase",
  "Building2",
  "Code",
  "Terminal",
  "Rocket",
  "Star",
  "Pin",
  "Heart",
  "Flame",
  "Zap",
  "Bug",
  "Wrench",
  "FlaskConical",
  "BookOpen",
  "Globe",
  "Server",
  "Database",
  "Cloud",
  "Smartphone",
  "Layers",
  "Package",
  "Shield",
  "Users",
  "ShoppingCart",
  "CreditCard",
  "ChartColumn",
  "MessageSquare",
  "Mail",
  "Bot",
  "Sparkles",
  "Palette",
  "Image",
  "Video",
  "GraduationCap",
  "House",
  "Calendar",
  "Gamepad2",
  "GitBranch",
] as const;

/**
 * The marks the sidebar uses for workspace states, listed first in the icon grid so a group like "Needs review"
 * can carry the matching mark. Paseo draws some states as shapes; these are the closest Lucide glyphs: needs input
 * (alert), failed, unread/attention (filled dot), running (ring), pending checks, done/passed checks, idle (faint dot).
 */
const STATUS_ICON_CHOICES = [
  "CircleAlert",
  "CircleX",
  "CircleDot",
  "LoaderCircle",
  "CircleDashed",
  "CircleCheck",
  "Circle",
] as const;

/**
 * An emoji's font size relative to its icon box, so its visible glyph is about as large as a Lucide icon's in the
 * same box (a 16px box: about 14px across, 1px clear of each edge). Emoji glyphs are drawn wider and taller than
 * their font size: Apple Color Emoji (iOS, macOS) about 1.2 font sizes, starting a little left of the text origin;
 * Noto Color Emoji (Android, Linux) about 1.1. A native text view also clips what spills out of its frame, so the
 * iOS app keeps the glyph inside the box; on the web (the desktop app on macOS) nothing clips, and the glyph fills
 * the box so emoji icons read as large as the Lucide and project icons beside them.
 */
const EMOJI_SCALE = Platform.OS === "ios" ? 0.7 : APPLE_EMOJI_FONT ? 0.85 : 0.8;

/**
 * A group's icon: Lucide in the group color, or an emoji. Renders nothing when the group has no icon.
 *
 * An emoji takes a square box of `size`, like a Lucide icon: its text is drawn smaller than the box, on one line
 * exactly as tall as the box and centred in it, without Android's font padding or the system font scale. The text
 * box is at least the box wide and may grow past it (several emoji), spilling evenly; nothing around clips it.
 */
/** Opacity of an emoji icon on a muted heading (an emoji cannot be tinted grey). */
const MUTED_EMOJI_OPACITY = 0.45;

export function GroupIconView({
  icon,
  color,
  size,
  muted = false,
}: {
  icon: GroupIcon | null;
  color: string;
  size: number;
  /** A muted heading (see `Group.muteWhenEmpty`): a Lucide icon takes `color` (grey) anyway; an emoji fades. */
  muted?: boolean;
}) {
  if (!icon) return null;
  if (icon.kind === "lucide") return <Icon name={icon.name} color={color} size={size} />;
  return (
    // A row: on the main axis the text keeps its natural width rather than wrapping to the box.
    <View
      style={{
        width: size,
        height: size,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        overflow: "visible",
        opacity: muted ? MUTED_EMOJI_OPACITY : 1,
      }}
    >
      <Text
        allowFontScaling={false}
        style={{
          minWidth: size,
          fontSize: Math.round(size * EMOJI_SCALE),
          lineHeight: size,
          textAlign: "center",
          textAlignVertical: "center",
          includeFontPadding: false,
        }}
      >
        {icon.value}
      </Text>
    </View>
  );
}

/** The group's own "Group child workspaces": default follows its parent group, else the display preference. */
const CHILD_TREE_OPTIONS: readonly Option<ChildTree>[] = [
  { label: "options.default", value: "default" },
  { label: "options.always", value: "always" },
  { label: "options.never", value: "never" },
];
const EMPTY_DRAFT: GroupDraft = { name: "", color: null, icon: null, include: DEFAULT_INCLUDE, muteWhenEmpty: false, childTree: "default" };
const SWATCH = 24;
const ICON_CELL = 32;

function FieldLabel({ title, theme }: { title: string; theme: PluginTheme }) {
  return (
    <Text
      style={{
        color: theme.colors.foregroundMuted,
        fontSize: 11,
        lineHeight: 16,
        fontWeight: "600",
        letterSpacing: 0.6,
        textTransform: "uppercase",
        marginBottom: 6,
      }}
    >
      {title}
    </Text>
  );
}

export function Button({
  label,
  onPress,
  theme,
  tone = "default",
  disabled = false,
}: {
  label: string;
  onPress(): void;
  theme: PluginTheme;
  tone?: "default" | "primary" | "danger";
  disabled?: boolean;
}) {
  const background =
    tone === "primary" ? theme.colors.accent : tone === "danger" ? theme.colors.statusDanger : theme.colors.surface2;
  const foreground = tone === "default" ? theme.colors.foreground : theme.colors.accentForeground;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 32,
        paddingHorizontal: 14,
        borderRadius: 8,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: background,
        opacity: disabled ? 0.5 : pressed ? 0.8 : 1,
      })}
    >
      <Text style={{ color: foreground, fontSize: 13, lineHeight: 18, fontWeight: "600" }}>{label}</Text>
    </Pressable>
  );
}

/**
 * Color swatches and Lucide/emoji icon picker shared by the group, project, and Pinned editors.
 * `emoji` is the emoji input text, kept by the editor so it can reset on open.
 */
export function AppearanceFields({
  value,
  onChange,
  emoji,
  onEmojiChange,
  theme,
}: {
  value: Appearance;
  onChange(next: Appearance): void;
  emoji: string;
  onEmojiChange(text: string): void;
  theme: PluginTheme;
}) {
  const t = useT();
  const accent = groupColorValue(value.color, theme);
  const renderIconCell = (iconName: string | null) => {
    const selected = iconName ? value.icon?.kind === "lucide" && value.icon.name === iconName : !value.icon;
    const label = iconName ?? "none";
    return (
      <Pressable
        key={label}
        accessibilityRole="radio"
        accessibilityLabel={t("a11y.icon", { icon: iconName ?? t("editor.noIcon") })}
        accessibilityState={{ selected }}
        onPress={() => {
          onEmojiChange("");
          onChange({ ...value, icon: iconName ? { kind: "lucide", name: iconName } : null });
        }}
        style={({ pressed }) => ({
          width: ICON_CELL,
          height: ICON_CELL,
          borderRadius: 8,
          alignItems: "center",
          justifyContent: "center",
          borderWidth: 1,
          borderColor: selected ? (iconName ? accent : theme.colors.foregroundMuted) : "transparent",
          backgroundColor: pressed ? theme.colors.surface2 : "transparent",
        })}
      >
        <Icon name={iconName ?? "Ban"} color={iconName ? accent : theme.colors.foregroundMuted} size={16} />
      </Pressable>
    );
  };
  return (
    <>
      <View>
        <FieldLabel title={t("editor.color")} theme={theme} />
        {/* Full-strength colors, then each hue's muted twin under it (none and gray have none). */}
        <View style={{ gap: 6 }}>
          {[[null, ...BASE_GROUP_COLORS] as const, [null, null, ...MUTED_GROUP_COLORS] as const].map((row, rowIndex) => (
            <View key={rowIndex} style={{ flexDirection: "row", gap: 8 }}>
              {row.map((color, index) => {
                if (rowIndex === 1 && color === null)
                  return <View key={`gap${index}`} style={{ width: SWATCH + 6, height: SWATCH + 6 }} />;
                const selected = value.color === color;
                const label = color ?? "none";
                return (
                  <Pressable
                    key={label}
                    accessibilityRole="radio"
                    accessibilityLabel={t("a11y.color", { color: t(`colors.${label}`) })}
                    accessibilityState={{ selected }}
                    onPress={() => onChange({ ...value, color })}
                    style={{
                      width: SWATCH + 6,
                      height: SWATCH + 6,
                      borderRadius: (SWATCH + 6) / 2,
                      borderWidth: 2,
                      borderColor: selected ? (color ? groupColorValue(color, theme) : theme.colors.foregroundMuted) : "transparent",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <View
                      style={{
                        width: SWATCH,
                        height: SWATCH,
                        borderRadius: SWATCH / 2,
                        alignItems: "center",
                        justifyContent: "center",
                        backgroundColor: color ? groupColorValue(color, theme) : "transparent",
                        borderWidth: color ? 0 : 1,
                        borderColor: theme.colors.border,
                      }}
                    >
                      {color ? null : <Icon name="Ban" color={theme.colors.foregroundMuted} size={14} />}
                    </View>
                  </Pressable>
                );
              })}
            </View>
          ))}
        </View>
      </View>

      <View>
        <FieldLabel title={t("editor.icon")} theme={theme} />
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
          {[null, ...STATUS_ICON_CHOICES, ...LUCIDE_CHOICES].map((iconName) => renderIconCell(iconName))}
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10, marginTop: 10 }}>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>{t("editor.orEmoji")}</Text>
          <TextInput
            value={emoji}
            onChangeText={(text) => {
              onEmojiChange(text);
              const typed = text.trim();
              onChange({
                ...value,
                icon: typed ? { kind: "emoji", value: typed } : value.icon?.kind === "emoji" ? null : value.icon,
              });
            }}
            placeholder={t("common.example", { value: "🚀" })}
            placeholderTextColor={placeholderColor(theme)}
            maxLength={16}
            accessibilityLabel={t("editor.emojiIcon")}
            style={{
              width: 84,
              minHeight: 34,
              paddingHorizontal: 10,
              borderRadius: 8,
              borderWidth: 1,
              borderColor: value.icon?.kind === "emoji" ? theme.colors.foreground : theme.colors.border,
              backgroundColor: theme.colors.surface1,
              color: theme.colors.foreground,
              fontSize: 16,
              textAlign: "center",
            }}
          />
        </View>
      </View>
    </>
  );
}

/** The body of an `IsolatedModal`: what it shows now, and who re-renders when that changes. */
interface ModalBodyStore {
  body: ReactNode;
  readonly listeners: Set<() => void>;
  readonly subscribe: (listener: () => void) => () => void;
}

function createBodyStore(body: ReactNode): ModalBodyStore {
  const listeners = new Set<() => void>();
  return {
    body,
    listeners,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

function ModalBody({ store }: { store: ModalBodyStore }) {
  return <>{useSyncExternalStore(store.subscribe, () => store.body)}</>;
}

const ModalShell = memo(function ModalShell({
  title,
  open,
  onOpenChange,
  store,
}: {
  title: string;
  open: boolean;
  onOpenChange(open: boolean): void;
  store: ModalBodyStore;
}) {
  return (
    <Modal title={title} open={open} onOpenChange={onOpenChange}>
      <Modal.Content contentContainerStyle={EDITOR_CONTENT_STYLE}>
        <ModalBody store={store} />
      </Modal.Content>
    </Modal>
  );
});

const EDITOR_CONTENT_STYLE = { paddingHorizontal: 20, paddingVertical: 16, gap: 16 } as const;

/**
 * The SDK modal, re-rendered only when its title or `open` change: a change of `children` re-renders just the body
 * inside it. The host's dialog card takes a new ref on each of its renders, which re-registers its focus trap, and
 * that focuses the card's first button whenever focus is outside the card. A dropdown over the modal (the rule
 * builder's) is outside it, so every render of the parent (a workspace status tick re-renders the sidebar) took
 * focus out of a text field in the dropdown.
 */
function IsolatedModal({
  title,
  open,
  onOpenChange,
  children,
}: {
  title: string;
  open: boolean;
  onOpenChange(open: boolean): void;
  children: ReactNode;
}) {
  const [store] = useState(() => createBodyStore(children));
  const latest = useRef(onOpenChange);
  latest.current = onOpenChange;
  const stableOnOpenChange = useCallback((next: boolean) => latest.current(next), []);
  useLayoutEffect(() => {
    if (store.body === children) return;
    store.body = children;
    for (const listener of store.listeners) listener();
  });
  return <ModalShell title={title} open={open} onOpenChange={stableOnOpenChange} store={store} />;
}

/** The project a project group is created in, or shows under while edited. */
export interface EditorProject {
  /** Project node key: a new group is created under it. */
  readonly key: string;
  readonly title: string;
  /** The project spans several hosts (a merged project): its rule can pick hosts. */
  readonly hosts: boolean;
}

/**
 * Create or edit a group: name, color, a Lucide icon or emoji, and automatic inclusion of workspaces (see
 * `IncludeFields`). Delete lives in the group ⋮ menu. `group` null with `open` true creates a new group. A project
 * group's rule matches its project's workspaces only: its editor offers no Project condition, and no Host one unless
 * the project spans several hosts (or the rule has one already); saving drops those it does not offer.
 */
export function GroupEditorModal({
  open,
  group,
  parentId = null,
  project = null,
  includeChoices,
  touch,
  onClose,
  theme,
}: {
  open: boolean;
  group: Group | null;
  /** When creating: the top-level group the new group goes under as a subgroup; null creates a top-level group. */
  parentId?: string | null;
  /**
   * Creating: the project the new group goes in (a project group). Editing a project group: the project it shows
   * under. Null otherwise.
   */
  project?: EditorProject | null;
  /** Project and label choices for automatic inclusion. */
  includeChoices: IncludeChoices;
  /** Touch layout: the rule builder's dropdowns open as sheets rather than popovers. */
  touch: boolean;
  onClose(): void;
  theme: PluginTheme;
}) {
  const t = useT();
  const { state, createGroup, updateGroup } = useGroups();
  const [draft, setDraft] = useState<GroupDraft>(EMPTY_DRAFT);
  const [emoji, setEmoji] = useState("");
  const [busy, setBusy] = useState(false);
  /** Closes the inclusion picker dropdown that is open (see `IncludeFields`); null when none is. */
  const dropdownDismiss = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!open) return;
    const initial = group
      ? { name: group.name, color: group.color, icon: group.icon, include: group.include, muteWhenEmpty: group.muteWhenEmpty, childTree: group.childTree }
      : EMPTY_DRAFT;
    setDraft(initial);
    setEmoji(initial.icon?.kind === "emoji" ? initial.icon.value : "");
    setBusy(false);
  }, [open, group]);

  const ready = state.status === "ready";
  const name = draft.name.trim();
  const canSave = ready && !busy && name.length > 0 && !includeHasPatternErrors(draft.include);

  const run = async (action: () => Promise<boolean>) => {
    setBusy(true);
    const ok = await action();
    setBusy(false);
    if (ok) onClose();
  };
  /** A project group (being created in `project`, or edited). */
  const inProject = group ? isProjectGroup(group) : project !== null;
  const showHosts =
    !inProject ||
    (project?.hosts ?? false) ||
    (group?.include.sections.some((section) => section.conditions.some((condition) => condition.field === "host")) ?? false);
  const save = () => {
    if (!canSave) return;
    // A project group's rule holds no Project conditions (nor Host ones unless offered): its project restricts it.
    const offered = (condition: Condition) => !inProject || (condition.field !== "project" && (showHosts || condition.field !== "host"));
    const include = { ...draft.include, sections: normalizeSections(draft.include.sections, offered) };
    const next = { ...draft, name, include };
    void run(() =>
      group ? updateGroup(group.id, next) : createGroup(next, parentId, inProject && project ? project.key : null),
    );
  };

  return (
    <IsolatedModal
      title={
        group
          ? group.parentId && !inProject
            ? t("editor.editSubgroup")
            : t("editor.editGroup")
          : inProject && project
            ? t("editor.newProjectGroup", { name: project.title })
            : parentId
              ? t("editor.newSubgroup")
              : t("editor.newGroup")
      }
      open={open}
      onOpenChange={(next) => {
        if (next) return;
        // Escape reaches the modal before an open picker dropdown: close the dropdown only.
        const dismissDropdown = dropdownDismiss.current;
        if (dismissDropdown) dismissDropdown();
        else onClose();
      }}
    >
      <View>
        <FieldLabel title={t("editor.name")} theme={theme} />
        <TextInput
          value={draft.name}
          onChangeText={(text) => setDraft((current) => ({ ...current, name: text }))}
          onSubmitEditing={save}
          placeholder={t("editor.groupName")}
          placeholderTextColor={placeholderColor(theme)}
          maxLength={80}
          autoFocus
          accessibilityLabel={t("editor.groupName")}
          style={{
            minHeight: 34,
            paddingHorizontal: 10,
            borderRadius: 8,
            borderWidth: 1,
            borderColor: theme.colors.border,
            backgroundColor: theme.colors.surface1,
            color: theme.colors.foreground,
            fontSize: 13,
          }}
        />
      </View>

      <AppearanceFields
        value={draft}
        onChange={(next) => setDraft((current) => ({ ...current, color: next.color, icon: next.icon }))}
        emoji={emoji}
        onEmojiChange={setEmoji}
        theme={theme}
      />

      {/* The color and icon above are the group's look with workspaces; empty, it draws grey with this on. */}
      <SwitchRow
        label={t("editor.muteWhenEmpty")}
        value={draft.muteWhenEmpty}
        onChange={(muteWhenEmpty) => setDraft((current) => ({ ...current, muteWhenEmpty }))}
        disabled={false}
        theme={theme}
      />
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Text numberOfLines={1} style={{ flex: 1, color: theme.colors.foreground, fontSize: 13 }}>
          {t("editor.childTree")}
        </Text>
        <Segmented
          label={t("editor.childTree")}
          options={CHILD_TREE_OPTIONS}
          value={draft.childTree}
          onChange={(childTree) => setDraft((current) => ({ ...current, childTree }))}
          disabled={false}
          width={228}
          theme={theme}
        />
      </View>

      <View style={{ borderTopWidth: 1, borderTopColor: theme.colors.border, paddingTop: 8 }}>
        <IncludeFields
          value={draft.include}
          onChange={(include) => setDraft((current) => ({ ...current, include }))}
          choices={includeChoices}
          touch={touch}
          dismissRef={dropdownDismiss}
          fields={CONDITION_FIELDS.filter((field) => !inProject || (field !== "project" && (showHosts || field !== "host")))}
          projectGroup={inProject}
          theme={theme}
        />
      </View>

      {state.saveError ? (
        <Text style={{ color: theme.colors.statusDanger, fontSize: 12 }}>{state.saveError}</Text>
      ) : null}

      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: 4 }}>
        <View style={{ flex: 1 }} />
        <Button label={t("common.cancel")} onPress={onClose} theme={theme} />
        <Button label={group ? t("common.save") : t("common.create")} tone="primary" disabled={!canSave} onPress={save} theme={theme} />
      </View>
    </IsolatedModal>
  );
}

/**
 * Edit a heading's color and icon only (no name): projects and the Pinned section.
 * `note` shows as an info callout above the fields. `onSave` resolves true when saved; the modal then closes.
 */
export function AppearanceEditorModal({
  open,
  title,
  value,
  ready,
  saveError,
  note,
  onSave,
  onClose,
  theme,
}: {
  open: boolean;
  title: string;
  value: Appearance;
  note?: string;
  ready: boolean;
  saveError: string | null | undefined;
  onSave(next: Appearance): Promise<boolean>;
  onClose(): void;
  theme: PluginTheme;
}) {
  const t = useT();
  const [draft, setDraft] = useState<Appearance>(value);
  const [emoji, setEmoji] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setDraft(value);
    setEmoji(value.icon?.kind === "emoji" ? value.icon.value : "");
    setBusy(false);
    // Reset only on open, so a remote change does not discard the draft mid-edit.
  }, [open]);

  const canSave = ready && !busy;
  const save = async () => {
    if (!canSave) return;
    setBusy(true);
    const ok = await onSave(draft);
    setBusy(false);
    if (ok) onClose();
  };

  return (
    <Modal
      title={title}
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <Modal.Content contentContainerStyle={{ paddingHorizontal: 20, paddingVertical: 16, gap: 16 }}>
        {note ? (
          <View
            accessibilityRole="text"
            style={{
              flexDirection: "row",
              alignItems: "flex-start",
              gap: 8,
              paddingHorizontal: 12,
              paddingVertical: 10,
              borderRadius: 8,
              borderWidth: 1,
              borderColor: theme.colors.border,
              backgroundColor: theme.colors.surface1,
            }}
          >
            <View style={{ paddingTop: 1 }}>
              <Icon name="Info" color={theme.colors.accent} size={14} />
            </View>
            <Text style={{ flex: 1, minWidth: 0, color: theme.colors.foregroundMuted, fontSize: 12, lineHeight: 17 }}>{note}</Text>
          </View>
        ) : null}

        <AppearanceFields value={draft} onChange={setDraft} emoji={emoji} onEmojiChange={setEmoji} theme={theme} />

        {saveError ? <Text style={{ color: theme.colors.statusDanger, fontSize: 12 }}>{saveError}</Text> : null}

        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: 4 }}>
          <View style={{ flex: 1 }} />
          <Button label={t("common.cancel")} onPress={onClose} theme={theme} />
          <Button label={t("common.save")} tone="primary" disabled={!canSave} onPress={() => void save()} theme={theme} />
        </View>
      </Modal.Content>
    </Modal>
  );
}

/**
 * A heading's leading mark, as on group headings: the icon, else the fallback icon (a project's default icon),
 * else a color dot, else nothing. Nothing either when the icon shows in the fold slot instead (`iconFold`).
 */
export function HeadingMark({
  appearance,
  fallbackIcon = null,
  iconFold = false,
  muted = false,
  theme,
  fontSize,
}: {
  appearance: Appearance;
  /** Shown where the appearance has no icon (a project's default icon), in place of the color dot. */
  fallbackIcon?: ReactNode;
  /** "Show icons instead of arrows" is on: an icon goes to `HeadingFold`, not here. */
  iconFold?: boolean;
  /** A muted heading: pass the appearance greyed (`mutedAppearance`); an emoji icon then fades too. */
  muted?: boolean;
  theme: PluginTheme;
  fontSize: number;
}) {
  const color = groupColorValue(appearance.color, theme);
  if (appearance.icon) {
    if (iconFold) return null;
    return <GroupIconView icon={appearance.icon} color={color} size={fontSize + 1} muted={muted} />;
  }
  if (fallbackIcon) return iconFold ? null : <>{fallbackIcon}</>;
  if (appearance.color) return <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color }} />;
  return null;
}

/** Gap between the parts of a heading (fold slot, mark, title, trailing part). */
export const HEADING_GAP = 6;

/**
 * Width of a heading's fold slot: a row's status slot. With `FOLD_SLOT_TRAIL` it ends where a row's status slot
 * and gap end, so a heading's title starts where the titles of rows at its level start.
 */
export const FOLD_SLOT_WIDTH = STATUS_SLOT_SIZE;
/** Extra space after the fold slot, on top of `HEADING_GAP`, so the two add up to a row's `STATUS_SLOT_GAP`. */
const FOLD_SLOT_TRAIL = STATUS_SLOT_GAP - HEADING_GAP;

/**
 * Size of an icon in a heading's fold slot: at least a row's project icon, so headings read as large as rows. A
 * nested heading (`small`: a subgroup, or a virtual group inside a group) draws it at the chevron's size instead,
 * so it reads as smaller than the top-level headings around it.
 */
export function foldIconSize(fontSize: number, small = false): number {
  return small ? fontSize : Math.max(ROW_PROJECT_ICON_SIZE, fontSize + 1);
}

/**
 * A heading's fold slot: the collapse chevron, or, with "Show icons instead of arrows" (`iconFold`) and an
 * icon set, that icon. The icon stays there; the fold arrow then follows the heading's name (`HeadingTitle`).
 * Headings without an icon keep the chevron in the slot.
 *
 * The slot is a row's status slot wide (`FOLD_SLOT_WIDTH`) on every heading kind, with an icon or not, and is
 * followed by a row's status gap, so titles line up across headings and with the rows at the heading's level,
 * and hovering never moves them. An icon is drawn at `foldIconSize` (smaller on nested headings), centred on the slot (spilling evenly into
 * the inset and the gap where it is wider); it fits the heading's line height, so the heading keeps its height.
 */
export function HeadingFold({
  collapsed,
  appearance,
  fallbackIcon = null,
  iconFold,
  small = false,
  muted = false,
  check = null,
  touch = false,
  theme,
  fontSize,
}: {
  /** A muted heading: pass the appearance greyed (`mutedAppearance`); an emoji icon then fades too. */
  muted?: boolean;
  /** Selection mode: the heading's checkbox takes the slot, in place of the chevron or icon. */
  check?: HeadingCheck | null;
  collapsed: boolean;
  appearance: Appearance;
  /** The icon where the appearance has none (a project's default icon, drawn at `foldIconSize`); it takes the slot as a set icon would. */
  fallbackIcon?: ReactNode;
  iconFold: boolean;
  /** A nested heading (subgroup, virtual group): the icon at the chevron's size (see `foldIconSize`), same slot. */
  small?: boolean;
  /** Unused since the arrow of an icon heading moved after its name (`HeadingTitle`); kept for callers. */
  revealed?: boolean;
  /** Touch layout: the larger checkbox (`check`). */
  touch?: boolean;
  theme: PluginTheme;
  fontSize: number;
}) {
  const hasIcon = iconFold && (appearance.icon !== null || fallbackIcon !== null);
  const showIcon = hasIcon;
  const iconSize = foldIconSize(fontSize, small);
  if (check)
    return (
      <View style={{ width: FOLD_SLOT_WIDTH, marginRight: FOLD_SLOT_TRAIL, alignItems: "center", justifyContent: "center" }}>
        <HeadingCheckButton check={check} width={FOLD_SLOT_WIDTH} touch={touch} theme={theme} />
      </View>
    );
  return (
    <View style={{ width: FOLD_SLOT_WIDTH, marginRight: FOLD_SLOT_TRAIL, alignItems: "center", justifyContent: "center" }}>
      {!showIcon ? (
        <Icon name={collapsed ? "ChevronRight" : "ChevronDown"} color={theme.colors.foregroundMuted} size={fontSize} />
      ) : (
        <View
          style={{ width: iconSize, marginHorizontal: (FOLD_SLOT_WIDTH - iconSize) / 2, alignItems: "center", justifyContent: "center" }}
        >
          {appearance.icon ? (
            <GroupIconView icon={appearance.icon} color={groupColorValue(appearance.color, theme)} size={iconSize} muted={muted} />
          ) : (
            fallbackIcon
          )}
        </View>
      )}
    </View>
  );
}

/**
 * A muted heading's appearance (see `Group.muteWhenEmpty`): its icon kept, its color grey, so the name, a Lucide
 * icon and a color dot all draw in the muted text color whatever color is set.
 */
export function mutedAppearance<T extends Appearance>(appearance: T): T {
  // No color stays none (no color dot appears); an icon without a color is grey already.
  return { ...appearance, color: appearance.color === null ? null : "gray" };
}

/**
 * A heading's name, taking the room between the mark and the trailing part. With "Show icons instead of arrows"
 * and an icon in the fold slot (`arrow` set), the fold arrow follows the name in the name's color: always while
 * the heading is open, and only while it is hovered or focused when it is closed (never on touch, which has no
 * hover: tapping the heading still folds it).
 */
export function HeadingTitle({
  title,
  color,
  fontSize,
  lineHeight,
  arrow = null,
}: {
  title: string;
  color: string;
  fontSize: number;
  lineHeight: number;
  /** The heading folds on its icon: where its arrow stands. Null keeps the arrow in the fold slot. */
  arrow?: { collapsed: boolean; revealed: boolean } | null;
}) {
  const showArrow = arrow !== null && (!arrow.collapsed || arrow.revealed);
  return (
    <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 4 }}>
      <Text numberOfLines={1} style={{ flexShrink: 1, minWidth: 0, color, fontSize, lineHeight, fontWeight: "600" }}>
        {title}
      </Text>
      {showArrow ? <Icon name={arrow.collapsed ? "ChevronRight" : "ChevronDown"} color={color} size={fontSize} /> : null}
    </View>
  );
}

/**
 * Where a heading's fold arrow stands after its name (`HeadingTitle`'s `arrow`): in selection mode (`check`) always,
 * the checkbox having taken the fold slot; else for a heading folding on its icon (`foldsIcon`); else nowhere.
 */
export function headingArrow(
  check: HeadingCheck | null | undefined,
  foldsIcon: boolean,
  collapsed: boolean,
  revealed: boolean,
): { collapsed: boolean; revealed: boolean } | null {
  if (check) return { collapsed, revealed: true };
  return foldsIcon ? { collapsed, revealed } : null;
}

/** A heading name's color: the set color, else `fallback`. */
export function headingNameColor(appearance: Appearance, theme: PluginTheme, fallback: string): string {
  return appearance.color ? groupColorValue(appearance.color, theme) : fallback;
}

/**
 * A group's section heading: collapse chevron, icon, name, project count, and a ⋮ menu button. On pointer
 * layouts the heading highlights on hover and the ⋮ replaces the count (see `HeadingTrailing`); on touch both
 * always show. Press toggles collapse; right-click (web) opens the menu; a double click (pointer layouts)
 * opens the group editor, leaving the collapse state as it was before the first click.
 */
export function GroupHeader({
  group,
  collapsed,
  count,
  onToggle,
  onMenu,
  menuOpen = false,
  onEdit,
  status = null,
  statusCounts = null,
  pressProps,
  touch,
  iconFold,
  inset = 0,
  small = false,
  check = null,
  modifierSelect = null,
  theme,
  fontSize,
  lineHeight,
}: {
  /** Cmd/Ctrl+click (web): toggles the heading's workspaces in the selection, entering selection mode (see `pressOrSelect`). */
  modifierSelect?: ((mode: SelectMode) => void) | null;
  group: Group;
  collapsed: boolean;
  count: number;
  /** Shown while collapsed: the most urgent workspace status inside the group. */
  status?: WorkspaceIndicator | null;
  /** Shown while collapsed with "Count workspaces by status": a chip per status instead of the count; null: the count. */
  statusCounts?: StatusCounts | null;
  onToggle(): void;
  /** Opens the group menu, anchored to the ⋮ button or the right-click position. */
  onMenu(anchor: MenuAnchor | null): void;
  /** The group's menu is open: the heading stays highlighted with its ⋮ showing. */
  menuOpen?: boolean;
  /** Opens the group editor (name, color, icon); double click. */
  onEdit(): void;
  /** Long-press handling for the heading (drag arming on touch). */
  pressProps?: { onLongPress?(): void; onPressOut?(): void; delayLongPress?: number };
  /** Touch layout: no hover, so the count and ⋮ always show. */
  touch: boolean;
  /** "Show icons instead of arrows": the group icon takes the chevron's slot (see `HeadingFold`). */
  iconFold: boolean;
  /** Nesting shift of the content (a subgroup); the heading itself, and its hover fill, span the full width. */
  inset?: number;
  /** A subgroup: a fold-slot icon is drawn smaller than a top-level group's (see `foldIconSize`). */
  small?: boolean;
  /**
   * Selection mode: a checkbox in the fold slot selects the group's workspaces; the name still folds, the arrow
   * after it. No menu, editor or drag meanwhile.
   */
  check?: HeadingCheck | null;
  theme: PluginTheme;
  fontSize: number;
  lineHeight: number;
}) {
  const t = useT();
  const reveal = useHoverReveal(menuOpen);
  const contextMenuRef = useContextMenu(check ? null : onMenu);
  // The first click already toggled: toggle back, then edit.
  const onPress = useDoublePress(onToggle, touch || check ? null : () => {
    onToggle();
    onEdit();
  });
  // "Mute when empty": a group showing no workspaces draws its heading grey, whatever its color.
  const muted = group.muteWhenEmpty && count === 0;
  const appearance = muted ? mutedAppearance(group) : group;
  const color = groupColorValue(appearance.color, theme);
  return (
    <Pressable
      ref={contextMenuRef}
      accessibilityRole="button"
      accessibilityLabel={t(collapsed ? "a11y.expandGroup" : "a11y.collapseGroup", { name: group.name })}
      accessibilityState={{ expanded: !collapsed }}
      {...(touch ? null : reveal.handlers("heading"))}
      onPress={pressOrSelect(onPress, modifierSelect)}
      {...(check ? null : pressProps)}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: HEADING_GAP,
        paddingLeft: LIST_INSET + inset,
        paddingRight: 8,
        paddingTop: 16,
        paddingBottom: 4,
      }}
    >
      {/* Over the line and 4px around it, not the extra space above. */}
      <HoverFill visible={reveal.revealed} top={12} theme={theme} />
      <HeadingFold
        collapsed={collapsed}
        appearance={appearance}
        muted={muted}
        iconFold={iconFold}
        small={small}
        check={check}
        revealed={reveal.revealed}
        touch={touch}
        theme={theme}
        fontSize={fontSize}
      />
      <HeadingMark appearance={appearance} muted={muted} iconFold={iconFold && !check} theme={theme} fontSize={fontSize} />
      <HeadingTitle
        title={group.name}
        // The group color tints the name too; no color keeps the default text color; muted, it is grey.
        color={appearance.color ? color : muted ? theme.colors.foregroundMuted : theme.colors.foreground}
        fontSize={fontSize}
        lineHeight={lineHeight}
        arrow={headingArrow(check, iconFold && appearance.icon !== null, collapsed, reveal.revealed && !touch)}
      />
      <HeadingTrailing
        count={count}
        status={collapsed ? status : null}
        statusCounts={collapsed ? statusCounts : null}
        expanded={!collapsed}
        actions={[{ id: "menu", icon: "EllipsisVertical", label: t("a11y.groupActions", { name: group.name }), onPress: onMenu }]}
        inert={check !== null}
        touch={touch}
        reveal={reveal}
        theme={theme}
      />
    </Pressable>
  );
}
