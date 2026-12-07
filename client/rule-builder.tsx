import type { PluginTheme, WorkspaceIndicator } from "@getpaseo/plugin";
import { useHosts } from "@getpaseo/plugin/client";
import { Icon, TextInput } from "@getpaseo/plugin/client/ui";
import { Fragment, type MutableRefObject, type ReactNode, useEffect, useRef, useState } from "react";
import { type TextInput as NativeTextInput, Platform, Pressable, Text, View } from "react-native";
import { isEffective, patternError, patternOf } from "../shared/auto-include";
import { UNLABELLED_KEY, toggleEntry } from "../shared/filters";
import { CONDITION_FIELDS, type Condition, type ConditionField, isPatternField } from "../shared/groups";
import { type IncludeChoices, STATUS_SECTION_ORDER } from "../shared/list-model";
import { placeholderColor } from "./form-controls";
import { Button } from "./group-editor";
import { useT } from "./i18n";
import { LabelBadge } from "./label-badge";
import {
  ActionMenu,
  type MenuAnchor,
  MenuItem,
  MenuSeparator,
  MenuTextField,
  measureAnchor,
  menuRowMetrics,
  useMenuPresentation,
} from "./popover-menu";
import { ProjectInitialIcon } from "./project-icon";
import { STATUS_TITLES, StatusIndicator } from "./status-indicator";

/**
 * The rule builder of the group editor: a rule's sections as wrapping rows of condition chips. Conditions in a row
 * are ANDed ("and" between chips, a negated one reads "not"); rows are ORed ("or" between them). Each row ends in
 * [And] and [Not], which open a dropdown of the fields; choosing one adds the condition and opens its value editor:
 * a multi-select of the field's choices (any of them matches), or a regular expression field for Title and Branch.
 * Pressing a chip reopens its editor (which also negates or removes it); its ✕ removes it. [Or] adds a row.
 *
 * Every dropdown is a popover over the editor's modal on pointer layouts (Escape, which the modal takes first,
 * closes only the dropdown, see `dismissRef`) and a sheet on touch layouts.
 */

const MONOSPACE = Platform.select({ web: "ui-monospace, SFMono-Regular, Menlo, monospace", ios: "Menlo", default: "monospace" });

/** Chip and row button height. */
const CHIP_HEIGHT = 28;
/** A chip lists this many values, then "+N". */
const CHIP_VALUES = 2;
/** A choice list longer than this gets a search field. */
const SEARCH_FROM = 8;

const FIELD_ICONS: Record<ConditionField, string> = {
  host: "Server",
  project: "Folder",
  label: "Tag",
  status: "CircleDashed",
  title: "Type",
  branch: "GitBranch",
};
const FIELD_NAMES = {
  host: "include.fieldHost",
  project: "include.fieldProject",
  label: "include.fieldLabel",
  status: "include.fieldStatus",
  title: "include.fieldTitle",
  branch: "include.fieldBranch",
} as const;

/** The open dropdown: the field list of a row's [And] / [Not], or a condition's value editor. */
type OpenMenu =
  | { readonly kind: "fields"; readonly section: number; readonly not: boolean; readonly ref: string; readonly anchor: MenuAnchor | null }
  | { readonly kind: "value"; readonly section: number; readonly index: number; readonly ref: string; readonly anchor: MenuAnchor | null };

const chipRef = (section: number, index: number) => `chip:${section}:${index}`;

interface Choice {
  readonly key: string;
  readonly label: string;
}

/** A small bordered button at the end of a row: [And], [Not], [Or]. */
function RowButton({
  label,
  icon,
  accessibilityLabel,
  expanded,
  onPress,
  buttonRef,
  theme,
}: {
  label: string;
  icon: string;
  accessibilityLabel: string;
  expanded?: boolean;
  onPress(): void;
  buttonRef?(node: View | null): void;
  theme: PluginTheme;
}) {
  return (
    <Pressable
      ref={buttonRef}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={expanded === undefined ? undefined : { expanded }}
      onPress={onPress}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
        height: CHIP_HEIGHT,
        paddingHorizontal: 8,
        borderRadius: 6,
        borderWidth: 1,
        borderStyle: "dashed",
        borderColor: expanded ? theme.colors.accent : hovered ? theme.colors.foregroundMuted : theme.colors.border,
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <Icon name={icon} color={theme.colors.foregroundMuted} size={12} />
      <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: 12, lineHeight: 16, fontWeight: "500" }}>
        {label}
      </Text>
    </Pressable>
  );
}

