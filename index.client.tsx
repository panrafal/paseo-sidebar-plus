import type { PluginClientContext } from "@getpaseo/plugin/client";
import { messages } from "./client/i18n";
import { setCommandClient } from "./client/move-commands";
import { SidebarPlusView } from "./client/sidebar-view";

export default function contribute(client: PluginClientContext) {
  // The view adds Command Center items that follow the groups (see `client/move-commands.ts`).
  setCommandClient(client);
  const removeView = client.addSidebarView({
    id: "sidebar-plus-plus",
    title: messages.message("view.title"),
    description: messages.message("view.description"),
    Component: SidebarPlusView,
  });
  return () => {
    removeView();
    setCommandClient(null);
  };
}
