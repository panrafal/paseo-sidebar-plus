import type { PluginHostSummary, WorkspaceRef } from "@getpaseo/plugin/client";
import { getPaseoClient } from "@getpaseo/plugin/client";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useSyncExternalStore } from "react";
import type { PullRequestIdentity } from "../shared/auto-include";
import { type PullRequestStack, type StackInput, derivePullRequestStacks } from "../shared/pull-request-stack";

// Derived from the SDK so the plugin builds without @getpaseo/client installed.
type PaseoApi = ReturnType<typeof getPaseoClient>;
type PaseoWorkspace = Exclude<Parameters<PaseoApi["workspaces"]["ref"]>[0], string>;
type PaseoWorkspaceHandle = ReturnType<PaseoApi["workspaces"]["ref"]>;
type PaseoWorkspaceUpdate = Parameters<Parameters<PaseoWorkspaceHandle["subscribe"]>[0]>[0];

/** Full daemon descriptor: pull request, checks, services, forge. Not part of the plugin snapshot. */
export type WorkspaceDescriptor = PaseoWorkspace;

export function descriptorKey(hostId: string, workspaceId: string): string {
  return `${hostId}\u0000${workspaceId}`;
}

/** A workspace the PR identities are read for: its key and where its descriptor lives. */
interface IdentitySubject {
  readonly key: string;
  readonly hostId: string;
  readonly id: string;
}

/** Live descriptors keyed by `descriptorKey(hostId, workspaceId)`. Each upsert replaces the entry object. */
export class DescriptorStore {
  private readonly entries = new Map<string, WorkspaceDescriptor>();
  private readonly hostKeys = new Map<string, Set<string>>();
  private readonly listeners = new Set<() => void>();
  /** Bumped on every change, so readers of many entries can tell when to re-read. */
  version = 0;

