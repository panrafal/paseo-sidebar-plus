import type { PluginTheme } from "@getpaseo/plugin";
import type { WorkspaceRef } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useMemo } from "react";
import { Text, View } from "react-native";
import { useT } from "./i18n";
import { FIELD_MIN_EMS, type RowFieldValues } from "./field-line";
import type { FieldFont } from "./pull-request-fields";

const CHIP_GAP = 8;
/** Smallest width of one service chip: its globe icon and about two characters. */
const chipMinWidth = (font: FieldFont) => font.fontSize * FIELD_MIN_EMS;
import { type WorkspaceDescriptor, useWorkspaceDescriptor } from "./workspace-descriptors";

/** A running service. Primitives only. */
export interface ServiceChipData {
  readonly name: string;
  readonly port: number | null;
  readonly unhealthy: boolean;
}

/** Running services only, so a stopped service drops out of the row. */
export function selectServiceChips(descriptor: WorkspaceDescriptor | null): ServiceChipData[] {
  return (descriptor?.scripts ?? [])
    .filter((script) => script.type === "service" && script.lifecycle === "running")
    .map((script) => ({
      name: script.scriptName,
      port: script.port,
      unhealthy: script.health === "unhealthy",
    }));
}

/** Stable identity for memoization, so unrelated descriptor updates do not re-render the row. */
function chipsKey(chips: readonly ServiceChipData[]): string {
  return chips.map((chip) => `${chip.name}\u0000${chip.port ?? ""}\u0000${chip.unhealthy}`).join("\n");
}

/**
 * Not pressable: a press falls through to the row and opens the workspace.
 * On a crowded line each chip shrinks on its own, its name cut with an ellipsis, down to `chipMinWidth`.
 */
function ServiceChip({ chip, theme, font }: { chip: ServiceChipData; theme: PluginTheme; font: FieldFont }) {
  const t = useT();
  const color = chip.unhealthy ? theme.colors.statusDanger : theme.colors.statusSuccess;
  const label = chip.port !== null ? `${chip.name}:${chip.port}` : chip.name;
  return (
    <View
      accessible
      accessibilityLabel={t(chip.unhealthy ? "a11y.serviceUnhealthy" : "a11y.service", { label })}
      style={{ flexDirection: "row", alignItems: "center", gap: 4, flexShrink: 1, minWidth: chipMinWidth(font) }}
    >
      <Icon name="Globe" color={color} size={font.fontSize} />
      <Text numberOfLines={1} style={{ color, fontSize: font.fontSize, lineHeight: font.lineHeight, flexShrink: 1 }}>
        {label}
      </Text>
    </View>
  );
}

/** Services field content for a row: one item per running service. */
export function useServiceFieldValues(
  reference: WorkspaceRef,
  theme: PluginTheme,
  font: FieldFont,
): Pick<RowFieldValues, "services"> | null {
  const descriptor = useWorkspaceDescriptor(reference);
  const chips = selectServiceChips(descriptor);
  const key = chipsKey(chips);
  return useMemo(() => {
    if (chips.length === 0) return null;
    return {
      services: {
        content: (
          <View style={{ flexDirection: "row", alignItems: "center", gap: CHIP_GAP, flexShrink: 1, minWidth: 0 }}>
            {chips.map((chip) => (
              <ServiceChip key={chip.name} chip={chip} theme={theme} font={font} />
            ))}
          </View>
        ),
        shrink: "ellipsis",
        // Every chip keeps its minimum.
        minWidth: chips.length * chipMinWidth(font) + (chips.length - 1) * CHIP_GAP,
      },
    };
    // `chips` is rebuilt every render; `key` captures its content.
  }, [theme, font, key]);
}
