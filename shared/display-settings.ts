import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";
import { filtersSchema } from "./filters";
import { BASE_GROUP_COLORS } from "./groups";

/** Where a row field renders. Line 1 (status dot, title, last activity) is fixed. */
export const FIELD_PLACEMENTS = ["line2", "line3", "hidden"] as const;
export type FieldPlacement = (typeof FIELD_PLACEMENTS)[number];

/** Configurable row fields, in their default render order within a line (see `fieldOrder`). */
export const ROW_FIELDS = [
  "host",
  "branch",
  "project",
  "pullRequest",
  "checks",
  "pullRequestReview",
  "pullRequestStack",
  "diffStats",
  "services",
  "labels",
] as const;
export type RowField = (typeof ROW_FIELDS)[number];

export const DEFAULT_FIELD_PLACEMENTS: Readonly<Record<RowField, FieldPlacement>> = {
  host: "line2",
  branch: "line2",
  project: "hidden",
  pullRequest: "line3",
  checks: "line3",
  pullRequestReview: "line3",
  pullRequestStack: "line3",
  services: "line3",
  labels: "line3",
  diffStats: "line3",
};

/** Host tag color: none (muted text, no fill), the theme accent, or one of the named group colors. */
export const HOST_COLORS = ["none", "accent", ...BASE_GROUP_COLORS] as const;
export type HostColor = (typeof HOST_COLORS)[number];

/** Line 1 text: the workspace title (falling back to its name), its name, or its branch. */
export const TITLE_SOURCES = ["title", "name", "branch"] as const;
export type TitleSource = (typeof TITLE_SOURCES)[number];

/**
 * Checks badge: icon plus text ("passed", "2 failed"), or icon only. Hiding it is placing the field in Hidden;
 * version 2 had a "none" display for that (see `migrate`).
 */
export const CHECKS_DISPLAYS = ["iconAndText", "icon"] as const;
export type ChecksDisplay = (typeof CHECKS_DISPLAYS)[number];

/** Host field: icon and host name, or the icon only. */
export const HOST_DISPLAYS = ["iconAndName", "icon"] as const;
export type HostDisplay = (typeof HOST_DISPLAYS)[number];

/** Project field: the project's icon and name, the icon only, or the name only. */
export const PROJECT_DISPLAYS = ["iconAndName", "icon", "name"] as const;
export type ProjectDisplay = (typeof PROJECT_DISPLAYS)[number];

/**
 * Sidebar sections, as in Paseo's sidebar grouping: by project (with Sidebar+ groups), by project name (projects
 * with the same name on several hosts merged, with groups too), by status bucket, or one section per label
 * (plus Unlabelled). Pinned workspaces keep their own section in every mode.
 */
export const GROUPINGS = ["project", "projectName", "status", "label"] as const;
export type Grouping = (typeof GROUPINGS)[number];

/** Workspace order within a project. */
export const SORT_ORDERS = ["name", "lastActivity", "created"] as const;
export type SortOrder = (typeof SORT_ORDERS)[number];

/** What clicking a project header does: toggle collapse, or open the top workspace. */
export const PROJECT_CLICK_ACTIONS = ["off", "single"] as const;
export type ProjectClickAction = (typeof PROJECT_CLICK_ACTIONS)[number];

/** Density: text size, row height, and workspace indentation. "default" matches the dense layout. */
export const TEXT_SIZES = ["small", "default", "large"] as const;
export type TextSize = (typeof TEXT_SIZES)[number];

export const ROW_HEIGHTS = ["compact", "default", "comfortable"] as const;
export type RowHeight = (typeof ROW_HEIGHTS)[number];

/** "none": rows and nested headings start at the list inset, like top-level headings. */
export const INDENTATIONS = ["none", "small", "medium", "large"] as const;
export type Indentation = (typeof INDENTATIONS)[number];

export interface DensityMetrics {
  /** Title and group heading font size and line height. */
  readonly primaryFontSize: number;
  readonly primaryLineHeight: number;
  /** Secondary lines and diff stats font size and line height. */
  readonly secondaryFontSize: number;
  readonly secondaryLineHeight: number;
  readonly rowMinHeight: number;
  readonly rowPaddingVertical: number;
  readonly lineGap: number;
  /** Left padding of a workspace row. */
  readonly rowIndent: number;
  /** Indentation relative to the largest option (1 at large), for nesting inside groups and subgroups. */
  readonly indentScale: number;
}

