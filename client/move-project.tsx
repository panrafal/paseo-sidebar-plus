import type { PluginTheme } from "@getpaseo/plugin";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { type Group, parentOf, subgroupsOf, topLevelGroups } from "../shared/groups";
import { resolveProjectGroup } from "../shared/project-identity";
import { GroupIconView, groupColorValue } from "./group-editor";
import { useGroups } from "./groups";
import { useT } from "./i18n";
import { MenuError, MenuItem, MenuSeparator } from "./popover-menu";

export interface ProjectTarget {
  /** Project node key (`ProjectRef.key`, or `name:<name>` for a merged project). */
  key: string;
  title: string;
  /** Keys whose stored entries apply when the project has none of its own (see `shared/project-identity.ts`). */
  fallbackKeys?: readonly string[];
}

/** Left padding of a subgroup choice under its group: the leading icon column plus the gap. */
const SUBGROUP_INDENT = 28;

/** A project group a workspace can be placed in, titled with its project ("<project> / <group>"). */
export interface ProjectGroupChoice {
  readonly group: Group;
  readonly title: string;
}

/** A group choice: its icon (or color dot) and name tinted by its color, as on the group heading. */
function GroupChoice({
  group,
  label,
  selected,
  disabled,
  indent,
  onPress,
  theme,
}: {
  group: Group;
  /** Shown instead of the group name. */
  label?: string;
  selected: boolean;
  disabled: boolean;
  indent?: number;
  onPress(): void;
  theme: PluginTheme;
}) {
  const color = groupColorValue(group.color, theme);
  return (
    <MenuItem
      label={label ?? group.name}
      icon={null}
      // As in the group heading: a set color tints the name; no color keeps the default text color.
      labelColor={group.color ? color : undefined}
      role="radio"
      checked={selected}
      disabled={disabled}
      indent={indent}
      onPress={onPress}
      theme={theme}
      leading={
        group.icon ? (
          <GroupIconView icon={group.icon} color={color} size={14} />
        ) : (
          <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color }} />
        )
      }
    />
  );
}

/**
 * "Move to group" page of the project menu: the groups and subgroups, Ungrouped, and New group. Picking an
 * option saves and closes the menu (`onDone`).
 */
export function MoveProjectChoices({
  projectKey,
  fallbackKeys = [],
  onDone,
  onNewGroup,
  theme,
}: {
  projectKey: string;
  fallbackKeys?: readonly string[];
  onDone(): void;
  onNewGroup(): void;
  theme: PluginTheme;
}) {
  const t = useT();
  const { state, groups, moveProject } = useGroups();
  const [busy, setBusy] = useState(false);
  useEffect(() => setBusy(false), [projectKey]);

  const current = resolveProjectGroup(groups, projectKey, fallbackKeys)?.id ?? null;
  const disabled = state.status !== "ready" || busy;
  const choose = async (groupId: string | null) => {
    if (groupId === current) return onDone();
    setBusy(true);
    const ok = await moveProject(projectKey, groupId, fallbackKeys);
    setBusy(false);
    if (ok) onDone();
  };

  return (
    <>
      {topLevelGroups(groups).map((group) => (
        <View key={group.id}>
          <GroupChoice
            group={group}
            selected={current === group.id}
            disabled={disabled}
            onPress={() => void choose(group.id)}
            theme={theme}
          />
          {subgroupsOf(groups, group.id).map((subgroup) => (
            <GroupChoice
              key={subgroup.id}
              group={subgroup}
              selected={current === subgroup.id}
              disabled={disabled}
              indent={SUBGROUP_INDENT}
              onPress={() => void choose(subgroup.id)}
              theme={theme}
            />
          ))}
        </View>
      ))}
      <MenuItem
        label={t("common.ungrouped")}
        icon="FolderMinus"
        role="radio"
        checked={current === null}
        disabled={disabled}
        onPress={() => void choose(null)}
        theme={theme}
      />
      <MenuSeparator theme={theme} />
      <MenuItem label={t("common.newGroupEllipsis")} icon="Plus" onPress={onNewGroup} theme={theme} />
      <MenuError message={state.saveError} theme={theme} />
    </>
  );
}

