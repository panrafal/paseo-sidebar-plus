import type { PluginTheme } from "@getpaseo/plugin";
import { useHosts } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { createContext, useCallback, useContext, useMemo } from "react";
import { Text, View } from "react-native";
import type { HostDisplay } from "../shared/display-settings";
import { FIELD_MIN_EMS, type FieldSpec, type RowFieldValues } from "./field-line";
import { useT } from "./i18n";
import type { FieldFont } from "./pull-request-fields";

/**
 * How a host shows on a workspace row: its name, color, icon, and whether the name shows next to the icon.
 * Resolved per host in one place (`useHostAppearanceResolver`), so where these come from (today: muted,
 * `Server`, and the "Host display" preference) can change without touching the field.
 */
export interface HostAppearance {
  readonly label: string;
  readonly color: string;
  /** Lucide icon name. */
  readonly icon: string;
  readonly display: HostDisplay;
}

export type HostAppearanceResolver = (hostId: string) => HostAppearance;

/** The view's host appearance resolver; rows read it for the host field. */
export const HostAppearanceContext = createContext<HostAppearanceResolver | null>(null);

/** Builds the resolver from the configured hosts and the "Host display" preference. */
export function useHostAppearanceResolver(theme: PluginTheme, display: HostDisplay): HostAppearanceResolver {
  const hosts = useHosts();
  const labels = useMemo(() => new Map(hosts.map((host) => [host.serverId, host.label])), [hosts]);
  return useCallback(
    (hostId: string) => ({
      label: labels.get(hostId) ?? hostId,
      color: theme.colors.foregroundMuted,
      icon: "Server",
      display,
    }),
    [labels, theme, display],
  );
}

/**
 * The host field: icon and host name (or the icon only, per "Host display"). The name shrinks with an
 * ellipsis; when the line does not fit, the compact variant is the icon alone.
 */
export function useHostFieldValue(hostId: string, font: FieldFont): Pick<RowFieldValues, "host"> {
  const t = useT();
  const resolve = useContext(HostAppearanceContext);
  const appearance = resolve ? resolve(hostId) : null;
  const label = appearance?.label ?? null;
  const color = appearance?.color ?? null;
  const icon = appearance?.icon ?? null;
  const display = appearance?.display ?? null;
  return useMemo(() => {
    if (label === null || color === null || icon === null) return { host: null };
    const iconView = <Icon name={icon} color={color} size={font.fontSize} />;
    const iconOnly = (
      <View accessible accessibilityLabel={t("a11y.host", { name: label })} style={{ height: font.lineHeight, justifyContent: "center" }}>
        {iconView}
      </View>
    );
    if (display === "icon") return { host: { content: iconOnly, shrink: "none" } satisfies FieldSpec };
    const spec: FieldSpec = {
      content: (
        <View
          accessible
          accessibilityLabel={t("a11y.host", { name: label })}
          style={{ flexDirection: "row", alignItems: "center", gap: 4, flexShrink: 1, minWidth: 0 }}
        >
          {iconView}
          <Text numberOfLines={1} style={{ flexShrink: 1, color, fontSize: font.fontSize, lineHeight: font.lineHeight }}>
            {label}
          </Text>
        </View>
      ),
      shrink: "ellipsis",
      minWidth: font.fontSize * FIELD_MIN_EMS,
      compact: iconOnly,
    };
    return { host: spec };
  }, [label, color, icon, display, font, t]);
}