const TEXT_METRICS: Record<TextSize, Pick<DensityMetrics, "primaryFontSize" | "primaryLineHeight" | "secondaryFontSize" | "secondaryLineHeight">> = {
  small: { primaryFontSize: 12, primaryLineHeight: 16, secondaryFontSize: 11, secondaryLineHeight: 15 },
  default: { primaryFontSize: 13, primaryLineHeight: 18, secondaryFontSize: 12, secondaryLineHeight: 17 },
  large: { primaryFontSize: 15, primaryLineHeight: 20, secondaryFontSize: 13, secondaryLineHeight: 18 },
};

/** Roomy ("comfortable") only pads rows more: its lines sit as close together as on Default. */
const ROW_METRICS: Record<RowHeight, Pick<DensityMetrics, "rowMinHeight" | "rowPaddingVertical" | "lineGap">> = {
  compact: { rowMinHeight: 24, rowPaddingVertical: 3, lineGap: 1 },
  default: { rowMinHeight: 28, rowPaddingVertical: 6, lineGap: 2 },
  comfortable: { rowMinHeight: 36, rowPaddingVertical: 10, lineGap: 2 },
};

/**
 * Left edge of the list: heading chevrons start here, under the view header's search icon
 * (header padding 8 + search border 1 + search padding 8).
 */
export const LIST_INSET = 17;

/** Row indentation past a top-level heading's left padding. */
const INDENT_METRICS: Record<Indentation, number> = { none: 0, small: 4, medium: 10, large: 16 };

/**
 * Version 1 indentation values, mapped to the renamed option with the same spacing. Version 1 "none" meant
 * today's "small" (4px). The current "none" (0px) was added within version 2: this mapping runs only on
 * documents stored before version 2, so a "none" saved since keeps its meaning.
 */
const V1_INDENTATIONS: Record<string, Indentation> = { none: "small", small: "medium", default: "large" };

/**
 * Paseo's widest desktop sidebar (`MAX_SIDEBAR_WIDTH` in the app's panel store, which plugins cannot import; it is
 * resizable from 200 to 600px).
 */
export const PASEO_MAX_SIDEBAR_WIDTH = 600;
/** "Indent only when the sidebar is wide": wide is wider than two thirds of Paseo's widest sidebar. */
export const WIDE_SIDEBAR_WIDTH = Math.round((PASEO_MAX_SIDEBAR_WIDTH * 2) / 3);
/**
 * How far past `WIDE_SIDEBAR_WIDTH` a narrow view must grow to count as wide, so a width hovering at the
 * threshold (a sidebar edge being dragged) does not flip the layout back and forth.
 */
const WIDE_HYSTERESIS = 8;

/**
 * Whether the view counts as wide at `width` (0: not measured yet, so narrow), given whether it did before: wider
 * than `WIDE_SIDEBAR_WIDTH` once wide, and a little wider than that to become wide.
 */
export function isWideSidebar(width: number, wasWide: boolean): boolean {
  return width > WIDE_SIDEBAR_WIDTH + (wasWide ? 0 : WIDE_HYSTERESIS);
}

/** The settings the list lays out with: indentation "None" while "Indent only when the sidebar is wide" holds it back. */
export function effectiveSettings(settings: DisplaySettings, wide: boolean): DisplaySettings {
  return settings.indentOnlyWhenWide && !wide && settings.indentation !== "none"
    ? { ...settings, indentation: "none" }
    : settings;
}

export function densityMetrics(settings: DisplaySettings): DensityMetrics {
  return {
    ...TEXT_METRICS[settings.textSize],
    ...ROW_METRICS[settings.rowHeight],
    rowIndent: LIST_INSET + INDENT_METRICS[settings.indentation],
    indentScale: INDENT_METRICS[settings.indentation] / INDENT_METRICS.large,
  };
}

const placement = z.enum(FIELD_PLACEMENTS);

/** Host-scoped (shared across devices) display preferences. Filters stay per device (`deviceDisplaySettings`). */
/** Version 1 values: indentation options were renamed (see `V1_INDENTATIONS`). */
function migrateV1(values: Record<string, unknown>): Record<string, unknown> {
  const { indentation } = values;
  if (typeof indentation !== "string" || !(indentation in V1_INDENTATIONS)) return values;
  return { ...values, indentation: V1_INDENTATIONS[indentation] };
}

