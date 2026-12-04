import { useSettings } from "@getpaseo/plugin/client";
import { useCallback } from "react";
import { useOptimisticSettings } from "./optimistic-settings";
import { EMPTY_PINNED_ORDER, devicePinnedOrderSettings, pinnedOrderSettings } from "../shared/pinned-order";
import { useCopyDeviceToHost } from "./copy-to-host";

/**
 * Host-scoped manual order of the Pinned section (shared across devices), with a setter for the full order. A
 * new order shows at once (`useOptimisticSettings`).
 */
export function usePinnedOrder() {
  const { stored, values, save } = useOptimisticSettings(pinnedOrderSettings);
  useCopyDeviceToHost(pinnedOrderSettings, stored, useSettings(devicePinnedOrderSettings));
  const order = values?.order ?? EMPTY_PINNED_ORDER.order;
  const setOrder = useCallback(
    (next: string[]): Promise<boolean> => (values === null ? Promise.resolve(false) : save({ ...values, order: next })),
    [values, save],
  );
  return { order, setOrder };
}
