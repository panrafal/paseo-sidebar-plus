import type { PluginTheme, WorkspaceIndicator } from "@getpaseo/plugin";
import { useHosts } from "@getpaseo/plugin/client";
import { Icon, TextInput } from "@getpaseo/plugin/client/ui";
import { type MutableRefObject, type ReactNode, useEffect, useRef, useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import { isUnconstrained, patternError } from "../shared/auto-include";
import { UNLABELLED_KEY, toggleEntry } from "../shared/filters";
import { type AutoGroupBy, type ConditionField, type GroupExclude, type GroupInclude, type GroupOrder, defaultExcludeOf } from "../shared/groups";
import { type IncludeChoices, STATUS_SECTION_ORDER } from "../shared/list-model";
import { type Option, Segmented, SwitchRow, filterSummary, placeholderColor } from "./form-controls";
import { type MessageKey, useT } from "./i18n";
import { LabelBadge } from "./label-badge";
import { ActionMenu, type MenuAnchor, MenuItem, MenuSeparator, measureAnchor } from "./popover-menu";
import { STATUS_TITLES, StatusIndicator } from "./status-indicator";

export type PickerKind = "hosts" | "projects" | "labels" | "statuses";

const GROUP_BY_OPTIONS: readonly Option<AutoGroupBy>[] = [
  { label: "options.none", value: "none" },
  { label: "fields.pullRequest", value: "pullRequest" },
  { label: "fields.pullRequestStack", value: "pullRequestStack" },
  { label: "options.name", value: "name" },
];
const ORDER_OPTIONS: readonly Option<GroupOrder>[] = [
  { label: "options.none", value: "none" },
  { label: "options.name", value: "name" },
  { label: "options.activity", value: "activity" },
  { label: "options.created", value: "created" },
];
const EXCLUDE_OPTIONS: readonly Option<GroupExclude>[] = [
  { label: "include.excludeNowhere", value: "nowhere" },
  { label: "include.excludeProjects", value: "projects" },
  { label: "include.excludeGroups", value: "groups" },
];
const EXCLUDE_HINTS: Record<GroupExclude, MessageKey> = {
  nowhere: "include.excludeNowhereHint",
  projects: "include.excludeProjectsHint",
  groups: "include.excludeGroupsHint",
};
/** Widest the "Group by", "Order" and exclusion controls get. */
const GROUP_BY_WIDTH = 340;

/** From this width the four pickers share one row; below it they wrap two per row. */
const ONE_ROW_FROM = 560;
/** Below this width the pickers stack, one per row. */
const STACK_BELOW = 300;
const PICKER_GAP = 8;

const MONOSPACE = Platform.select({ web: "ui-monospace, SFMono-Regular, Menlo, monospace", ios: "Menlo", default: "monospace" });

/** The rule's regular expressions that do not compile (only while inclusion is on): they block saving. */
export function includeErrors(include: GroupInclude): { title: string | null; branch: string | null } {
  if (!include.enabled) return { title: null, branch: null };
  return { title: patternError(fieldValues(include, "title")[0] ?? ""), branch: patternError(fieldValues(include, "branch")[0] ?? "") };
}

/** The values of the first section's condition on a field (this editor edits one section). */
function fieldValues(include: GroupInclude, field: ConditionField): string[] {
  return include.sections[0]?.find((condition) => condition.field === field && !condition.not)?.values ?? [];
}

/** The rule with the first section's condition on a field set to `values` (removed when empty). */
function withFieldValues(include: GroupInclude, field: ConditionField, values: string[]): GroupInclude {
  const [first = [], ...rest] = include.sections;
  const others = first.filter((condition) => condition.field !== field || condition.not);
  const keep = values.some((value) => value.trim() !== "") || (values.length > 0 && field !== "title" && field !== "branch");
  const section = keep ? [...others, { field, values, not: false }] : others;
  return { ...include, sections: section.length > 0 || rest.length > 0 ? [section, ...rest] : [] };
}

const PICKER_FIELDS: Record<PickerKind, ConditionField> = { hosts: "host", projects: "project", labels: "label", statuses: "status" };

/** One picker's button: its name over the current selection, and a chevron. */
function PickerButton({
  label,
  summary,
  active,
  expanded,
  onPress,
  buttonRef,
  width,
  theme,
}: {
  label: string;
  summary: string;
  active: boolean;
  expanded: boolean;
  onPress(): void;
  /** The button's view, measured to anchor its dropdown. */
  buttonRef(node: View | null): void;
  /** Fixed width when the pickers wrap or stack; undefined shares the row equally. */
  width: number | undefined;
  theme: PluginTheme;
}) {
  const t = useT();
  const [hovered, setHovered] = useState(false);
  return (
    <Pressable
      ref={buttonRef}
      accessibilityRole="button"
      accessibilityLabel={t("a11y.filter", { name: label, value: summary })}
      accessibilityState={{ expanded }}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={({ pressed }) => ({
        ...(width === undefined ? { flex: 1, minWidth: 0 } : { width }),
        minHeight: 44,
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: expanded ? theme.colors.accent : hovered ? theme.colors.foregroundMuted : theme.colors.border,
        backgroundColor: theme.colors.surface1,
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text
          numberOfLines={1}
          style={{ color: theme.colors.foregroundMuted, fontSize: 11, lineHeight: 14, fontWeight: "600" }}
        >
          {label}
        </Text>
        <Text
          numberOfLines={1}
          style={{ color: active ? theme.colors.accent : theme.colors.foreground, fontSize: 13, lineHeight: 18 }}
        >
          {summary}
        </Text>
      </View>
      <Icon name={expanded ? "ChevronUp" : "ChevronDown"} color={theme.colors.foregroundMuted} size={14} />
    </Pressable>
  );
}

/** A status choice: the row's status mark, then the status section name. */
function StatusChoice({ indicator, label, theme }: { indicator: string; label: string; theme: PluginTheme }) {
  const known = (STATUS_SECTION_ORDER as readonly string[]).includes(indicator);
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, minWidth: 0 }}>
      {known ? (
        <View accessible={false} importantForAccessibility="no-hide-descendants">
          <StatusIndicator indicator={indicator as WorkspaceIndicator} kind="worktree" theme={theme} height={18} />
        </View>
      ) : null}
      <Text numberOfLines={1} style={{ flexShrink: 1, color: theme.colors.foreground, fontSize: 13 }}>
        {label}
      </Text>
    </View>
  );
}

/** A host or project choice: the picker's icon, then the name. */
function IconChoice({ icon, label, theme }: { icon: string; label: string; theme: PluginTheme }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, minWidth: 0 }}>
      <Icon name={icon} color={theme.colors.foregroundMuted} size={13} />
      <Text numberOfLines={1} style={{ flexShrink: 1, color: theme.colors.foreground, fontSize: 13, lineHeight: 18 }}>
        {label}
      </Text>
    </View>
  );
}