/** A muted connective between chips or rows ("and", "or"). */
function Connective({ text, theme }: { text: string; theme: PluginTheme }) {
  return (
    <Text accessible={false} style={{ color: theme.colors.foregroundMuted, fontSize: 12, lineHeight: CHIP_HEIGHT }}>
      {text}
    </Text>
  );
}

/** A status mark and name. */
function StatusValue({ indicator, label, theme, fontSize }: { indicator: string; label: string; theme: PluginTheme; fontSize: number }) {
  const known = (STATUS_SECTION_ORDER as readonly string[]).includes(indicator);
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4, minWidth: 0, flexShrink: 1 }}>
      {known ? (
        <View accessible={false} importantForAccessibility="no-hide-descendants">
          <StatusIndicator indicator={indicator as WorkspaceIndicator} kind="worktree" theme={theme} height={16} />
        </View>
      ) : null}
      <Text numberOfLines={1} style={{ flexShrink: 1, color: theme.colors.foreground, fontSize, lineHeight: 18 }}>
        {label}
      </Text>
    </View>
  );
}

/** A value with a leading icon (host, unlabelled) or project initial. */
function IconValue({
  icon,
  project,
  label,
  theme,
  fontSize,
}: {
  icon: string | null;
  project?: boolean;
  label: string;
  theme: PluginTheme;
  fontSize: number;
}) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4, minWidth: 0, flexShrink: 1 }}>
      {project ? <ProjectInitialIcon name={label} size={14} /> : icon ? <Icon name={icon} color={theme.colors.foregroundMuted} size={12} /> : null}
      <Text numberOfLines={1} style={{ flexShrink: 1, color: theme.colors.foreground, fontSize, lineHeight: 18 }}>
        {label}
      </Text>
    </View>
  );
}

/** One value as chips and choice rows draw it: a label badge, a status mark, a host or project icon. */
function ValueView({
  field,
  choice,
  theme,
  fontSize,
}: {
  field: ConditionField;
  choice: Choice;
  theme: PluginTheme;
  fontSize: number;
}) {
  switch (field) {
    case "status":
      return <StatusValue indicator={choice.key} label={choice.label} theme={theme} fontSize={fontSize} />;
    case "label":
      return choice.key === UNLABELLED_KEY ? (
        <IconValue icon="CircleDashed" label={choice.label} theme={theme} fontSize={fontSize} />
      ) : (
        <LabelBadge name={choice.label} hostId={null} theme={theme} fontSize={fontSize} lineHeight={18} accessible={false} />
      );
    case "project":
      return <IconValue icon={null} project label={choice.label} theme={theme} fontSize={fontSize} />;
    case "host":
      return <IconValue icon="Server" label={choice.label} theme={theme} fontSize={fontSize} />;
    default:
      return (
        <Text numberOfLines={1} style={{ flexShrink: 1, color: theme.colors.foreground, fontSize, lineHeight: 18, fontFamily: MONOSPACE }}>
          {choice.label}
        </Text>
      );
  }
}

