import type { PluginTheme } from "@getpaseo/plugin";
import { type WorkspaceRef, usePaseo, useWorkspaces } from "@getpaseo/plugin/client";
import { Icon, copyText, useToast } from "@getpaseo/plugin/client/ui";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { WorkspaceRecord } from "../shared/list-model";
import { themeScheme, useWorkspaceLabelColors, workspaceReadMarks } from "./fork-sdk";
import { useT } from "./i18n";
import { LabelBadge } from "./label-badge";
import { MoveWorkspaceChoices, type ProjectGroupChoice } from "./move-project";
import {
  ActionMenu,
  type MenuAnchor,
  MenuConfirm,
  MenuError,
  MenuItem,
  MenuTextField,
  measureAnchor,
  menuRowMetrics,
  useMenuPresentation,
} from "./popover-menu";
import { type CheckState, SelectionCheckbox } from "./selection-checkbox";
import { useEscapeKey } from "./web";

/** A selected workspace's pull request, for Copy. */
export interface SelectionPullRequest {
  readonly number: number | null;
  readonly url: string | null;
}

/** Selection mode's Move, in the project groupings: where the selected workspaces can go. */
export interface SelectionMove {
  /** The group every selected workspace sits in directly; null when all are in their projects; undefined when mixed. */
  readonly current: string | null | undefined;
  /** Some selected workspace sits in a group, so "Back to their projects" applies. */
  readonly anyPlaced: boolean;
  /** The project groups of the one project every selected workspace belongs to; empty otherwise. */
  readonly projectGroups: readonly ProjectGroupChoice[];
  /** Places every selected workspace in the group (null: back in its project), in one save; false when it failed. */
  onMove(groupId: string | null): Promise<boolean>;
}

