import { useSettings } from "@getpaseo/plugin/client";
import { useOptimisticSettings } from "./optimistic-settings";
import { useCallback } from "react";
import {
  type DisplaySettings,
  type FieldPlacement,
  type HostColor,
  type RowField,
  type SortOrder,
  deviceDisplaySettings,
  displaySettings,
  moveField,
} from "../shared/display-settings";
import { type FilterKind, type Filters, filtersSchema, toggleEntry } from "../shared/filters";
import { useCopyDeviceToHost } from "./copy-to-host";

const NO_FILTERS: Filters = filtersSchema.parse(undefined);

/**
 * Host-scoped display settings (shared across devices) plus setters for a field's place and the view
 * options, and the device-scoped filters with their setters. `values` shows a change at once (see
 * `useOptimisticSettings`), so a field dropped on the preferences board shows in its new place on the next
 * render; `state` is the stored document's state.
 */
export function useDisplaySettings() {
  const { stored: state, values, save } = useOptimisticSettings(displaySettings);
  const device = useSettings(deviceDisplaySettings);
  useCopyDeviceToHost(displaySettings, state, device);
  const filters = device.status === "ready" ? device.values.filters : NO_FILTERS;
  const update = useCallback(
    (patch: (values: DisplaySettings) => DisplaySettings): Promise<boolean> =>
      values === null ? Promise.resolve(false) : save(patch(values)),
    [values, save],
  );
  /** Moves a field to a line (or hides it), before the field now at `index` there. */
  const moveFieldTo = useCallback(
    (field: RowField, placement: FieldPlacement, index: number): Promise<boolean> =>
      update((current) => ({ ...current, ...moveField(current, field, placement, index) })),
    [update],
  );
  const setOption = useCallback(
    <Key extends Exclude<keyof DisplaySettings, "fields" | "fieldOrder">>(key: Key, value: DisplaySettings[Key]): Promise<boolean> =>
      update((values) => ({ ...values, [key]: value })),
    [update],
  );
  const setHostColor = useCallback(
    (serverId: string, color: HostColor): Promise<boolean> =>
      update((values) => ({ ...values, hostColors: { ...values.hostColors, [serverId]: color } })),
    [update],
  );
  const updateFilters = useCallback(
    (patch: (current: Filters) => Filters): Promise<boolean> => {
      if (device.status !== "ready") return Promise.resolve(false);
      return device.save({ ...device.values, filters: patch(device.values.filters) }, device.revision);
    },
    [device],
  );
  /** Toggles one key in a filter's stored list (stale keys stay, as in Paseo). */
  const toggleFilter = useCallback(
    (kind: FilterKind, key: string): Promise<boolean> =>
      updateFilters((current) => ({ ...current, [kind]: toggleEntry(current[kind], key) })),
    [updateFilters],
  );
  /** Clears one filter, or every filter when no kind is given. */
  const clearFilters = useCallback(
    (kind?: FilterKind): Promise<boolean> =>
      updateFilters((current) => (kind ? { ...current, [kind]: [] } : { hosts: [], projects: [], labels: [] })),
    [updateFilters],
  );
  /**
   * The Order row: "manual" turns drag order on and keeps the sort value for undragged workspaces, while a
   * sort choice turns it off. One save, so both fields cannot land on different revisions.
   */
  const setOrder = useCallback(
    (value: SortOrder | "manual"): Promise<boolean> =>
      value === "manual"
        ? update((values) => ({ ...values, manualOrder: true }))
        : update((values) => ({ ...values, manualOrder: false, sort: value })),
    [update],
  );
  return { state, values, filters, moveFieldTo, setOption, setHostColor, setOrder, toggleFilter, clearFilters };
}