/** A condition: "not" (negated), the field name, its values; pressing it edits it, its ✕ removes it. */
function ConditionChip({
  condition,
  fieldName,
  values,
  invalid,
  expanded,
  accessibilityLabel,
  onPress,
  onRemove,
  chipRef: setRef,
  theme,
}: {
  condition: Condition;
  fieldName: string;
  values: readonly Choice[];
  invalid: boolean;
  expanded: boolean;
  accessibilityLabel: string;
  onPress(): void;
  onRemove(): void;
  chipRef(node: View | null): void;
  theme: PluginTheme;
}) {
  const t = useT();
  const shown = values.slice(0, CHIP_VALUES);
  const more = values.length - shown.length;
  const danger = condition.not || invalid;
  return (
    <View
      ref={setRef}
      style={{
        maxWidth: "100%",
        minHeight: CHIP_HEIGHT,
        flexDirection: "row",
        alignItems: "center",
        borderRadius: 6,
        borderWidth: 1,
        borderColor: expanded ? theme.colors.accent : danger ? theme.colors.statusDanger : theme.colors.border,
        backgroundColor: theme.colors.surface1,
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("include.editCondition", { condition: accessibilityLabel })}
        accessibilityState={{ expanded }}
        onPress={onPress}
        style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
          flexShrink: 1,
          minWidth: 0,
          minHeight: CHIP_HEIGHT - 2,
          paddingLeft: 8,
          paddingRight: 2,
          flexDirection: "row",
          alignItems: "center",
          gap: 4,
          borderTopLeftRadius: 5,
          borderBottomLeftRadius: 5,
          backgroundColor: hovered ? theme.colors.surface2 : "transparent",
          opacity: pressed ? 0.7 : 1,
        })}
      >
        {condition.not ? (
          <Text style={{ color: theme.colors.statusDanger, fontSize: 12, lineHeight: 18, fontWeight: "600" }}>{t("include.not")}</Text>
        ) : null}
        <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: 12, lineHeight: 18 }}>
          {`${fieldName}:`}
        </Text>
        {shown.length === 0 ? (
          <Text style={{ color: placeholderColor(theme), fontSize: 12, lineHeight: 18 }}>…</Text>
        ) : (
          shown.map((choice, index) => (
            <Fragment key={choice.key}>
              {index > 0 ? <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, marginLeft: -3 }}>,</Text> : null}
              <View style={{ flexShrink: 1, minWidth: 0, maxWidth: isPatternField(condition.field) ? 260 : 160 }}>
                <ValueView field={condition.field} choice={choice} theme={theme} fontSize={12} />
              </View>
            </Fragment>
          ))
        )}
        {more > 0 ? (
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, lineHeight: 18 }}>{t("include.moreValues", { count: more })}</Text>
        ) : null}
        {invalid ? <Icon name="CircleAlert" color={theme.colors.statusDanger} size={12} /> : null}
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("include.removeCondition", { condition: accessibilityLabel })}
        onPress={onRemove}
        hitSlop={4}
        style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
          width: 22,
          alignSelf: "stretch",
          alignItems: "center",
          justifyContent: "center",
          borderTopRightRadius: 5,
          borderBottomRightRadius: 5,
          backgroundColor: hovered ? theme.colors.surface2 : "transparent",
          opacity: pressed ? 0.6 : 1,
        })}
      >
        <Icon name="X" color={theme.colors.foregroundMuted} size={12} />
      </Pressable>
    </View>
  );
}

/** The value editor of a Title or Branch condition: a regular expression field and its error. */
function PatternEditor({
  value,
  field,
  onChange,
  onDone,
  theme,
}: {
  value: string;
  field: "title" | "branch";
  onChange(next: string): void;
  onDone(): void;
  theme: PluginTheme;
}) {
  const t = useT();
  const presentation = useMenuPresentation();
  const row = menuRowMetrics(presentation);
  const error = patternError(value);
  const input = useRef<NativeTextInput>(null);
  // autoFocus loses to the editor modal's focus handling when the popover opens: focus once it has settled.
  useEffect(() => {
    const timer = setTimeout(() => input.current?.focus(), 50);
    return () => clearTimeout(timer);
  }, []);
  return (
    <View style={{ marginHorizontal: row.marginHorizontal, paddingHorizontal: presentation === "popover" ? 4 : 0, paddingVertical: 4, gap: 6 }}>
      <TextInput
        ref={input}
        value={value}
        onChangeText={onChange}
        onSubmitEditing={() => {
          if (!error) onDone();
        }}
        placeholder={t("common.example", { value: field === "title" ? "(CT-\\d+)" : "^feat/" })}
        placeholderTextColor={placeholderColor(theme)}
        autoFocus
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        maxLength={500}
        accessibilityLabel={t(FIELD_NAMES[field])}
        style={{
          minHeight: presentation === "popover" ? 30 : 36,
          paddingHorizontal: 8,
          paddingVertical: 0,
          borderRadius: row.borderRadius,
          borderWidth: 1,
          borderColor: error ? theme.colors.statusDanger : theme.colors.border,
          backgroundColor: presentation === "popover" ? theme.colors.surface2 : theme.colors.surface1,
          color: theme.colors.foreground,
          fontSize: 13,
          fontFamily: MONOSPACE,
        }}
      />
      {error ? (
        <Text accessibilityLiveRegion="polite" style={{ color: theme.colors.statusDanger, fontSize: 12, lineHeight: 16 }}>
          {t("include.invalidPattern", { message: error })}
        </Text>
      ) : (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, lineHeight: 16 }}>{t("include.patternHelp")}</Text>
      )}
      <View style={{ flexDirection: "row", justifyContent: "flex-end" }}>
        <Button label={t("include.done")} tone="primary" disabled={error !== null} onPress={onDone} theme={theme} />
      </View>
    </View>
  );
}