/**
 * Version 2 values: the Checks display "none" hid the badge. It is gone (the field board's Hidden zone hides
 * fields), so a stored "none" becomes the default display with the checks field hidden: nothing reappears.
 */
function migrateV2(values: Record<string, unknown>): Record<string, unknown> {
  if (values.checksDisplay !== "none") return values;
  const fields = typeof values.fields === "object" && values.fields !== null ? values.fields : {};
  return { ...values, checksDisplay: "iconAndText", fields: { ...fields, checks: "hidden" } };
}

export const displaySettings = defineSettings({
  id: "display",
  scope: "host",
  version: 3,
  migrate: (values, fromVersion) => {
    if (typeof values !== "object" || values === null) return values;
    let next = values as Record<string, unknown>;
    if (fromVersion < 2) next = migrateV1(next);
    if (fromVersion < 3) next = migrateV2(next);
    return next;
  },
  schema: z.object({
    fields: z
      .object({
        host: placement.default(DEFAULT_FIELD_PLACEMENTS.host),
        branch: placement.default(DEFAULT_FIELD_PLACEMENTS.branch),
        project: placement.default(DEFAULT_FIELD_PLACEMENTS.project),
        pullRequest: placement.default(DEFAULT_FIELD_PLACEMENTS.pullRequest),
        checks: placement.default(DEFAULT_FIELD_PLACEMENTS.checks),
        pullRequestReview: placement.default(DEFAULT_FIELD_PLACEMENTS.pullRequestReview),
        pullRequestStack: placement.default(DEFAULT_FIELD_PLACEMENTS.pullRequestStack),
        services: placement.default(DEFAULT_FIELD_PLACEMENTS.services),
        labels: placement.default(DEFAULT_FIELD_PLACEMENTS.labels),
        diffStats: placement.default(DEFAULT_FIELD_PLACEMENTS.diffStats),
      })
      .default({ ...DEFAULT_FIELD_PLACEMENTS }),
    /**
     * The order fields render in on their line, as arranged on the preferences board: every field once, the
     * line being `fields`. Empty (documents from before the board) means `ROW_FIELDS` order. Unknown names (a
     * field a later version dropped) are ignored and fields missing from it (added later) follow in
     * `ROW_FIELDS` order: see `orderedFields`. Strings, so a document from a newer version still parses.
     */
    fieldOrder: z.array(z.string()).default([]).catch([]),
    title: z.enum(TITLE_SOURCES).default("title"),
    grouping: z.enum(GROUPINGS).default("project").catch("project"),
    checksDisplay: z.enum(CHECKS_DISPLAYS).default("iconAndText").catch("iconAndText"),
    hostDisplay: z.enum(HOST_DISPLAYS).default("iconAndName").catch("iconAndName"),
    /** How the project field renders on its line; the name alone, tinted by the project's color, by default. */
    projectDisplay: z.enum(PROJECT_DISPLAYS).default("name").catch("name"),
    // `catch`: a stored "manual" value from before Manual moved into the Order row falls back to the default.
    sort: z.enum(SORT_ORDERS).default("created").catch("created"),
    /** Drag workspaces into a saved order per project; workspaces not yet dragged keep their `sort` slot. */
    manualOrder: z.boolean().default(false),
    /** Clicking a project header: "off" toggles collapse; "single" opens the top workspace (the chevron toggles). */
    openTopWorkspaceOn: z.enum(PROJECT_CLICK_ACTIONS).default("off").catch("off"),
    /**
     * Archiving one workspace (row button, ⋮ menu) asks first. Off, it hides the workspace at once and archives it
     * when the undo bar runs out (see `client/archive-undo.tsx`). The project's bulk archive always asks.
     */
    confirmArchive: z.boolean().default(true),
    /** With projects on several hosts: split ungrouped projects by host and tag grouped projects with their host. */
    showHosts: z.boolean().default(true),
    /** Host tag color per host, keyed by server id; unset hosts use the accent. */
    hostColors: z.record(z.string(), z.enum(HOST_COLORS)).default({}),
    /** The view's own search field, on by default: it filters this list in place. */
    showSearchField: z.boolean().default(true),
    /** Show workspaces marked as background. */
    showBackground: z.boolean().default(false),
    /**
     * Show child workspaces (created by an agent of another workspace) beneath their parent, as a tree, in every
     * container that lists the parent too. Children without their own group placement follow their parent's
     * either way (see `ListModel.inheritedGroupOf`).
     */
    showChildWorkspaces: z.boolean().default(false),
    /** Show the last activity time on the right of line 1. */
    showLastActivity: z.boolean().default(true),
    /** Show how many agents are running (sub-agents included) on line 1, before the last activity. */
    showRunningAgents: z.boolean().default(true),
    textSize: z.enum(TEXT_SIZES).default("default"),
    rowHeight: z.enum(ROW_HEIGHTS).default("default"),
    indentation: z.enum(INDENTATIONS).default("small"),
    /**
     * The indentation applies only while the view is wider than `WIDE_SIDEBAR_WIDTH`; narrower, the list lays out
     * as with indentation "None" (see `effectiveSettings`).
     */
    indentOnlyWhenWide: z.boolean().default(false),
    /** A row line showing nothing but icons joins the other line, so the row takes one line less. */
    mergeIconLines: z.boolean().default(true),
    /**
     * Group, project, and Pinned headings with an icon show it in the collapse chevron's place (not again
     * by the name); pointer layouts show the chevron there while the heading is hovered.
     */
    iconInsteadOfChevron: z.boolean().default(false),
    /**
     * A collapsed heading counts its workspaces per status, one chip each (needs input, failed, unread, running,
     * the others), instead of one count; an expanded heading keeps its single count.
     */
    countByStatus: z.boolean().default(false),
    /** Most workspaces a project or label section shows; the rest wait behind "Show more". Status sections and Pinned are never capped. */
    sectionRowLimit: z.number().int().min(1).max(99).default(6),
    /** Workspaces with no activity this many days hide behind "Show more"; 0 disables the age limit. */
    sectionAgeLimitDays: z.number().int().min(0).max(365).default(30),
  }),
});

