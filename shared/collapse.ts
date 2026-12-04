import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

/**
 * Device-scoped collapse state. The lists hold the ids whose state differs from `collapsedByDefault`:
 * when sections start expanded they are the collapsed ids; when sections start collapsed they are the
 * expanded ids. `groups` holds group ids; `projects` holds project keys (`ProjectRef.key`, host-qualified);
 * `sections` holds status and label section keys (`status:<bucket>`, `label:<label key>`, `unlabelled`) and virtual
 * group ids (`vg:<group id>:<bucket key>`, sub-groups of a group's included workspaces);
 * `pinned` is the Pinned section's differing-state flag. `workspaces` holds the keys of parent workspaces
 * ("Group child workspaces") whose fold differs from `collapsedByDefault` too: with sections starting collapsed,
 * parents start with their children folded.
 *
 * Version 2: `workspaces` follows `collapsedByDefault`. Before, it always listed folded parents; a version 1
 * document with `collapsedByDefault` on drops them (its parents start folded, as the default now says), while
 * one with it off keeps them unchanged (folded parents are the exceptions either way).
 */
export const collapseSettings = defineSettings({
  id: "collapse",
  scope: "device",
  version: 2,
  migrate: (values, fromVersion) => {
    if (fromVersion >= 2 || typeof values !== "object" || values === null) return values;
    const { collapsedByDefault } = values as { collapsedByDefault?: unknown };
    return collapsedByDefault === true ? { ...values, workspaces: [] } : values;
  },
  schema: z.object({
    groups: z.array(z.string()).default([]),
    projects: z.array(z.string()).default([]),
    sections: z.array(z.string()).default([]),
    workspaces: z.array(z.string()).default([]),
    pinned: z.boolean().default(false),
    collapsedByDefault: z.boolean().default(false),
  }),
});

export type CollapseState = z.output<typeof collapseSettings.schema>;
export type CollapseKind = "groups" | "projects" | "sections" | "workspaces";

/** Groups, projects, sections, parent workspaces, and (when `pinned`) the Pinned section a bulk change applies to. */
export interface CollapseTargets {
  groups?: readonly string[];
  projects?: readonly string[];
  sections?: readonly string[];
  workspaces?: readonly string[];
  pinned?: boolean;
}

export const EMPTY_COLLAPSE: CollapseState = collapseSettings.schema.parse({});