type PanelMenu = "archive" | "addLabels" | "removeLabels" | "move";

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** How long the pointer rests on an action before its tooltip shows (the view header's delay). */
const TOOLTIP_DELAY = 500;

/**
 * The panel of selection mode, docked at the bottom of the list while the list selects (see `RowSelectionContext`):
 * "N selected", Done, and actions on every selected workspace: archive, add labels, remove labels, move to a group
 * (project groupings), hide, mark as read and as unread (forked app), copy their details. Actions are disabled while
 * nothing is selected. Archive, Move and Hide take the workspaces they affected out of the selection; Copy, labels
 * and marks leave it as it is. Escape (web) leaves selection mode, unless one of its popovers is open.
 */
export function SelectionPanel({
  selected,
  records,
  confirmArchive,
  archiveLater,
  move,
  hiddenKeys,
  onHide,
  hostLabel,
  pullRequestOf,
  onDeselect,
  onExit,
  touch,
  theme,
  fontSize,
  lineHeight,
}: {
  /** Selected workspaces the host lists, in list order. */
  selected: readonly { readonly record: WorkspaceRecord; readonly reference: WorkspaceRef }[];
  /** Every workspace (unfiltered): the labels in use on the selected workspaces' hosts. */
  records: readonly WorkspaceRecord[];
  /** "Confirm before archiving": Archive asks first; off, the workspaces go behind the undo bar. */
  confirmArchive: boolean;
  /** Hides a workspace now and archives it once the undo bar runs out (see `client/archive-undo.tsx`). */
  archiveLater(reference: WorkspaceRef, title: string): void;
  /** Null outside the project groupings: no Move. */
  move: SelectionMove | null;
  /** Workspaces already hidden behind "Show more". */
  hiddenKeys: ReadonlySet<string>;
  /** Hides the workspaces in one save; false when it failed. */
  onHide(workspaceKeys: readonly string[]): Promise<boolean>;
  hostLabel(hostId: string): string;
  pullRequestOf(record: WorkspaceRecord): SelectionPullRequest | null;
  /** Takes workspaces out of the selection (staying in selection mode). */
  onDeselect(workspaceKeys: readonly string[]): void;
  /** Leaves selection mode. */
  onExit(): void;
  touch: boolean;
  theme: PluginTheme;
  fontSize: number;
  lineHeight: number;
}) {
  const t = useT();
  const paseo = usePaseo();
  const toast = useToast();
  const [menu, setMenu] = useState<{ kind: PanelMenu; anchor: MenuAnchor | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const count = selected.length;
  const none = count === 0;
  useEscapeKey(menu === null, onExit);
  // A popover over an emptied selection has nothing left to act on.
  useEffect(() => {
    if (none) setMenu(null);
  }, [none]);

  const handleOf = (reference: WorkspaceRef) => paseo.workspaces.ref(reference);
  /** Paseo's mark read / unread exist on this app's workspace handles (forked app); probed on any workspace. */
  const probe = selected[0]?.reference ?? null;
  const [marksAvailable, setMarksAvailable] = useState(false);
  useEffect(() => {
    if (!probe) return;
    try {
      setMarksAvailable(workspaceReadMarks(paseo.workspaces.ref(probe)) !== null);
    } catch {
      // An offline host has no handle; keep what is known.
    }
  }, [paseo, probe]);
  const toRead = selected.filter(({ record }) => record.indicator === "attention" || record.indicator === "failed");
  const toUnread = selected.filter(({ record }) => record.indicator === "done");
  const toHide = selected.filter(({ record }) => !hiddenKeys.has(record.key));

  /** Runs `action` on each workspace; failures show as toasts (`failure`), the rest go on. Resolves the keys that worked. */
  const forEach = async (
    entries: readonly { readonly record: WorkspaceRecord; readonly reference: WorkspaceRef }[],
    action: (reference: WorkspaceRef) => Promise<unknown>,
    failure: (record: WorkspaceRecord, message: string) => string,
  ): Promise<string[]> => {
    const results = await Promise.allSettled(
      entries.map(async ({ reference }) => {
        await action(reference);
      }),
    );
    const done: string[] = [];
    results.forEach((result, index) => {
      const { record } = entries[index];
      if (result.status === "fulfilled") done.push(record.key);
      else toast.error(failure(record, errorText(result.reason)));
    });
    return done;
  };
  const titleOf = (record: WorkspaceRecord) => record.title ?? record.name;

  const archiveNow = async () => {
    setBusy(true);
    const entries = selected;
    setMenu(null);
    const done = await forEach(
      entries,
      (reference) => handleOf(reference).archive(),
      (record, message) => t("archiveUndo.failed", { name: titleOf(record), message }),
    );
    setBusy(false);
    onDeselect(done);
  };
  const archive = (anchor: MenuAnchor | null) => {
    if (confirmArchive) return setMenu({ kind: "archive", anchor });
    for (const { record, reference } of selected) archiveLater(reference, titleOf(record));
    onDeselect(selected.map(({ record }) => record.key));
  };

  const mark = async (entries: typeof selected, read: boolean) => {
    setBusy(true);
    await forEach(
      entries,
      async (reference) => {
        const marks = workspaceReadMarks(handleOf(reference));
        if (marks) await (read ? marks.markRead() : marks.markUnread());
      },
      (record, message) => `${titleOf(record)}: ${message}`,
    );
    setBusy(false);
  };

  const hide = async () => {
    const keys = toHide.map(({ record }) => record.key);
    setBusy(true);
    const ok = await onHide(keys);
    setBusy(false);
    if (ok) onDeselect(keys);
    else toast.error(t("commands.hideFailed"));
  };

  // Each selected workspace's directory, for Copy: the plugin snapshot has it, the records do not.
  const selectedKeys = useMemo(() => new Set(selected.map(({ record }) => record.key)), [selected]);
  const directoryGroups = useWorkspaces({
    where: (workspace) => selectedKeys.has(workspace.ref.key),
    groupBy: (workspace) => JSON.stringify([workspace.ref.key, workspace.directory]),
  });
  const directories = useMemo(
    () => new Map(directoryGroups.map((group) => JSON.parse(group.key) as [string, string])),
    [directoryGroups],
  );
  const copy = async () => {
    const blocks = selected.map(({ record }) => {
      const pr = pullRequestOf(record);
      const fields: [string, string | null | undefined][] = [
        ["Name", titleOf(record)],
        ["Project", record.projectName],
        ["Host", hostLabel(record.hostId)],
        ["Path", directories.get(record.key)],
        ["PR", pr ? [pr.number !== null ? `#${pr.number}` : null, pr.url].filter(Boolean).join(" ") : null],
        ["ID", record.id],
      ];
      return fields
        .filter((field): field is [string, string] => typeof field[1] === "string" && field[1].length > 0)
        .map(([name, value]) => `${name}: ${value}`)
        .join("\n");
    });
    try {
      await copyText(blocks.join("\n\n"));
      toast.show(t("selection.copied", { count: blocks.length }), { variant: "success" });
    } catch (failure) {
      toast.error(errorText(failure));
    }
  };

  const actions: PanelAction[] = [
    { id: "archive", icon: "Archive", label: t("selection.archive"), disabled: none, onPress: archive },
    { id: "addLabels", icon: "Tag", corner: "Plus", label: t("selection.addLabels"), disabled: none, onPress: (anchor) => setMenu({ kind: "addLabels", anchor }) },
    {
      id: "removeLabels",
      icon: "Tag",
      corner: "Minus",
      label: t("selection.removeLabels"),
      disabled: none || !selected.some(({ record }) => record.labels.length > 0),
      onPress: (anchor) => setMenu({ kind: "removeLabels", anchor }),
    },
    ...(move
      ? [{ id: "move", icon: "FolderInput", label: t("common.moveToGroup"), disabled: none, onPress: (anchor: MenuAnchor | null) => setMenu({ kind: "move", anchor }) }]
      : []),
    { id: "hide", icon: "EyeOff", label: t("selection.hide"), disabled: toHide.length === 0, onPress: () => void hide() },
    ...(marksAvailable
      ? [
          { id: "markRead", icon: "CircleCheck", label: t("workspaceMenu.markRead"), disabled: toRead.length === 0, onPress: () => void mark(toRead, true) },
          { id: "markUnread", icon: "Circle", label: t("workspaceMenu.markUnread"), disabled: toUnread.length === 0, onPress: () => void mark(toUnread, false) },
        ]
      : []),
    { id: "copy", icon: "Copy", label: t("selection.copy"), disabled: none, onPress: () => void copy() },
  ];

  const dark = themeScheme(theme) === "dark";
  const menuTitle =
    menu?.kind === "archive"
      ? t("selection.archive")
      : menu?.kind === "addLabels"
        ? t("selection.addLabels")
        : menu?.kind === "removeLabels"
          ? t("selection.removeLabels")
          : t("common.moveToGroup");
  return (
    <View
      accessibilityLabel={t("selection.title")}
      style={{
        margin: 8,
        marginTop: 4,
        paddingVertical: 6,
        paddingHorizontal: 8,
        gap: 4,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface1,
        shadowColor: "#000000",
        shadowOpacity: dark ? 0.35 : 0.12,
        shadowRadius: 10,
        shadowOffset: { width: 0, height: 4 },
        elevation: 6,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingLeft: 4 }}>
        <Text
          accessibilityLiveRegion="polite"
          numberOfLines={1}
          style={{ flex: 1, minWidth: 0, color: theme.colors.foreground, fontSize, lineHeight }}
        >
          {t("selection.count", { count })}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("selection.doneA11y")}
          onPress={onExit}
          hitSlop={4}
          style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
            minHeight: 28,
            paddingHorizontal: 10,
            borderRadius: 8,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: pressed || hovered ? theme.colors.surface2 : "transparent",
          })}
        >
          <Text style={{ color: theme.colors.accent, fontSize, lineHeight, fontWeight: "600" }}>{t("selection.done")}</Text>
        </Pressable>
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 2 }}>
        {actions.map((action, index) => (
          <PanelButton
            key={action.id}
            action={action}
            busy={busy}
            touch={touch}
            tipAlign={index < actions.length / 2 ? "start" : "end"}
            theme={theme}
          />
        ))}
      </View>
      <ActionMenu
        open={menu !== null && !none}
        touch={touch}
        anchor={menu?.anchor ?? null}
        title={menuTitle}
        onClose={() => setMenu(null)}
        theme={theme}
      >
        {menu?.kind === "archive" ? (
          <MenuConfirm
            message={t("selection.archiveConfirm", { count })}
            confirmLabel={t("selection.archive")}
            disabled={busy}
            onCancel={() => setMenu(null)}
            onConfirm={() => void archiveNow()}
            theme={theme}
          />
        ) : null}
        {menu?.kind === "addLabels" || menu?.kind === "removeLabels" ? (
          <LabelsPage mode={menu.kind === "addLabels" ? "add" : "remove"} selected={selected} records={records} theme={theme} />
        ) : null}
        {menu?.kind === "move" && move ? (
          <MoveWorkspaceChoices
            current={move.current}
            projectGroups={move.projectGroups}
            back={move.anyPlaced ? t("selection.backToProjects") : null}
            onChoose={async (groupId) => {
              const ok = await move.onMove(groupId);
              if (ok) onDeselect(selected.map(({ record }) => record.key));
              return ok;
            }}
            onDone={() => setMenu(null)}
            theme={theme}
          />
        ) : null}
      </ActionMenu>
    </View>
  );
}

