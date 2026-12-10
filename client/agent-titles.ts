import { useAgents } from "@getpaseo/plugin/client";
import { createContext, useContext, useMemo } from "react";

/**
 * Per workspace key, the title of its first agent (oldest, not a background helper, with a title): what a
 * workspace without a title of its own shows instead of its name, which is often just its branch.
 */
export function useFirstAgentTitles(): ReadonlyMap<string, string> {
  // Grouped by workspace, oldest first: a group keeps the first title it sees, so each group's title is the first
  // agent's. One query for the whole list, not one per row.
  const groups = useAgents({
    where: (agent) => !agent.background && typeof agent.title === "string" && agent.title.trim() !== "",
    orderBy: ["createdAt", "asc"],
    groupBy: (agent) => ({ key: agent.workspace.key, title: agent.title?.trim() ?? "" }),
  });
  return useMemo(() => new Map(groups.flatMap((group) => (group.title ? [[String(group.key), group.title] as const] : []))), [groups]);
}

export const AgentTitlesContext = createContext<ReadonlyMap<string, string>>(new Map());

/** A workspace's first agent's title (see `useFirstAgentTitles`), or null. */
export function useFirstAgentTitle(workspaceKey: string): string | null {
  return useContext(AgentTitlesContext).get(workspaceKey) ?? null;
}
