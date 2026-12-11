# Sidebar+

**Your sidebar, organized. See every status at a glance.**

![Sidebar+ for Paseo: groups and subgroups, with status, pull requests, checks, diff stats, and services on every row](assets/00-thumbnail.png)

Sidebar+ puts your Paseo projects in groups and subgroups, and shows status, pull requests, checks, diff stats, and services on every workspace row.

https://github.com/user-attachments/assets/3d32fc54-c547-4ff6-aab1-5a94cf61741d

- **Remember the branch, but forgot the workspace?** Search by branch, project, label, or host.
- **Too many projects?** Put them in groups and subgroups with colors and icons.
- **Collapsed a project?** Its count turns the status color when a workspace needs input.
- **PRs merged?** Select those workspaces and archive them together.

![Sidebar+ grouped by project, with Pinned, status, pull requests, checks, and services](assets/01-hero.png)

## Get started

Requires Paseo 0.16.0 or later on the daemon and the app.

1. Turn on **Enable plugins** in **Settings > Plugins**.
2. Install Sidebar+:

   ```bash
   paseo plugin add finly/sidebar-plus
   ```

   Or paste `finly/sidebar-plus` into **Settings > Plugins > Plugin source** and select **Install plugin**.

3. Choose **Sidebar+** in **Settings > Sidebar**.

You can switch back to the default sidebar in that same setting.

## Why Sidebar+

- **Stop clicking into workspaces.** PR state and checks sit right in the row.
- **Know what's running.** Services and ports, at a glance.
- **Set it up once.** Your layout follows you to every device.
- **Make it fit.** Move fields, shrink rows, or go roomy.

## Organize

- **Groups and subgroups**, one level deep, each with a color and an icon or emoji.
- **Drag and drop** groups, subgroups, projects, and Pinned; drop a group into another to make it a subgroup, or a subgroup out to the top level. Long-press on touch.
- **Manual order** for workspaces, saved per project.
- **Pinned** section with its own color and icon.
- **Collapse** groups and projects. They show a count, colored by status when work needs attention or is running. Or, with Count workspaces by status, one colored count per status.

![Group editor with colors, icons, and an emoji](assets/03-group-editor.png)

![Collapsed groups and projects with counts colored by status](assets/02-collapsed.png)

## See at a glance

- **Status** for running, needs input, attention, done, and failed.
- **Pull request** number and state: open, draft, merged, or closed. Press it to open the PR.
- **Checks** as passed, pending, or failed count.
- **Diff stats**, **running services** (with ports when available), and **labels**.
- **Running agents** per workspace, sub-agents included, on by default.
- **Last activity** time, on by default.
- **Compact rows** that shrink to one line when there is nothing more to show.

![Grouped by status, with pull requests, checks, diff stats, and services on each row](assets/05-group-by-status.png)

## Find

- **Search** by title, branch, project, label, or host.
- **Filters** by host, project, or label.
- **Jump to current** brings the open workspace back into view.
- **Sticky headings** on web and desktop.
- **Group by** project, status, or label.

![Search matching across groups, with Jump to current](assets/06-search.png)

## Act

- **Workspace menu:** copy path or branch, rename, pin, labels, archive.
- **Group menu:** edit, new subgroup, move group, collapse or expand all, delete.
- **Project:** start a workspace with the **+** button. Open its menu to move or style the project, copy its path, or archive workspaces.
- **Select many:** **Select** in a workspace, group, project, or Pinned menu turns the list into checkboxes, with everything under a heading preselected. A heading's checkbox selects or clears its workspaces (a dash when only some are selected; it counts the workspaces the list holds under it, so filters and search narrow it). A panel at the bottom archives, adds or removes labels, moves to a group, hides, marks read or unread, or copies the name, project, host, path, PR, and ID of every selected workspace. **Done** or Escape leaves.

![Workspace menu](assets/07-workspace-menu.png)

![Labels picker](assets/08-labels-picker.png)

## Bulk archive

- **Quick picks:** Done, PR merged, Idle > 7 days, All, None.
- **Unselected by default:** running, needs input, pinned, and currently open workspaces, and those with an open or draft PR. You can still pick them.
- **Live progress** with cancel and a failure summary.

![Bulk archive sheet](assets/09-bulk-archive.png)

## Multi-host

With projects on several hosts:

- **Ungrouped projects** split by host.
- **Host tags** on grouped projects, with a color per host.

## Your language, your theme

- **9 languages:** English, Chinese (Simplified), Japanese, Korean, Spanish, French, Portuguese (Brazil), Russian, and Arabic.
- **Theme colors** match Paseo in light and dark.

## What syncs

- **Shared across devices:** groups and subgroups, project, workspace, and Pinned order, project and Pinned colors and icons, and display preferences.
- **Only on this device:** filters, and collapsed groups and projects.

## Settings

Open **Display preferences** with the sliders button to choose row fields, adjust density, or filter by host, project, or label.

![Display preferences](assets/04-display-preferences.png)

## Development

```bash
npm install
npm run typecheck
paseo plugin install "$PWD" --id sidebar-plus
paseo plugin reload sidebar-plus
```

## License

[MIT](LICENSE)