  get(key: string): WorkspaceDescriptor | null {
    return this.entries.get(key) ?? null;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  replaceHost(hostId: string, workspaces: readonly WorkspaceDescriptor[]): void {
    this.dropKeys(hostId);
    const keys = new Set<string>();
    for (const workspace of workspaces) {
      const key = descriptorKey(hostId, workspace.id);
      keys.add(key);
      this.entries.set(key, workspace);
    }
    this.hostKeys.set(hostId, keys);
    this.emit();
  }

  apply(hostId: string, update: PaseoWorkspaceUpdate): void {
    const keys = this.hostKeys.get(hostId) ?? new Set<string>();
    this.hostKeys.set(hostId, keys);
    if (update.kind === "upsert") {
      const key = descriptorKey(hostId, update.workspace.id);
      keys.add(key);
      this.entries.set(key, update.workspace);
    } else {
      const key = descriptorKey(hostId, update.id);
      keys.delete(key);
      this.entries.delete(key);
    }
    this.emit();
  }

  removeHost(hostId: string): void {
    if (!this.hostKeys.has(hostId)) return;
    this.dropKeys(hostId);
    this.hostKeys.delete(hostId);
    this.emit();
  }

  private dropKeys(hostId: string): void {
    for (const key of this.hostKeys.get(hostId) ?? []) this.entries.delete(key);
  }

  private stacks: { version: number; value: Map<string, PullRequestStack> } | null = null;

  /**
   * PR stacks derived from branch chains across every descriptor (see `derivePullRequestStacks`), keyed by
   * `descriptorKey`. Computed once per store version, on first read, however many rows ask.
   */
  getStacks(): Map<string, PullRequestStack> {
    if (this.stacks?.version === this.version) return this.stacks.value;
    const inputs: StackInput[] = [];
    for (const [hostId, keys] of this.hostKeys) {
      for (const key of keys) {
        const descriptor = this.entries.get(key);
        const input = descriptor ? stackInput(hostId, key, descriptor) : null;
        if (input) inputs.push(input);
      }
    }
    const value = derivePullRequestStacks(inputs);
    this.stacks = { version: this.version, value };
    return value;
  }

  private identities: { version: number; subjects: readonly IdentitySubject[]; value: string } | null = null;

  /**
   * The PR identity of each workspace that has one (see `PullRequestIdentity`), as JSON: a string, so readers
   * re-render only when an identity changes, not on every descriptor tick. Cached per store version and subjects.
   */
  getIdentitySignature(subjects: readonly IdentitySubject[]): string {
    const cached = this.identities;
    if (cached && cached.version === this.version && cached.subjects === subjects) return cached.value;
    const stacks = this.getStacks();
    const entries: [string, PullRequestIdentity][] = [];
    for (const subject of subjects) {
      const key = descriptorKey(subject.hostId, subject.id);
      const descriptor = this.entries.get(key);
      const pr = descriptor?.githubRuntime?.pullRequest;
      if (!descriptor || !pr) continue;
      const stack = stacks.get(key);
      const number = pr.number ?? null;
      entries.push([
        subject.key,
        {
          pullRequest: number === null ? null : `${repositoryOf(subject.hostId, descriptor)}#${number}`,
          number,
          title: pr.title?.trim() || null,
          stack: stack ? { id: stack.id.replace(/\u0000/g, "/"), members: stack.members } : null,
        },
      ]);
    }
    const value = JSON.stringify(entries);
    this.identities = { version: this.version, subjects, value };
    return value;
  }

  private emit(): void {
    this.version += 1;
    for (const listener of this.listeners) listener();
  }
}

/** A PR's repository: `owner/name` when the host names it; otherwise the project on its host. */
function repositoryOf(hostId: string, descriptor: WorkspaceDescriptor): string {
  const pr = descriptor.githubRuntime?.pullRequest;
  return pr?.repoOwner && pr.repoName
    ? `${pr.repoOwner}/${pr.repoName}`.toLowerCase()
    : `project:${hostId}\u0000${descriptor.projectId}`;
}

function stackInput(hostId: string, key: string, descriptor: WorkspaceDescriptor): StackInput | null {
  const pr = descriptor.githubRuntime?.pullRequest;
  if (!pr) return null;
  const state = pr.state.toLowerCase();
  return {
    key,
    repo: repositoryOf(hostId, descriptor),
    number: pr.number ?? null,
    baseRefName: pr.baseRefName,
    headRefName: pr.headRefName,
    open: !pr.isMerged && state !== "merged" && state !== "closed",
  };
}

/** Subscribes to one online host's workspace directory and mirrors it into the store. Returns cleanup. */
function followHost(store: DescriptorStore, hostId: string): () => void {
  let disposed = false;
  let release: (() => void) | null = null;
  getPaseoClient(hostId)
    .workspaces.list({ subscribe: {}, filter: { includeBackground: true } })
    .then((result) => {
      const { subscription } = result;
      const unsubscribe = subscription.subscribe({
        snapshot: (snapshot) => store.replaceHost(hostId, snapshot.entries),
        update: (message) => {
          if (message.type === "workspace_update") store.apply(hostId, message.payload);
        },
      });
      release = () => {
        unsubscribe();
        void subscription.release().catch((error) => console.error("[sidebar-plus-plus] feed release failed", error));
      };
      if (disposed) release();
      else store.replaceHost(hostId, result.entries);
    })
    .catch((error) => console.error(`[sidebar-plus-plus] workspace feed failed for host ${hostId}`, error));
  return () => {
    disposed = true;
    release?.();
    store.removeHost(hostId);
  };
}

const DescriptorContext = createContext<DescriptorStore | null>(null);

/** A descriptor store for `WorkspaceDescriptorFeed`, created once; read it outside the feed (the list model). */
export function useDescriptorStore(): DescriptorStore {
  return useMemo(() => new DescriptorStore(), []);
}

/** Keeps one live descriptor subscription per online host in `store` while mounted, and provides it to rows. */
export function WorkspaceDescriptorFeed({
  hosts,
  store,
  children,
}: {
  hosts: readonly PluginHostSummary[];
  store: DescriptorStore;
  children: ReactNode;
}) {
  const onlineIds = hosts
    .filter((host) => host.status === "online")
    .map((host) => host.serverId)
    .sort()
    .join("\n");
  useEffect(() => {
    if (!onlineIds) return;
    const cleanups = onlineIds.split("\n").map((hostId) => followHost(store, hostId));
    return () => {
      for (const cleanup of cleanups) cleanup();
    };
  }, [store, onlineIds]);
  return <DescriptorContext.Provider value={store}>{children}</DescriptorContext.Provider>;
}

const NO_STORE_SUBSCRIBE = () => () => {};

/** The live descriptor for a workspace, or null until its host's feed delivers it. */
export function useWorkspaceDescriptor(reference: WorkspaceRef): WorkspaceDescriptor | null {
  const store = useContext(DescriptorContext);
  const key = descriptorKey(reference.hostId, reference.id);
  const read = useCallback(() => store?.get(key) ?? null, [store, key]);
  return useSyncExternalStore(store?.subscribe ?? NO_STORE_SUBSCRIBE, read, read);
}

const NO_VERSION = () => 0;

/** Reads any workspace's live descriptor by `descriptorKey`; the function changes identity whenever a descriptor changes. */
export function useDescriptorLookup(): (key: string) => WorkspaceDescriptor | null {
  const store = useContext(DescriptorContext);
  const version = useSyncExternalStore(
    store?.subscribe ?? NO_STORE_SUBSCRIBE,
    store ? () => store.version : NO_VERSION,
    store ? () => store.version : NO_VERSION,
  );
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useCallback((key: string) => store?.get(key) ?? null, [store, version]);
}

const NO_STACK = () => null;

/**
 * A workspace's place in its PR stack as derived from branch chains (`"position/size"`, a string so the row
 * re-renders only when it changes), or null when its PR is not in a stack.
 */
export function useDerivedStackPosition(reference: WorkspaceRef): string | null {
  const store = useContext(DescriptorContext);
  const key = descriptorKey(reference.hostId, reference.id);
  const read = useCallback(() => {
    const stack = store?.getStacks().get(key);
    return stack ? `${stack.position}/${stack.size}` : null;
  }, [store, key]);
  return useSyncExternalStore(store?.subscribe ?? NO_STORE_SUBSCRIBE, store ? read : NO_STACK, store ? read : NO_STACK);
}

const EMPTY_STACKS: ReadonlyMap<string, PullRequestStack> = new Map();

/**
 * Every derived PR stack, keyed by `descriptorKey` (stable id, ordered members, position): for grouping
 * workspaces by stack. The map changes identity when any descriptor changes.
 */
export function usePullRequestStacks(): ReadonlyMap<string, PullRequestStack> {
  const store = useContext(DescriptorContext);
  const read = useCallback(() => store?.getStacks() ?? EMPTY_STACKS, [store]);
  return useSyncExternalStore(store?.subscribe ?? NO_STORE_SUBSCRIBE, read, read);
}

const NO_IDENTITIES: ReadonlyMap<string, PullRequestIdentity> = new Map();
const EMPTY_SIGNATURE = () => "[]";

/**
 * PR identities by workspace key, for sub-grouping included workspaces by pull request or stack; empty unless
 * `enabled`. The map keeps its identity until an identity changes (memoized by value, not by descriptor tick).
 */
export function usePullRequestIdentities(
  store: DescriptorStore,
  subjects: readonly IdentitySubject[],
  enabled: boolean,
): ReadonlyMap<string, PullRequestIdentity> {
  const read = useCallback(() => store.getIdentitySignature(subjects), [store, subjects]);
  const signature = useSyncExternalStore(store.subscribe, enabled ? read : EMPTY_SIGNATURE, enabled ? read : EMPTY_SIGNATURE);
  return useMemo(() => {
    const entries = JSON.parse(signature) as [string, PullRequestIdentity][];
    return entries.length > 0 ? new Map(entries) : NO_IDENTITIES;
  }, [signature]);
}
