import type { PluginSidebarViewProps } from "@getpaseo/plugin/client";
import { copyText } from "@getpaseo/plugin/client/ui";
import { Component, type ErrorInfo, type ReactNode, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useT } from "./i18n";

type Theme = PluginSidebarViewProps["theme"];

interface BoundaryProps {
  readonly theme: Theme;
  readonly children: ReactNode;
}

interface BoundaryState {
  readonly error: Error | null;
  readonly componentStack: string | null;
}

/**
 * Catches a render error of the view so the sidebar shows what went wrong, with Retry (remounts the view) and Copy
 * (the message and stacks, to report it), instead of the host's generic "failed to load" placeholder.
 */
export class ViewErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { error: null, componentStack: null };

  static getDerivedStateFromError(error: unknown): Partial<BoundaryState> {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    this.setState({ componentStack: info.componentStack ?? null });
    console.error("[sidebar-plus-plus] the view failed to render", error, info.componentStack);
  }

  private retry = () => this.setState({ error: null, componentStack: null });

  render(): ReactNode {
    const { error, componentStack } = this.state;
    if (!error) return this.props.children;
    return <ViewError error={error} componentStack={componentStack} onRetry={this.retry} theme={this.props.theme} />;
  }
}

function ViewError({
  error,
  componentStack,
  onRetry,
  theme,
}: {
  error: Error;
  componentStack: string | null;
  onRetry(): void;
  theme: Theme;
}) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const details = [`${error.name}: ${error.message}`, error.stack ?? "", componentStack ? `Component stack:${componentStack}` : ""]
    .filter(Boolean)
    .join("\n\n");
  const button = (label: string, onPress: () => void, primary = false) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => ({
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: primary ? theme.colors.accent : theme.colors.border,
        backgroundColor: primary ? theme.colors.accent : pressed ? theme.colors.surface2 : theme.colors.surface1,
      })}
    >
      <Text style={{ color: primary ? theme.colors.accentForeground : theme.colors.foreground, fontSize: 13 }}>{label}</Text>
    </Pressable>
  );
  return (
    <View style={{ flex: 1, padding: 16, gap: 10 }} accessibilityRole="alert">
      <Text style={{ color: theme.colors.foreground, fontSize: 14, fontWeight: "600" }}>{t("errorView.title")}</Text>
      <Text style={{ color: theme.colors.statusDanger, fontSize: 13 }} selectable>
        {error.message || error.name}
      </Text>
      <View style={{ flexDirection: "row", gap: 8 }}>
        {button(t("errorView.retry"), onRetry, true)}
        {button(copied ? t("errorView.copied") : t("errorView.copy"), () => {
          void copyText(details).then(() => setCopied(true));
        })}
      </View>
      <ScrollView style={{ flex: 1 }}>
        <Text selectable style={{ color: theme.colors.foregroundMuted, fontSize: 11, lineHeight: 15 }}>
          {details}
        </Text>
      </ScrollView>
    </View>
  );
}
