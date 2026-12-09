/** A workspace's details as Copy puts them on the clipboard (the selection panel and the workspace menu). */
export interface WorkspaceDetails {
  readonly name: string;
  readonly project: string | null;
  readonly host: string | null;
  readonly path: string | null;
  readonly pullRequest: { readonly number: number | null; readonly url: string | null } | null;
  readonly id: string | null;
}

/**
 * One `Field: value` line per known field, in a fixed order; unknown fields are left out. The field names stay in
 * English in every language: the text is meant to be pasted.
 */
export function workspaceDetailsText(details: WorkspaceDetails): string {
  const pr = details.pullRequest;
  const fields: [string, string | null | undefined][] = [
    ["Name", details.name],
    ["Project", details.project],
    ["Host", details.host],
    ["Path", details.path],
    ["PR", pr ? [pr.number !== null ? `#${pr.number}` : null, pr.url].filter(Boolean).join(" ") : null],
    ["ID", details.id],
  ];
  return fields
    .filter((field): field is [string, string] => typeof field[1] === "string" && field[1].length > 0)
    .map(([name, value]) => `${name}: ${value}`)
    .join("\n");
}
