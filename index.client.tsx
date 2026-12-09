import type { PluginClientContext, PluginSidebarViewProps } from "@getpaseo/plugin/client";
import { messages } from "./client/i18n";
import { setCommandClient } from "./client/move-commands";
import { SidebarPlusView } from "./client/sidebar-view";
import { ViewErrorBoundary } from "./client/view-error-boundary";

/** The view inside its own error boundary: a render error shows its message with Retry, not a blank placeholder. */
function GuardedSidebarView(props: PluginSidebarViewProps) {
  return (
    <ViewErrorBoundary theme={props.theme}>
      <SidebarPlusView {...props} />
    </ViewErrorBoundary>
  );
}

export default function contribute(client: PluginClientContext) {
  // The view adds Command Center items that follow the groups (see `client/move-commands.ts`).
  setCommandClient(client);
  const removeView = client.addSidebarView({
    id: "sidebar-plus-plus",
    title: messages.message("view.title"),
    description: messages.message("view.description"),
    Component: GuardedSidebarView,
  });
  return () => {
    removeView();
    setCommandClient(null);
  };
}