/**
 * "Move to group" page of a workspace's menu (project groupings): the groups and subgroups, and "Back to its
 * project" while the workspace sits in a group. Picking an option saves and closes the menu (`onDone`).
 */
export function MoveWorkspaceChoices({
  current,
  projectGroups = [],
  back,
  onChoose,
  onDone,
  theme,
}: {
  /**
   * The group the workspace sits in directly; null while it is in its project. Several workspaces (selection mode):
   * undefined when they are not all in the same place, so no choice is checked.
   */
  current: string | null | undefined;
  /** The label of the item back to the project, or null to leave it out; defaults to "Back to its project" while in a group. */
  back?: string | null;
  /** Its own project's groups, after the other groups. */
  projectGroups?: readonly ProjectGroupChoice[];
  onChoose(groupId: string | null): Promise<boolean>;
  onDone(): void;
  theme: PluginTheme;
}) {
  const t = useT();
  const { state, groups } = useGroups();
  const [busy, setBusy] = useState(false);
  const disabled = state.status !== "ready" || busy;
  const choose = async (groupId: string | null) => {
    if (groupId === current) return onDone();
    setBusy(true);
    const ok = await onChoose(groupId);
    setBusy(false);
    if (ok) onDone();
  };
  return (
    <>
      {topLevelGroups(groups).map((group) => (
        <View key={group.id}>
          <GroupChoice
            group={group}
            selected={current === group.id}
            disabled={disabled}
            onPress={() => void choose(group.id)}
            theme={theme}
          />
          {subgroupsOf(groups, group.id).map((subgroup) => (
            <GroupChoice
              key={subgroup.id}
              group={subgroup}
              selected={current === subgroup.id}
              disabled={disabled}
              indent={SUBGROUP_INDENT}
              onPress={() => void choose(subgroup.id)}
              theme={theme}
            />
          ))}
        </View>
      ))}
      {projectGroups.length > 0 && topLevelGroups(groups).length > 0 ? <MenuSeparator theme={theme} /> : null}
      {projectGroups.map(({ group, title }) => (
        <GroupChoice
          key={group.id}
          group={group}
          label={title}
          selected={current === group.id}
          disabled={disabled}
          onPress={() => void choose(group.id)}
          theme={theme}
        />
      ))}
      {(back === undefined ? current !== null : back !== null) ? (
        <>
          <MenuSeparator theme={theme} />
          <MenuItem
            label={back ?? t("workspaceMenu.backToProject")}
            icon="FolderOutput"
            disabled={disabled}
            onPress={() => void choose(null)}
            theme={theme}
          />
        </>
      ) : null}
      <MenuError message={state.saveError} theme={theme} />
    </>
  );
}

/**
 * "Move to group" page of a subgroup's menu: the other top-level groups, and Make top-level. Picking an option
 * saves and closes the menu (`onDone`).
 */
export function MoveGroupChoices({ group, onDone, theme }: { group: Group; onDone(): void; theme: PluginTheme }) {
  const t = useT();
  const { state, groups, moveGroup } = useGroups();
  const [busy, setBusy] = useState(false);
  useEffect(() => setBusy(false), [group.id]);

  const current = parentOf(groups, group)?.id ?? null;
  const disabled = state.status !== "ready" || busy;
  const choose = async (parentId: string | null) => {
    if (parentId === current) return onDone();
    setBusy(true);
    const ok = await moveGroup(group.id, parentId);
    setBusy(false);
    if (ok) onDone();
  };

  return (
    <>
      {topLevelGroups(groups)
        .filter((entry) => entry.id !== group.id)
        .map((entry) => (
          <GroupChoice
            key={entry.id}
            group={entry}
            selected={current === entry.id}
            disabled={disabled}
            onPress={() => void choose(entry.id)}
            theme={theme}
          />
        ))}
      <MenuSeparator theme={theme} />
      <MenuItem
        label={t("move.makeTopLevel")}
        icon="FolderUp"
        role="radio"
        checked={current === null}
        disabled={disabled}
        onPress={() => void choose(null)}
        theme={theme}
      />
      <MenuError message={state.saveError} theme={theme} />
    </>
  );
}