interface PanelAction {
  readonly id: string;
  readonly icon: string;
  /** A small second icon at the icon's corner (+ / − on the label actions). */
  readonly corner?: string;
  readonly label: string;
  readonly disabled: boolean;
  onPress(anchor: MenuAnchor | null): void;
}

/**
 * One action of the panel: an icon button with its name as a tooltip on pointer layouts (after a rest, above the
 * button, kept inside the panel's edge on its side), and the name under the icon on touch, where nothing hovers.
 */
function PanelButton({
  action,
  busy,
  touch,
  tipAlign,
  theme,
}: {
  action: PanelAction;
  busy: boolean;
  touch: boolean;
  tipAlign: "start" | "end";
  theme: PluginTheme;
}) {
  const ref = useRef<View>(null);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [tipShown, setTipShown] = useState(false);
  const resting = !touch && (hovered || focused);
  useEffect(() => {
    if (!resting) {
      setTipShown(false);
      return;
    }
    const timer = setTimeout(() => setTipShown(true), TOOLTIP_DELAY);
    return () => clearTimeout(timer);
  }, [resting]);
  const disabled = action.disabled || busy;
  const color = disabled ? theme.colors.foregroundMuted : resting ? theme.colors.foreground : theme.colors.foregroundMuted;
  return (
    <View style={{ position: "relative" }}>
      <Pressable
        ref={ref}
        accessibilityRole="button"
        accessibilityLabel={action.label}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={() => {
          setHovered(false);
          setFocused(false);
          measureAnchor(ref.current, action.onPress);
        }}
        onHoverIn={() => setHovered(true)}
        onHoverOut={() => setHovered(false)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={({ pressed }) => ({
          minWidth: touch ? 56 : 30,
          height: touch ? 48 : 30,
          paddingHorizontal: touch ? 4 : 0,
          borderRadius: 8,
          alignItems: "center",
          justifyContent: "center",
          gap: 2,
          opacity: disabled ? 0.45 : 1,
          backgroundColor: !disabled && (pressed || resting) ? theme.colors.surface2 : "transparent",
        })}
      >
        <View>
          <Icon name={action.icon} color={color} size={16} />
          {action.corner ? (
            <View
              style={{
                position: "absolute",
                right: -4,
                bottom: -3,
                borderRadius: 5,
                backgroundColor: theme.colors.surface1,
              }}
            >
              <Icon name={action.corner} color={color} size={10} />
            </View>
          ) : null}
        </View>
        {touch ? (
          <Text numberOfLines={1} style={{ color, fontSize: 11, lineHeight: 14 }}>
            {action.label}
          </Text>
        ) : null}
      </Pressable>
      {tipShown ? (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            bottom: 34,
            ...(tipAlign === "start" ? { left: 0 } : { right: 0 }),
            zIndex: 2,
            paddingHorizontal: 6,
            paddingVertical: 3,
            borderRadius: 4,
            borderWidth: 1,
            borderColor: theme.colors.border,
            backgroundColor: theme.colors.surface2,
          }}
        >
          <Text numberOfLines={1} style={{ color: theme.colors.foreground, fontSize: 11, lineHeight: 14 }}>
            {action.label}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

/**
 * The labels popover of the panel. Add: every label of the selected workspaces' hosts (the app's catalog where the
 * forked app shares it, else the labels in use), searchable, with "Create <name>"; choosing one assigns it to every
 * selected workspace that lacks it. Remove: the labels some selected workspace carries; choosing one removes it from
 * each that has it. A label's checkbox shows how many selected workspaces carry it (all, some, none). The popover stays
 * open, so several labels can be applied in a row.
 */
function LabelsPage({
  mode,
  selected,
  records,
  theme,
}: {
  mode: "add" | "remove";
  selected: readonly { readonly record: WorkspaceRecord; readonly reference: WorkspaceRef }[];
  records: readonly WorkspaceRecord[];
  theme: PluginTheme;
}) {
  const t = useT();
  const paseo = usePaseo();
  const catalog = useWorkspaceLabelColors();
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hostIds = useMemo(() => new Set(selected.map(({ record }) => record.hostId)), [selected]);
  const known = useMemo(() => {
    const names = new Set<string>();
    if (mode === "remove") for (const { record } of selected) for (const label of record.labels) names.add(label);
    else {
      for (const record of records) if (hostIds.has(record.hostId)) for (const label of record.labels) names.add(label);
      for (const label of catalog ?? []) if (hostIds.has(label.hostId)) names.add(label.name);
    }
    return [...names].sort((a, b) => a.localeCompare(b));
  }, [mode, selected, records, hostIds, catalog]);
  /** The host a badge takes its colors from: the one host, else any (null). */
  const badgeHost = hostIds.size === 1 ? [...hostIds][0] : null;
  const stateOf = (label: string): CheckState => {
    const carrying = selected.filter(({ record }) => record.labels.includes(label)).length;
    return carrying === 0 ? "unchecked" : carrying === selected.length ? "checked" : "mixed";
  };

  const apply = async (label: string) => {
    const assigned = mode === "add";
    // Only the workspaces the label changes.
    const targets = selected.filter(({ record }) => record.labels.includes(label) !== assigned);
    if (busy || targets.length === 0) return;
    setBusy(true);
    setError(null);
    const results = await Promise.allSettled(
      targets.map(({ reference }) => paseo.workspaces.ref(reference).setLabel(label, { assigned })),
    );
    const failed = results.find((result): result is PromiseRejectedResult => result.status === "rejected");
    if (failed) setError(errorText(failed.reason));
    setBusy(false);
  };

  const search = query.trim();
  const needle = search.toLowerCase();
  const matches = needle ? known.filter((label) => label.toLowerCase().includes(needle)) : known;
  const exact = known.find((label) => label.toLowerCase() === needle) ?? null;
  const canCreate = mode === "add" && search.length > 0 && exact === null;
  const submit = () => {
    if (exact) void apply(exact);
    else if (canCreate) void apply(search).then(() => setQuery(""));
  };
  return (
    <>
      <MenuTextField
        value={query}
        onChangeText={setQuery}
        onSubmitEditing={submit}
        placeholder={t("workspaceMenu.labelSearch")}
        accessibilityLabel={t("workspaceMenu.labelSearch")}
        maxLength={64}
        theme={theme}
      />
      {known.length === 0 && !canCreate ? (
        <EmptyNote text={mode === "add" ? t("workspaceMenu.noLabels") : t("selection.noLabelsToRemove")} theme={theme} />
      ) : null}
      {matches.map((label) => {
        const state = stateOf(label);
        return (
          <MenuItem
            key={label}
            label={label}
            content={<LabelBadge name={label} hostId={badgeHost} theme={theme} fontSize={13} lineHeight={18} accessible={false} />}
            icon={null}
            leading={<SelectionCheckbox state={state} touch={false} theme={theme} />}
            role="checkbox"
            checked={state === "checked"}
            disabled={busy}
            onPress={() => void apply(label)}
            theme={theme}
          />
        );
      })}
      {canCreate ? (
        <MenuItem
          label={t("workspaceMenu.createLabel", { name: search })}
          icon="Plus"
          disabled={busy}
          onPress={() => void apply(search).then(() => setQuery(""))}
          theme={theme}
        />
      ) : null}
      <MenuError message={error} theme={theme} />
    </>
  );
}

function EmptyNote({ text, theme }: { text: string; theme: PluginTheme }): ReactNode {
  const row = menuRowMetrics(useMenuPresentation());
  return (
    <Text
      style={{
        color: theme.colors.foregroundMuted,
        fontSize: 13,
        lineHeight: 18,
        paddingHorizontal: row.marginHorizontal + row.paddingHorizontal,
        paddingVertical: 6,
      }}
    >
      {text}
    </Text>
  );
}
