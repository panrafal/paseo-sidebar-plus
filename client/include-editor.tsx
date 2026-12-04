import type { PluginTheme } from "@getpaseo/plugin";
import { useHosts } from "@getpaseo/plugin/client";
import { Icon, TextInput } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import { isUnconstrained, patternError } from "../shared/auto-include";
import { UNLABELLED_KEY, toggleEntry } from "../shared/filters";
import type { AutoGroupBy, GroupInclude } from "../shared/groups";
import type { IncludeChoices } from "../shared/list-model";
import { FilterChoice, type Option, Segmented, SwitchRow, filterSummary } from "./form-controls";
import { useT } from "./i18n";
import { LabelBadge } from "./label-badge";

type PickerKind = "hosts" | "projects" | "labels";

const GROUP_BY_OPTIONS: readonly Option<AutoGroupBy>[] = [
  { label: "options.none", value: "none" },
  { label: "fields.pullRequest", value: "pullRequest" },
  { label: "fields.pullRequestStack", value: "pullRequestStack" },
  { label: "options.name", value: "name" },
];
/** Widest the "Group by" control gets. */
const GROUP_BY_WIDTH = 340;

/** Below this width the three pickers stack instead of sharing one row. */
const STACK_BELOW = 380;

const MONOSPACE = Platform.select({ web: "ui-monospace, SFMono-Regular, Menlo, monospace", ios: "Menlo", default: "monospace" });

/** The rule's regular expressions that do not compile (only while inclusion is on): they block saving. */
export function includeErrors(include: GroupInclude): { title: string | null; branch: string | null } {
  if (!include.enabled) return { title: null, branch: null };
  return { title: patternError(include.title), branch: patternError(include.branch) };
}

/** One picker's button: its name over the current selection, and a chevron. */
function PickerButton({
  label,
  summary,
  active,
  expanded,
  onPress,
  stacked,
  theme,
}: {
  label: string;
  summary: string;
  active: boolean;
  expanded: boolean;
  onPress(): void;
  stacked: boolean;
  theme: PluginTheme;
}) {
  const t = useT();
  const [hovered, setHovered] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("a11y.filter", { name: label, value: summary })}
      accessibilityState={{ expanded }}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={({ pressed }) => ({
        ...(stacked ? null : { flex: 1, minWidth: 0 }),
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
        placeholderTextColor={theme.colors.foregroundMuted}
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
 * The group editor's automatic inclusion section: a switch, then (when on) host, project and label pickers in
 * one row (stacked when narrow; each lists its choices below the row while open, empty selection = all), title
 * and branch patterns, and how the matches sub-group ("Group by").
 */
export function IncludeFields({
  value,
  onChange,
  choices,
  theme,
}: {
  value: GroupInclude;
  onChange(next: GroupInclude): void;
  choices: IncludeChoices;
  theme: PluginTheme;
}) {
  const t = useT();
  const hosts = useHosts();
  const [open, setOpen] = useState<PickerKind | null>(null);
  const [width, setWidth] = useState(0);
  const stacked = width > 0 && width < STACK_BELOW;
  const errors = includeErrors(value);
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
  const pickers: { kind: PickerKind; label: string; selected: readonly string[]; nameOf(key: string): string; icon: string; choices: { key: string; label: string }[] }[] = [
    {
      kind: "hosts",
      label: t("include.hosts"),
      selected: value.hosts,
      nameOf: hostName,
      icon: "Server",
      choices: withStale(
        hosts.map((host) => ({ key: host.serverId, label: hostName(host.serverId) })),
        value.hosts,
        hostName,
      ),
    },
    {
      kind: "projects",
      label: t("include.projects"),
      selected: value.projects,
      nameOf: projectName,
      icon: "Folder",
      choices: withStale(
        choices.projects.map((project) => ({ key: project.key, label: project.title })),
        value.projects,
        projectName,
      ),
    },
    {
      kind: "labels",
      label: t("include.labels"),
      selected: value.labels,
      nameOf: labelName,
      icon: "Tag",
      choices: withStale(
        [...choices.labels.map((label) => ({ key: label.key, label: label.name })), { key: UNLABELLED_KEY, label: t("common.unlabelled") }],
        value.labels,
        labelName,
      ),
    },
  ];
  const openPicker = pickers.find((picker) => picker.kind === open) ?? null;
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
          <View style={{ flexDirection: stacked ? "column" : "row", gap: 8 }}>
            {pickers.map((picker) => (
              <PickerButton
                key={picker.kind}
                label={picker.label}
                summary={filterSummary(picker.selected, all, picker.nameOf, selectedCount)}
                active={picker.selected.length > 0}
                expanded={open === picker.kind}
                onPress={() => setOpen((current) => (current === picker.kind ? null : picker.kind))}
                stacked={stacked}
                theme={theme}
              />
            ))}
          </View>
          {openPicker ? (
            <View
              style={{
                paddingHorizontal: 10,
                paddingVertical: 4,
                borderRadius: 8,
                borderWidth: 1,
                borderColor: theme.colors.border,
              }}
            >
              <FilterChoice
                label={all}
                selected={openPicker.selected.length === 0}
                onPress={() => onChange({ ...value, [openPicker.kind]: [] })}
                disabled={false}
                theme={theme}
              />
              {openPicker.choices.map((choice) => (
                <FilterChoice
                  key={choice.key}
                  label={choice.label}
                  icon={
                    openPicker.kind !== "labels" ? openPicker.icon : choice.key === UNLABELLED_KEY ? "CircleDashed" : undefined
                  }
                  content={
                    openPicker.kind === "labels" && choice.key !== UNLABELLED_KEY ? (
                      <LabelBadge name={choice.label} hostId={null} theme={theme} fontSize={13} lineHeight={18} accessible={false} />
                    ) : undefined
                  }
                  selected={openPicker.selected.includes(choice.key)}
                  onPress={() => onChange({ ...value, [openPicker.kind]: toggleEntry(openPicker.selected, choice.key) })}
                  disabled={false}
                  theme={theme}
                />
              ))}
            </View>
          ) : null}
          <PatternField
            label={t("include.titlePattern")}
            value={value.title}
            placeholder="(CT-\d+)"
            error={errors.title}
            onChange={(title) => onChange({ ...value, title })}
            theme={theme}
          />
          <PatternField
            label={t("include.branchPattern")}
            value={value.branch}
            placeholder="^feat/"
            error={errors.branch}
            onChange={(branch) => onChange({ ...value, branch })}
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
                width={Math.max(200, Math.min(GROUP_BY_WIDTH, width > 0 ? width : GROUP_BY_WIDTH))}
                theme={theme}
              />
            </View>
            {value.groupBy !== "none" ? (
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, lineHeight: 17 }}>
                {value.groupBy === "name" ? t("include.groupByNameHint") : t("include.groupByHint")}
              </Text>
            ) : null}
          </View>
        </>
      ) : null}
    </View>
  );
}