export function RuleBuilder({
  sections: stored,
  onChange,
  choices,
  fields,
  touch,
  dismissRef,
  theme,
}: {
  sections: readonly (readonly Condition[])[];
  onChange(next: Condition[][]): void;
  choices: IncludeChoices;
  /** The fields [And] and [Not] offer, in their usual order (a project group has no Project, maybe no Host). */
  fields: readonly ConditionField[];
  touch: boolean;
  /** Set while a dropdown is open: closes it (the editor's modal calls it instead of closing itself). */
  dismissRef?: MutableRefObject<(() => void) | null>;
  theme: PluginTheme;
}) {
  const t = useT();
  const hosts = useHosts();
  const [open, setOpen] = useState<OpenMenu | null>(null);
  const [query, setQuery] = useState("");
  /**
   * The rule being edited while a dropdown is open, written when it closes. Writing on every change would
   * re-render the editor's modal while the dropdown is open: on the web its focus trap pulls focus out of a text
   * field in the dropdown, and on touch layouts the sheet is dismissed.
   */
  const [draft, setDraft] = useState<readonly (readonly Condition[])[] | null>(null);
  const nodes = useRef(new Map<string, View | null>());
  /** The rows shown: a rule without sections shows one empty row. */
  const sections: (readonly Condition[])[] = draft ? [...draft] : stored.length > 0 ? [...stored] : [[]];
  const commit = (next: readonly (readonly Condition[])[]) => onChange(next.map((section) => [...section]));
  /** A change: kept in the draft while a dropdown is open, written otherwise. */
  const write = (next: (readonly Condition[])[]) => (open ? setDraft(next) : commit(next));

  const openRef = open?.ref ?? null;
  // A change can move the trigger (a chip grows, a row wraps): keep the dropdown hanging from it.
  useEffect(() => {
    if (!openRef) return;
    measureAnchor(nodes.current.get(openRef) ?? null, (anchor) =>
      setOpen((current) => {
        if (!current || current.ref !== openRef || !anchor) return current;
        const before = current.anchor;
        const same = before && before.x === anchor.x && before.y === anchor.y && before.width === anchor.width && before.height === anchor.height;
        return same ? current : { ...current, anchor };
      }),
    );
  }, [openRef, stored, draft]);

  /** Removes a condition; a row left empty goes too while other rows remain. */
  const removeAt = (all: readonly (readonly Condition[])[], section: number, index: number) => {
    const next = all.map((entry, at) => (at === section ? entry.filter((_, i) => i !== index) : entry));
    return next[section].length === 0 && next.length > 1 ? next.filter((_, at) => at !== section) : next;
  };
  /** Closes the dropdown and writes the draft; a condition left without a value (its editor closed empty) is dropped. */
  const finish = (next: readonly (readonly Condition[])[] | null) => {
    if (next) commit(next);
    setOpen(null);
    setDraft(null);
    setQuery("");
  };
  const close = () => {
    let next = draft;
    if (open?.kind === "value") {
      const condition = sections[open.section]?.[open.index];
      if (condition && !isEffective(condition)) next = removeAt(sections, open.section, open.index);
    }
    finish(next);
  };
  const closeRef = useRef(close);
  closeRef.current = close;
  const dropdownOpen = open !== null;
  useEffect(() => {
    if (!dismissRef) return;
    dismissRef.current = dropdownOpen ? () => closeRef.current() : null;
    return () => {
      dismissRef.current = null;
    };
  }, [dismissRef, dropdownOpen]);

  const openFrom = (ref: string, menu: (anchor: MenuAnchor | null) => OpenMenu) =>
    measureAnchor(nodes.current.get(ref) ?? null, (anchor) => {
      setQuery("");
      setOpen(menu(anchor));
    });
  const setNode = (ref: string) => (node: View | null) => {
    nodes.current.set(ref, node);
  };
  const update = (section: number, index: number, patch: Partial<Condition>) =>
    write(sections.map((entry, at) => (at === section ? entry.map((c, i) => (i === index ? { ...c, ...patch } : c)) : entry)));

  const hostName = (id: string) => hosts.find((host) => host.serverId === id)?.label?.trim() || id;
  const projectName = (key: string) => choices.projects.find((project) => project.key === key)?.title ?? key.replace(/^name:/, "");
  const labelName = (key: string) =>
    key === UNLABELLED_KEY ? t("common.unlabelled") : (choices.labels.find((label) => label.key === key)?.name ?? key);
  const statusName = (key: string) => (key in STATUS_TITLES ? t(STATUS_TITLES[key as WorkspaceIndicator]) : key);
  const nameOf = (field: ConditionField, key: string): string => {
    switch (field) {
      case "host":
        return hostName(key);
      case "project":
        return projectName(key);
      case "label":
        return labelName(key);
      case "status":
        return statusName(key);
      default:
        return key;
    }
  };
  /** A field's choices: the available ones, then stored ones that are away (so they can be unchecked). */
  const choicesOf = (field: ConditionField, selected: readonly string[]): Choice[] => {
    const available: Choice[] =
      field === "host"
        ? hosts.map((host) => ({ key: host.serverId, label: hostName(host.serverId) }))
        : field === "project"
          ? choices.projects.map((project) => ({ key: project.key, label: project.title }))
          : field === "label"
            ? [...choices.labels.map((label) => ({ key: label.key, label: label.name })), { key: UNLABELLED_KEY, label: t("common.unlabelled") }]
            : field === "status"
              ? STATUS_SECTION_ORDER.map((indicator) => ({ key: indicator, label: statusName(indicator) }))
              : [];
    const known = new Set(available.map((choice) => choice.key));
    return [...available, ...selected.filter((key) => !known.has(key)).map((key) => ({ key, label: nameOf(field, key) }))];
  };
  const describe = (condition: Condition) => {
    const values = isPatternField(condition.field) ? [patternOf(condition)] : condition.values.map((key) => nameOf(condition.field, key));
    const text = `${t(FIELD_NAMES[condition.field])}: ${values.join(", ")}`;
    return condition.not ? `${t("include.not")} ${text}` : text;
  };

  const openCondition = open?.kind === "value" ? (sections[open.section]?.[open.index] ?? null) : null;
  const checkIcon = (checked: boolean) => (checked ? "SquareCheck" : "Square");
  const checkColor = (checked: boolean) => (checked ? theme.colors.foreground : theme.colors.foregroundMuted);

  let menuTitle = "";
  let menuContent: ReactNode = null;
  if (open?.kind === "fields") {
    menuTitle = open.not ? t("include.addNotTitle") : t("include.addAndTitle");
    menuContent = CONDITION_FIELDS.filter((field) => fields.includes(field)).map((field) => (
      <MenuItem
        key={field}
        label={t(FIELD_NAMES[field])}
        icon={FIELD_ICONS[field]}
        onPress={() => {
          const index = sections[open.section]?.length ?? 0;
          const next = sections.map((entry, at) => (at === open.section ? [...entry, { field, values: [], not: open.not }] : entry));
          write(next);
          setOpen({ kind: "value", section: open.section, index, ref: chipRef(open.section, index), anchor: open.anchor });
        }}
        theme={theme}
      />
    ));
  } else if (open?.kind === "value" && openCondition) {
    const { section, index } = open;
    const condition = openCondition;
    menuTitle = t(FIELD_NAMES[condition.field]);
    const negate = (
      <MenuItem
        label={t("include.negate")}
        icon={checkIcon(condition.not)}
        iconColor={condition.not ? theme.colors.statusDanger : checkColor(false)}
        role="checkbox"
        checked={condition.not}
        onPress={() => update(section, index, { not: !condition.not })}
        theme={theme}
      />
    );
    const remove = (
      <MenuItem
        label={t("include.removeConditionItem")}
        icon="Trash2"
        danger
        onPress={() => {
          finish(removeAt(sections, section, index));
        }}
        theme={theme}
      />
    );
    if (isPatternField(condition.field)) {
      menuContent = (
        <>
          <PatternEditor
            value={patternOf(condition)}
            field={condition.field as "title" | "branch"}
            onChange={(source) => update(section, index, { values: [source] })}
            onDone={close}
            theme={theme}
          />
          <MenuSeparator theme={theme} />
          {negate}
          {remove}
        </>
      );
    } else {
      const all = choicesOf(condition.field, condition.values);
      const needle = query.trim().toLowerCase();
      const shown = needle ? all.filter((choice) => choice.label.toLowerCase().includes(needle)) : all;
      const toggle = (key: string) => update(section, index, { values: toggleEntry(condition.values, key) });
      menuContent = (
        <>
          {all.length > SEARCH_FROM ? (
            <MenuTextField
              value={query}
              onChangeText={setQuery}
              // Enter does nothing: a toggle re-renders the editor's modal, which takes focus to its own buttons.
              onSubmitEditing={() => {}}
              placeholder={t("include.searchChoices")}
              accessibilityLabel={t("include.searchChoices")}
              maxLength={64}
              theme={theme}
            />
          ) : null}
          {shown.map((choice) => {
            const checked = condition.values.includes(choice.key);
            return (
              <MenuItem
                key={choice.key}
                label={choice.label}
                icon={checkIcon(checked)}
                iconColor={checkColor(checked)}
                content={<ValueView field={condition.field} choice={choice} theme={theme} fontSize={13} />}
                role="checkbox"
                checked={checked}
                onPress={() => toggle(choice.key)}
                theme={theme}
              />
            );
          })}
          {shown.length === 0 ? (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, paddingHorizontal: 12, paddingVertical: 6 }}>
              {t("include.noChoices")}
            </Text>
          ) : null}
          <MenuSeparator theme={theme} />
          {negate}
          {remove}
        </>
      );
    }
  }

  const several = sections.length > 1;
  return (
    <View style={{ gap: 4 }}>
      {sections.map((section, sectionIndex) => (
        <Fragment key={sectionIndex}>
          {sectionIndex > 0 ? <Connective text={t("include.or")} theme={theme} /> : null}
          <View
            accessibilityLabel={t("include.rowA11y", { row: sectionIndex + 1 })}
            style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 6, rowGap: 6 }}
          >
            {section.map((condition, index) => {
              const ref = chipRef(sectionIndex, index);
              const pattern = patternOf(condition);
              const values: Choice[] = isPatternField(condition.field)
                ? pattern === ""
                  ? []
                  : [{ key: "pattern", label: pattern }]
                : condition.values.map((key) => ({ key, label: nameOf(condition.field, key) }));
              return (
                <Fragment key={index}>
                  {index > 0 ? <Connective text={t("include.and")} theme={theme} /> : null}
                  <ConditionChip
                    condition={condition}
                    fieldName={t(FIELD_NAMES[condition.field])}
                    values={values}
                    invalid={isPatternField(condition.field) && patternError(pattern) !== null}
                    expanded={open?.ref === ref}
                    accessibilityLabel={describe(condition)}
                    onPress={() => openFrom(ref, (anchor) => ({ kind: "value", section: sectionIndex, index, ref, anchor }))}
                    onRemove={() => {
                      setOpen(null);
                      write(removeAt(sections, sectionIndex, index));
                    }}
                    chipRef={setNode(ref)}
                    theme={theme}
                  />
                </Fragment>
              );
            })}
            {section.length === 0 && several ? (
              <Text style={{ color: placeholderColor(theme), fontSize: 12, lineHeight: CHIP_HEIGHT }}>{t("include.matchesEverything")}</Text>
            ) : null}
            {(["and", "not"] as const).map((kind) => {
              const ref = `${kind}:${sectionIndex}`;
              return (
                <RowButton
                  key={kind}
                  label={kind === "and" ? t("include.addAnd") : t("include.addNot")}
                  icon={kind === "and" ? "Plus" : "Ban"}
                  accessibilityLabel={
                    kind === "and"
                      ? t("include.addAndA11y", { row: sectionIndex + 1 })
                      : t("include.addNotA11y", { row: sectionIndex + 1 })
                  }
                  expanded={open?.ref === ref}
                  buttonRef={setNode(ref)}
                  onPress={() =>
                    openFrom(ref, (anchor) => ({ kind: "fields", section: sectionIndex, not: kind === "not", ref, anchor }))
                  }
                  theme={theme}
                />
              );
            })}
            {several ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("include.removeRow", { row: sectionIndex + 1 })}
                onPress={() => {
                  setOpen(null);
                  write(sections.filter((_, at) => at !== sectionIndex));
                }}
                hitSlop={4}
                style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
                  width: 24,
                  height: CHIP_HEIGHT,
                  borderRadius: 6,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: hovered ? theme.colors.surface2 : "transparent",
                  opacity: pressed ? 0.6 : 1,
                })}
              >
                <Icon name="Trash2" color={theme.colors.foregroundMuted} size={13} />
              </Pressable>
            ) : null}
          </View>
        </Fragment>
      ))}
      <View style={{ flexDirection: "row", marginTop: 4 }}>
        <RowButton
          label={t("include.addOr")}
          icon="Plus"
          accessibilityLabel={t("include.addOrA11y")}
          onPress={() => {
            setOpen(null);
            write([...sections, []]);
          }}
          theme={theme}
        />
      </View>
      <ActionMenu
        open={menuContent !== null}
        touch={touch}
        anchor={open?.anchor ?? null}
        align="start"
        overModal
        title={menuTitle}
        onClose={close}
        theme={theme}
      >
        {menuContent}
      </ActionMenu>
    </View>
  );
}