/** A regular expression field: label, monospace input, and an inline error when it does not compile. */
function PatternField({
  label,
  value,
  placeholder,
  error,
  onChange,
  theme,
}: {
  label: string;
  value: string;
  placeholder: string;
  error: string | null;
  onChange(value: string): void;
  theme: PluginTheme;
}) {
  const t = useT();
  return (
    <View style={{ gap: 4 }}>
      <Text style={{ color: theme.colors.foreground, fontSize: 13, lineHeight: 18 }}>{label}</Text>
      <TextInput
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={placeholderColor(theme)}
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        maxLength={500}
        accessibilityLabel={label}
        style={{
          minHeight: 34,
          paddingHorizontal: 10,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: error ? theme.colors.statusDanger : theme.colors.border,
          backgroundColor: theme.colors.surface1,
          color: theme.colors.foreground,
          fontSize: 13,
          fontFamily: MONOSPACE,
        }}
      />
      {error ? (
        <Text accessibilityLiveRegion="polite" style={{ color: theme.colors.statusDanger, fontSize: 12, lineHeight: 16 }}>
          {t("include.invalidPattern", { message: error })}
        </Text>
      ) : null}
    </View>
  );
}

/**
 * The group editor's automatic inclusion section: a switch, then (when on) host, project, label and status pickers
 * in one row (two per row when narrower, stacked when narrow; empty selection = all), title and branch patterns,
 * how the matches sub-group ("Group by"), their predefined order ("Order"), and where they stop showing (exclusion,
 * `GroupInclude.exclude`; unset shows the group kind's default). Each picker is a dropdown: a
 * popover under its button on pointer layouts (it stacks over the editor's modal; Escape or a press outside closes
 * only the dropdown), a sheet on touch layouts, listing the choices as check items that stay open while toggled.
 */
