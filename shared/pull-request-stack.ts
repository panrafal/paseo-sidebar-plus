/**
 * Pull request stacks derived from branch chains, for hosts that do not report a PR's stack themselves.
 *
 * PR B is stacked on PR A when B's base branch is A's head branch, within one repository (`repo`, the
 * `owner/name` when known, else the project). Only open PRs (drafts included) count: a merged or closed PR
 * has left its stack. Several workspaces can share one PR (same head branch); they share its place too.
 *
 * With forks (two PRs on the same base), the PRs form a tree. A PR's position is its depth from the base
 * (1 is closest to the base branch), and its size is the length of the longest chain through it, so every PR
 * of a straight chain reads `n/size` with the same size, as GitHub shows stacks.
 */

/** One workspace's pull request, as the derivation needs it. */
export interface StackInput {
  /** The workspace (any unique key, e.g. `descriptorKey`). */
  readonly key: string;
  /** Repository scope: lowercase `owner/name`, or a project key when the repository is unknown. */
  readonly repo: string;
  readonly number: number | null;
  readonly baseRefName: string;
  readonly headRefName: string;
  /** Open or draft; merged and closed PRs are left out. */
  readonly open: boolean;
}

export interface StackPosition {
  /** 1-based, from the base branch. */
  readonly position: number;
  /** Length of the longest chain through this PR (at least 2). */
  readonly size: number;
}

export interface PullRequestStack extends StackPosition {
  /** Stable while the stack's root PR stays open: the repository and the root PR's head branch. */
  readonly id: string;
  /** PR numbers of the whole stack, base first (by depth, then number); forks included. */
  readonly members: readonly number[];
  /** PR numbers of the chain through this workspace's PR: base first, then the longest way up from it. */
  readonly path: readonly number[];
}

interface Node {
  readonly repo: string;
  readonly head: string;
  readonly base: string;
  readonly number: number | null;
  parent: Node | null;
  readonly children: Node[];
  depth: number;
  /** Nodes on the longest chain above this one (0 for a tip). */
  height: number;
  root: Node | null;
}

const nodeKey = (repo: string, head: string) => `${repo}\u0000${head}`;

function byNumber(a: Node, b: Node): number {
  return (a.number ?? Number.MAX_SAFE_INTEGER) - (b.number ?? Number.MAX_SAFE_INTEGER) || a.head.localeCompare(b.head);
}

/**
 * Stacks of every workspace whose open PR sits in a chain of at least two, keyed by `StackInput.key`.
 * Workspaces without one are absent. Pure; run it once per descriptor change, not per row.
 */
export function derivePullRequestStacks(inputs: readonly StackInput[]): Map<string, PullRequestStack> {
  const nodes = new Map<string, Node>();
  const workspaceNode = new Map<string, Node>();
  for (const input of inputs) {
    if (!input.open || !input.headRefName || !input.baseRefName || input.headRefName === input.baseRefName) continue;
    const key = nodeKey(input.repo, input.headRefName);
    let node = nodes.get(key);
    if (!node) {
      node = {
        repo: input.repo,
        head: input.headRefName,
        base: input.baseRefName,
        number: input.number,
        parent: null,
        children: [],
        depth: 0,
        height: 0,
        root: null,
      };
      nodes.set(key, node);
    }
    workspaceNode.set(input.key, node);
  }
  for (const node of nodes.values()) {
    const parent = nodes.get(nodeKey(node.repo, node.base)) ?? null;
    if (parent && parent !== node) {
      node.parent = parent;
      parent.children.push(node);
    }
  }
  for (const node of nodes.values()) node.children.sort(byNumber);

  // Depth and root, walking up; a branch cycle (A on B on A) has no base, so its nodes are left out.
  const resolve = (node: Node): void => {
    if (node.depth > 0) return;
    const chain: Node[] = [];
    const seen = new Set<Node>();
    let cursor: Node | null = node;
    while (cursor && cursor.depth === 0 && !seen.has(cursor)) {
      seen.add(cursor);
      chain.push(cursor);
      cursor = cursor.parent;
    }
    if (cursor && cursor.depth === 0) return; // cycle
    let depth = cursor ? cursor.depth : 0;
    const root: Node = cursor?.root ?? chain[chain.length - 1]!;
    for (let index = chain.length - 1; index >= 0; index--) {
      depth += 1;
      chain[index]!.depth = depth;
      chain[index]!.root = root;
    }
  };
  for (const node of nodes.values()) resolve(node);

  // Heights, deepest first.
  const placed = [...nodes.values()].filter((node) => node.depth > 0).sort((a, b) => b.depth - a.depth);
  for (const node of placed) {
    for (const child of node.children) if (child.depth > 0) node.height = Math.max(node.height, child.height + 1);
  }

  const membersOf = new Map<Node, number[]>();
  const members = (root: Node): number[] => {
    let list = membersOf.get(root);
    if (list) return list;
    const tree: Node[] = [];
    const queue = [root];
    while (queue.length > 0) {
      const next = queue.shift()!;
      tree.push(next);
      queue.push(...next.children.filter((child) => child.depth > 0));
    }
    tree.sort((a, b) => a.depth - b.depth || byNumber(a, b));
    list = tree.flatMap((entry) => (entry.number === null ? [] : [entry.number]));
    membersOf.set(root, list);
    return list;
  };
  const pathOf = (node: Node): number[] => {
    const below: Node[] = [];
    for (let cursor: Node | null = node; cursor; cursor = cursor.parent) below.unshift(cursor);
    const above: Node[] = [];
    let cursor = node;
    while (true) {
      // The first child (lowest number) on a longest chain.
      const next = cursor.children.find((child) => child.depth > 0 && child.height === cursor.height - 1);
      if (!next || cursor.height === 0) break;
      above.push(next);
      cursor = next;
    }
    return [...below, ...above].flatMap((entry) => (entry.number === null ? [] : [entry.number]));
  };

  const result = new Map<string, PullRequestStack>();
  for (const [key, node] of workspaceNode) {
    if (node.depth === 0 || !node.root) continue;
    const size = node.depth + node.height;
    if (size < 2) continue;
    result.set(key, {
      id: `${node.repo}\u0000${node.root.head}`,
      position: node.depth,
      size,
      members: members(node.root),
      path: pathOf(node),
    });
  }
  return result;
}

/** The stack of one workspace (by `StackInput.key`): stable id, ordered members, and its position; null when none. */
export function pullRequestStackOf(inputs: readonly StackInput[], key: string): PullRequestStack | null {
  return derivePullRequestStacks(inputs).get(key) ?? null;
}

/**
 * A host-reported stack position (`pullRequest.stack`, sent by some hosts only and not in the published
 * types), read defensively: null unless it is `{ position, size }` with 1 <= position <= size and size >= 2.
 */
export function readReportedStack(pullRequest: object): StackPosition | null {
  const raw: unknown = Reflect.get(pullRequest, "stack");
  if (typeof raw !== "object" || raw === null) return null;
  const position: unknown = Reflect.get(raw, "position");
  const size: unknown = Reflect.get(raw, "size");
  if (typeof position !== "number" || typeof size !== "number") return null;
  if (!Number.isInteger(position) || !Number.isInteger(size) || size < 2 || position < 1 || position > size) return null;
  return { position, size };
}