/**
 * Device-scoped document under the same id, where display preferences were stored before they moved to
 * the host. It now holds the host, project, and label filters (empty lists mean "all"); its older display
 * fields are kept (loose object) so they can be copied to the host once (see `useCopyDeviceToHost`).
 */
export const deviceDisplaySettings = defineSettings({
  id: "display",
  scope: "device",
  version: 1,
  schema: z.looseObject({
    filters: filtersSchema,
  }),
});

export type DisplaySettings = z.output<typeof displaySettings.schema>;

const isRowField = (value: string): value is RowField => (ROW_FIELDS as readonly string[]).includes(value);

/** Every field once, in the stored order (`fieldOrder`), fields it lacks after it in `ROW_FIELDS` order. */
export function orderedFields(settings: Pick<DisplaySettings, "fieldOrder">): RowField[] {
  const order = [...new Set(settings.fieldOrder.filter(isRowField))];
  return [...order, ...ROW_FIELDS.filter((field) => !order.includes(field))];
}

/** Fields placed on the given placement, in render order. */
export function fieldsOnLine(settings: Pick<DisplaySettings, "fields" | "fieldOrder">, line: FieldPlacement): RowField[] {
  return orderedFields(settings).filter((field) => settings.fields[field] === line);
}

/**
 * Moves a field to `placement`, before the field now at `index` there (the moved field left out; past the end
 * appends). Returns the new placements and the full order, which lists line 2, then line 3, then the hidden
 * fields.
 */
export function moveField(
  settings: Pick<DisplaySettings, "fields" | "fieldOrder">,
  field: RowField,
  placement: FieldPlacement,
  index: number,
): Pick<DisplaySettings, "fields" | "fieldOrder"> {
  const zones = Object.fromEntries(
    FIELD_PLACEMENTS.map((zone) => [zone, fieldsOnLine(settings, zone).filter((entry) => entry !== field)]),
  ) as Record<FieldPlacement, RowField[]>;
  const target = zones[placement];
  target.splice(Math.max(0, Math.min(index, target.length)), 0, field);
  return {
    fields: { ...settings.fields, [field]: placement },
    fieldOrder: FIELD_PLACEMENTS.flatMap((zone) => zones[zone]),
  };
}
