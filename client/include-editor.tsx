import type { PluginTheme } from "@getpaseo/plugin";
import { type MutableRefObject, useState } from "react";
import { Platform, Text, View } from "react-native";
import { TextInput } from "@getpaseo/plugin/client/ui";
import { isUnconstrained, patternError } from "../shared/auto-include";
import { type AutoGroupBy, type ConditionField, type GroupExclude, type GroupInclude, type GroupOrder, defaultExcludeOf } from "../shared/groups";
import type { IncludeChoices } from "../shared/list-model";
import { type Option, Segmented, SwitchRow, placeholderColor } from "./form-controls";
import { type MessageKey, useT } from "./i18n";
import { RuleBuilder } from "./rule-builder";

const GROUP_BY_OPTIONS: readonly Option<AutoGroupBy>[] = [
  { label: "options.none", value: "none" },
  { label: "options.project", value: "project" },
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
  { label: "include.excludeParent", value: "parent" },
];
const EXCLUDE_HINTS: Record<GroupExclude, MessageKey> = {
  nowhere: "include.excludeNowhereHint",
  projects: "include.excludeProjectsHint",
  groups: "include.excludeGroupsHint",
  parent: "include.excludeParentHint",
};
/** Widest the "Group by", "Order" and exclusion controls get. */
const GROUP_BY_WIDTH = 340;
/** "Group by" has five options: it may take more of the row, leaving its name room for a short label. */
const WIDE_GROUP_BY_WIDTH = 400;
/** Below this width a control goes under its name. */
const STACK_BELOW = 300;

/**
 * The group editor's automatic inclusion section: a switch, then (when on) the rule as rows of conditions (see
 * `RuleBuilder`), how the matches sub-group ("Group by"), their predefined order ("Order"), and where they stop
 * showing (exclusion, `GroupInclude.exclude`; unset shows the group kind's default).
 */
export function IncludeFields({
  value,
  onChange,
  choices,
  fields,
  projectGroup,
  touch,
  dismissRef,
  theme,
}: {
  value: GroupInclude;
  onChange(next: GroupInclude): void;
  choices: IncludeChoices;
  /** The fields a condition can test (a project group has no Project, and Host only for a merged project). */
  fields: readonly ConditionField[];
  /** The group is a project group: its exclusion defaults to "projects" rather than "nowhere". */
  projectGroup: boolean;
  /** Touch layout: dropdowns open in a sheet instead of a popover. */
  touch: boolean;
  /**
   * Set while a dropdown is open: closes it. The editor's modal takes Escape (and its other dismissals) first, and
   * calls this instead of closing while it is set.
   */
  dismissRef?: MutableRefObject<(() => void) | null>;
  theme: PluginTheme;
}) {
  const t = useT();
  const [width, setWidth] = useState(0);
  const stacked = width > 0 && width < STACK_BELOW;
  const exclude = value.exclude ?? defaultExcludeOf(projectGroup);
  const controlWidth = Math.max(200, Math.min(GROUP_BY_WIDTH, width > 0 ? width : GROUP_BY_WIDTH));
  const groupByOptions = projectGroup ? GROUP_BY_OPTIONS.filter((option) => option.value !== "project") : GROUP_BY_OPTIONS;
  const groupByWidth =
    groupByOptions.length > 4 ? Math.max(200, Math.min(WIDE_GROUP_BY_WIDTH, width > 0 ? (stacked ? width : width - 80) : WIDE_GROUP_BY_WIDTH)) : controlWidth;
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
          {isUnconstrained(value) ? (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, lineHeight: 17, marginTop: -6 }}>
              {t("include.everything")}
            </Text>
          ) : null}
          <RuleBuilder
            sections={value.sections}
            naming={value.groupBy === "name"}
            onChange={(sections) => onChange({ ...value, sections })}
            choices={choices}
            fields={fields}
            touch={touch}
            dismissRef={dismissRef}
            theme={theme}
          />
          <View style={{ gap: 6, marginTop: 4 }}>
            <View style={{ flexDirection: stacked ? "column" : "row", alignItems: stacked ? "flex-start" : "center", gap: 8 }}>
              <Text numberOfLines={1} style={{ flex: stacked ? undefined : 1, color: theme.colors.foreground, fontSize: 13 }}>
                {t("options.groupBy")}
              </Text>
              <Segmented
                label={t("options.groupBy")}
                // A project group holds one project: grouping by project would make one sub-group.
                options={groupByOptions}
                value={value.groupBy}
                onChange={(groupBy) => onChange({ ...value, groupBy })}
                disabled={false}
                width={groupByWidth}
                theme={theme}
              />
            </View>
            {value.groupBy !== "none" ? (
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, lineHeight: 17 }}>
                {value.groupBy === "project"
                  ? t("include.groupByProjectHint")
                  : value.groupBy === "name"
                  ? // Rows are tried in order: the first a workspace matches names it (see the rule builder's grips).
                    value.sections.length > 1
                    ? `${t("include.groupByNameHint")} ${t("include.rowOrderHint")}`
                    : t("include.groupByNameHint")
                  : value.groupBy === "pullRequestStack"
                    ? t("include.groupByStackHint")
                    : t("include.groupByPullRequestHint")}
              </Text>
            ) : null}
            {value.groupBy === "name" ? (
              <NamePatternField
                value={value.namePattern}
                onChange={(namePattern) => onChange({ ...value, namePattern })}
                theme={theme}
              />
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
            <SwitchRow
              label={t("include.includeClaimed")}
              value={value.includeClaimed}
              onChange={(includeClaimed) => onChange({ ...value, includeClaimed })}
              disabled={false}
              theme={theme}
            />
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, lineHeight: 17 }}>{t("include.includeClaimedHint")}</Text>
          </View>
        </>
      ) : null}
    </View>
  );
}

const MONOSPACE = Platform.select({ web: "ui-monospace, SFMono-Regular, Menlo, monospace", ios: "Menlo", default: "monospace" });

/**
 * Group by Name's optional naming pattern: a regex whose first capture group (else its whole match) names a
 * workspace's group, tried on the title then the branch. Empty: the rule's own patterns name the groups.
 */
function NamePatternField({ value, onChange, theme }: { value: string; onChange(next: string): void; theme: PluginTheme }) {
  const t = useT();
  const error = patternError(value);
  return (
    <View style={{ gap: 4 }}>
      <Text style={{ color: theme.colors.foreground, fontSize: 13 }}>{t("include.namePattern")}</Text>
      <TextInput
        value={value}
        onChangeText={onChange}
        placeholder={t("common.example", { value: "(CT-\\d+)" })}
        placeholderTextColor={placeholderColor(theme)}
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        maxLength={500}
        accessibilityLabel={t("include.namePattern")}
        style={{
          minHeight: 32,
          paddingHorizontal: 8,
          paddingVertical: 0,
          borderRadius: 6,
          borderWidth: 1,
          borderColor: error ? theme.colors.statusDanger : theme.colors.border,
          backgroundColor: theme.colors.surface1,
          color: theme.colors.foreground,
          fontSize: 13,
          fontFamily: MONOSPACE,
        }}
      />
      <Text style={{ color: error ? theme.colors.statusDanger : theme.colors.foregroundMuted, fontSize: 12, lineHeight: 17 }}>
        {error ? t("include.invalidPattern", { message: error }) : t("include.namePatternHint")}
      </Text>
    </View>
  );
}
