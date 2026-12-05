import { useSettings } from "@getpaseo/plugin/client";
import { useCallback } from "react";
import { useOptimisticSettings } from "./optimistic-settings";
import { EMPTY_WORKSPACE_ORDER, deviceWorkspaceOrderSettings, workspaceOrderSettings } from "../shared/workspace-order";
import { useCopyDeviceToHost } from "./copy-to-host";

/**
 * Host-scoped manual workspace order per project (shared across devices), with a setter for one project's full
 * order and one for several lists in one save. A new order shows at once (`useOptimisticSettings`).
 */
export function useWorkspaceOrder() {
  const { stored, values, save } = useOptimisticSettings(workspaceOrderSettings);
  useCopyDeviceToHost(workspaceOrderSettings, stored, useSettings(deviceWorkspaceOrderSettings));
  const orders = values?.projects ?? EMPTY_WORKSPACE_ORDER.projects;
  const setProjectOrder = useCallback(
    (projectKey: string, next: string[]): Promise<boolean> =>
      values === null ? Promise.resolve(false) : save({ ...values, projects: { ...values.projects, [projectKey]: next } }),
    [values, save],
  );
  const setOrders = useCallback(
    (next: Readonly<Record<string, string[]>>): Promise<boolean> =>
      values === null ? Promise.resolve(false) : save({ ...values, projects: { ...values.projects, ...next } }),
    [values, save],
  );
  return { orders, setProjectOrder, setOrders };
}
