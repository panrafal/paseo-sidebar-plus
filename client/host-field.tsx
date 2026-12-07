import type { PluginTheme } from "@getpaseo/plugin";
import { useHosts } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { type ReactNode, createContext, useCallback, useContext, useMemo } from "react";
import { Text, View } from "react-native";
import type { HostColor, HostDisplay } from "../shared/display-settings";
import { FIELD_MIN_EMS, type FieldSpec, type RowFieldValues } from "./field-line";
import { ForkHostIcon, type PluginHostAppearance, hostAppearanceOf } from "./fork-sdk";
import { hostColorValue } from "./group-editor";
import { useT } from "./i18n";
import type { FieldFont } from "./pull-request-fields";

/**
 * How a host shows in the view: on the row field (name, color, icon, and whether the name shows next to the
 * icon, or nothing at all) and as the tag on project headings. Resolved per host in one place
 * (`useHostAppearanceResolver`): from Paseo's host settings when the app provides them, else from the view's
 * own "Host display" and host color preferences.
 */
export interface HostAppearance {
  readonly label: string;
  /** Icon and name color on the row field. */
  readonly color: string;
  /** The host's glyph at a size, in a color. */
  renderIcon(size: number, color: string): ReactNode;
  /** "hidden": the row field shows nothing for this host. */
  readonly display: HostDisplay | "hidden";
  /** Icon and text color of the heading tag. */
  readonly tagColor: string;
  /** The heading tag's ground: a color at an opacity, or none. */
  readonly tagFill: { readonly color: string; readonly opacity: number } | null;
}

export type HostAppearanceResolver = (hostId: string) => HostAppearance;

/** The view's host appearance resolver; rows read it for the host field. */
export const HostAppearanceContext = createContext<HostAppearanceResolver | null>(null);

const BADGE_DISPLAYS: Record<PluginHostAppearance["badgeDisplay"], HostAppearance["display"]> = {
  name: "iconAndName",
  icon: "icon",
  hidden: "hidden",
};

/** Opacity of the tag ground drawn from the view's own host color. */
const TAG_FILL_OPACITY = 0.15;

const serverIcon = (size: number, color: string) => <Icon name="Server" color={color} size={size} />;

/** True when the app gives hosts their Paseo appearance; the view's own host preferences then do not apply. */
export function useHostAppearanceAvailable(): boolean {
  const hosts = useHosts();
  return hosts.some((host) => hostAppearanceOf(host) !== null);
}

/**
 * Builds the resolver. With Paseo's host appearance (forked app): its glyph through `HostIcon`, its color
 * (muted for "none") and its badge display, the tag on its tint. Otherwise: the `Server` icon, muted, the
 * "Host display" preference, and the per-host tag color preference.
 */
export function useHostAppearanceResolver(
  theme: PluginTheme,
  display: HostDisplay,
  hostColors: Readonly<Record<string, HostColor>>,
): HostAppearanceResolver {
  const hosts = useHosts();
  const byId = useMemo(() => new Map(hosts.map((host) => [host.serverId, host])), [hosts]);
  return useCallback(
    (hostId: string): HostAppearance => {
      const host = byId.get(hostId);
      const label = host?.label ?? hostId;
      const paseo = host ? hostAppearanceOf(host) : null;
      if (paseo) {
        const color = paseo.foreground ?? theme.colors.foregroundMuted;
        const HostIcon = ForkHostIcon;
        return {
          label,
          color,
          renderIcon: HostIcon
            ? (size, iconColor) => <HostIcon hostId={hostId} size={size} color={iconColor} />
            : serverIcon,
          display: BADGE_DISPLAYS[paseo.badgeDisplay] ?? "iconAndName",
          tagColor: color,
          tagFill: paseo.tint ? { color: paseo.tint, opacity: 1 } : null,
        };
      }
      const tagColor = hostColors[hostId] ?? "accent";
      return {
        label,
        color: theme.colors.foregroundMuted,
        renderIcon: serverIcon,
        display,
        tagColor: hostColorValue(tagColor, theme),
        tagFill: tagColor === "none" ? null : { color: hostColorValue(tagColor, theme), opacity: TAG_FILL_OPACITY },
      };
    },
    [byId, theme, display, hostColors],
  );
}

/**
 * The host field: icon and host name (or the icon only, per the host's display, or nothing when hidden). The
 * name shrinks with an ellipsis; when the line does not fit, the compact variant is the icon alone.
 */
export function useHostFieldValue(hostId: string, font: FieldFont): Pick<RowFieldValues, "host"> {
  const t = useT();
  const resolve = useContext(HostAppearanceContext);
  const appearance = resolve ? resolve(hostId) : null;
  return useMemo(() => {
    if (!appearance || appearance.display === "hidden") return { host: null };
    const { label, color } = appearance;
    const iconView = appearance.renderIcon(font.fontSize, color);
    const iconOnly = (
      <View accessible accessibilityLabel={t("a11y.host", { name: label })} style={{ height: font.lineHeight, justifyContent: "center" }}>
        {iconView}
      </View>
    );
    if (appearance.display === "icon") return { host: { content: iconOnly, shrink: "none", iconOnly: true } satisfies FieldSpec };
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
    // The resolver returns a new object per call; its fields decide.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appearance?.label, appearance?.color, appearance?.display, appearance?.renderIcon, font, t]);
}