export function IncludeFields({
  value,
  onChange,
  choices,
  pickers: shownPickers,
  projectGroup,
  touch,
  dismissRef,
  theme,
}: {
  value: GroupInclude;
  onChange(next: GroupInclude): void;
  choices: IncludeChoices;
  /** The pickers to offer, in their usual order; all by default (a project group has no Projects picker). */
  pickers?: readonly PickerKind[];
  /** The group is a project group: its exclusion defaults to "projects" rather than "nowhere". */
  projectGroup: boolean;
  /** Touch layout: a picker's choices open in a sheet instead of a popover. */
  touch: boolean;
  /**
   * Set while a picker's dropdown is open: closes it. The editor's modal takes Escape (and its other dismissals)
   * first, and calls this instead of closing while it is set.
   */
  dismissRef?: MutableRefObject<(() => void) | null>;
  theme: PluginTheme;
}) {
  const t = useT();
  const hosts = useHosts();
  /** The open dropdown and where it hangs from (its button, in window coordinates). */
  const [open, setOpen] = useState<{ kind: PickerKind; anchor: MenuAnchor | null } | null>(null);
  const buttons = useRef(new Map<PickerKind, View | null>());
  const dropdownOpen = open !== null;
  const openKind = open?.kind ?? null;
  // A toggle can move the button (the hint above it changes length): keep the dropdown hanging from it.
  useEffect(() => {
    if (!openKind) return;
    measureAnchor(buttons.current.get(openKind) ?? null, (anchor) =>
      setOpen((current) => {
        if (!current || current.kind !== openKind || !anchor) return current;
        const before = current.anchor;
        const same = before && before.x === anchor.x && before.y === anchor.y && before.width === anchor.width && before.height === anchor.height;
        return same ? current : { kind: openKind, anchor };
      }),
    );
  }, [openKind, value]);
  useEffect(() => {
    if (!dismissRef) return;
    dismissRef.current = dropdownOpen ? () => setOpen(null) : null;
    return () => {
      dismissRef.current = null;
    };
  }, [dismissRef, dropdownOpen]);
  const [width, setWidth] = useState(0);
  const stacked = width > 0 && width < STACK_BELOW;
  /** Each picker's width: shared in one row (undefined), half the row, or the whole row. */
  const pickerWidth = width === 0 || width >= ONE_ROW_FROM ? undefined : stacked ? width : (width - PICKER_GAP) / 2;
  const errors = includeErrors(value);
  const exclude = value.exclude ?? defaultExcludeOf(projectGroup);
  const controlWidth = Math.max(200, Math.min(GROUP_BY_WIDTH, width > 0 ? width : GROUP_BY_WIDTH));
  const hostName = (id: string) => hosts.find((host) => host.serverId === id)?.label?.trim() || id;
  const projectName = (key: string) =>
    choices.projects.find((project) => project.key === key)?.title ?? key.replace(/^name:/, "");
  const labelName = (key: string) =>
    key === UNLABELLED_KEY ? t("common.unlabelled") : (choices.labels.find((label) => label.key === key)?.name ?? key);
  const selectedCount = (count: number) => t("include.selectedCount", { count });
  const all = t("include.all");
  /** Choices for a picker: the available ones, then stored ones that are away (so they can be cleared). */
  const withStale = (available: readonly { key: string; label: string }[], selected: readonly string[], nameOf: (key: string) => string) => {
    const known = new Set(available.map((choice) => choice.key));
    return [...available, ...selected.filter((key) => !known.has(key)).map((key) => ({ key, label: nameOf(key) }))];
  };
  const statusName = (key: string) => (key in STATUS_TITLES ? t(STATUS_TITLES[key as WorkspaceIndicator]) : key);
  const allPickers: { kind: PickerKind; label: string; selected: readonly string[]; nameOf(key: string): string; icon: string; choices: { key: string; label: string }[] }[] = [
    {
      kind: "hosts",
      label: t("include.hosts"),
      selected: fieldValues(value, PICKER_FIELDS.hosts),
      nameOf: hostName,
      icon: "Server",
      choices: withStale(
        hosts.map((host) => ({ key: host.serverId, label: hostName(host.serverId) })),
        fieldValues(value, PICKER_FIELDS.hosts),
        hostName,
      ),
    },
    {
      kind: "projects",
      label: t("include.projects"),
      selected: fieldValues(value, PICKER_FIELDS.projects),
      nameOf: projectName,
      icon: "Folder",
      choices: withStale(
        choices.projects.map((project) => ({ key: project.key, label: project.title })),
        fieldValues(value, PICKER_FIELDS.projects),
        projectName,
      ),
    },
    {
      kind: "labels",
      label: t("include.labels"),
      selected: fieldValues(value, PICKER_FIELDS.labels),
      nameOf: labelName,
      icon: "Tag",
      choices: withStale(
        [...choices.labels.map((label) => ({ key: label.key, label: label.name })), { key: UNLABELLED_KEY, label: t("common.unlabelled") }],
        fieldValues(value, PICKER_FIELDS.labels),
        labelName,
      ),
    },
    {
      kind: "statuses",
      label: t("include.statuses"),
      selected: fieldValues(value, PICKER_FIELDS.statuses),
      nameOf: statusName,
      icon: "CircleDashed",
      choices: withStale(
        STATUS_SECTION_ORDER.map((indicator) => ({ key: indicator, label: statusName(indicator) })),
        fieldValues(value, PICKER_FIELDS.statuses),
        statusName,
      ),
    },
  ];
  const pickers = shownPickers ? allPickers.filter((picker) => shownPickers.includes(picker.kind)) : allPickers;
  const openPicker = pickers.find((picker) => picker.kind === open?.kind) ?? null;
  /** A choice as the dropdown shows it: label badges, status marks, and host and project icons. */
  const choiceContent = (kind: PickerKind, choice: { key: string; label: string }, icon: string): ReactNode => {
    if (kind === "statuses") return <StatusChoice indicator={choice.key} label={choice.label} theme={theme} />;
    if (kind === "labels" && choice.key !== UNLABELLED_KEY)
      return <LabelBadge name={choice.label} hostId={null} theme={theme} fontSize={13} lineHeight={18} accessible={false} />;
    return <IconChoice icon={kind === "labels" ? "CircleDashed" : icon} label={choice.label} theme={theme} />;
  };
  const checkIcon = (checked: boolean) => (checked ? "SquareCheck" : "Square");
  const checkColor = (checked: boolean) => (checked ? theme.colors.foreground : theme.colors.foregroundMuted);
  return (
    <View onLayout={(event) => setWidth(event.nativeEvent.layout.width)} style={{ gap: 10 }}>
      <SwitchRow
        label={t("include.title")}
        value={value.enabled}
        onChange={(enabled) => onChange({ ...value, enabled })}
        disabled={false}
        theme={theme}
      />
      {value.enabled ? (
        <>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, lineHeight: 17, marginTop: -6 }}>
            {isUnconstrained(value) ? t("include.everything") : t("include.hint")}
          </Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: PICKER_GAP }}>
            {pickers.map((picker) => (
              <PickerButton
                key={picker.kind}
                label={picker.label}
                summary={filterSummary(picker.selected, all, picker.nameOf, selectedCount)}
                active={picker.selected.length > 0}
                expanded={open?.kind === picker.kind}
                onPress={() =>
                  measureAnchor(buttons.current.get(picker.kind) ?? null, (anchor) => setOpen({ kind: picker.kind, anchor }))
                }
                buttonRef={(node) => {
                  buttons.current.set(picker.kind, node);
                }}
                width={pickerWidth}
                theme={theme}
              />
            ))}
          </View>
          <ActionMenu
            open={openPicker !== null}
            touch={touch}
            anchor={open?.anchor ?? null}
            align="start"
            overModal
            title={openPicker?.label ?? ""}
            onClose={() => setOpen(null)}
            theme={theme}
          >
            {openPicker ? (
              <>
                <MenuItem
                  label={all}
                  icon={checkIcon(openPicker.selected.length === 0)}
                  iconColor={checkColor(openPicker.selected.length === 0)}
                  role="checkbox"
                  checked={openPicker.selected.length === 0}
                  onPress={() => onChange(withFieldValues(value, PICKER_FIELDS[openPicker.kind], []))}
                  theme={theme}
                />
                <MenuSeparator theme={theme} />
                {openPicker.choices.map((choice) => {
                  const checked = openPicker.selected.includes(choice.key);
                  return (
                    <MenuItem
                      key={choice.key}
                      label={choice.label}
                      icon={checkIcon(checked)}
                      iconColor={checkColor(checked)}
                      content={choiceContent(openPicker.kind, choice, openPicker.icon)}
                      role="checkbox"
                      checked={checked}
                      onPress={() => onChange(withFieldValues(value, PICKER_FIELDS[openPicker.kind], toggleEntry(openPicker.selected, choice.key)))}
                      theme={theme}
                    />
                  );
                })}
              </>
            ) : null}
          </ActionMenu>
          <PatternField
            label={t("include.titlePattern")}
            value={fieldValues(value, "title")[0] ?? ""}
            placeholder={t("common.example", { value: "(CT-\\d+)" })}
            error={errors.title}
            onChange={(title) => onChange(withFieldValues(value, "title", [title]))}
            theme={theme}
          />
          <PatternField
            label={t("include.branchPattern")}
            value={fieldValues(value, "branch")[0] ?? ""}
            placeholder={t("common.example", { value: "^feat/" })}
            error={errors.branch}
            onChange={(branch) => onChange(withFieldValues(value, "branch", [branch]))}
            theme={theme}
          />
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, lineHeight: 17, marginTop: -4 }}>
            {t("include.patternHint")}
          </Text>
          <View style={{ gap: 6, marginTop: 4 }}>
            <View style={{ flexDirection: stacked ? "column" : "row", alignItems: stacked ? "flex-start" : "center", gap: 8 }}>
              <Text numberOfLines={1} style={{ flex: stacked ? undefined : 1, color: theme.colors.foreground, fontSize: 13 }}>
                {t("options.groupBy")}
              </Text>
              <Segmented
                label={t("options.groupBy")}
                options={GROUP_BY_OPTIONS}
                value={value.groupBy}
                onChange={(groupBy) => onChange({ ...value, groupBy })}
                disabled={false}
                width={controlWidth}
                theme={theme}
              />
            </View>
            {value.groupBy !== "none" ? (
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, lineHeight: 17 }}>
                {value.groupBy === "name"
                  ? t("include.groupByNameHint")
                  : value.groupBy === "pullRequestStack"
                    ? t("include.groupByStackHint")
                    : t("include.groupByPullRequestHint")}
              </Text>
            ) : null}
          </View>
          <View style={{ gap: 6, marginTop: 4 }}>
            <View style={{ flexDirection: stacked ? "column" : "row", alignItems: stacked ? "flex-start" : "center", gap: 8 }}>
              <Text numberOfLines={1} style={{ flex: stacked ? undefined : 1, color: theme.colors.foreground, fontSize: 13 }}>
                {t("options.order")}
              </Text>
              <Segmented
                label={t("options.order")}
                options={ORDER_OPTIONS}
                value={value.order}
                onChange={(order) => onChange({ ...value, order })}
                disabled={false}
                width={controlWidth}
                theme={theme}
              />
            </View>
            {value.order !== "none" ? (
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, lineHeight: 17 }}>{t("include.orderHint")}</Text>
            ) : null}
          </View>
          <View style={{ gap: 6, marginTop: 4 }}>
            <View style={{ flexDirection: stacked ? "column" : "row", alignItems: stacked ? "flex-start" : "center", gap: 8 }}>
              <Text numberOfLines={2} style={{ flex: stacked ? undefined : 1, color: theme.colors.foreground, fontSize: 13 }}>
                {t("include.exclude")}
              </Text>
              <Segmented
                label={t("include.exclude")}
                options={EXCLUDE_OPTIONS}
                value={exclude}
                onChange={(next) => onChange({ ...value, exclude: next })}
                disabled={false}
                width={controlWidth}
                theme={theme}
              />
            </View>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, lineHeight: 17 }}>{t(EXCLUDE_HINTS[exclude])}</Text>
          </View>
        </>
      ) : null}
    </View>
  );
}
