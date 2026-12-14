import type { GitBranch } from '../types/ipc';

/**
 * Formats git author timestamp in IntelliJ IDEA style:
 * "Today 9:07", "Yesterday 18:31", or "2026/12/9 16:08"
 */
export function formatIdeaDate(timestampSec: number): string {
  if (!timestampSec) return '';
  const d = new Date(timestampSec * 1000);
  const now = new Date();

  const pad2 = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  const timeStr = `${d.getHours()}:${pad2(d.getMinutes())}`;

  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfYesterday = startOfToday - 86400 * 1000;
  const targetDay = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

  if (targetDay === startOfToday) {
    return `Today ${timeStr}`;
  }
  if (targetDay === startOfYesterday) {
    return `Yesterday ${timeStr}`;
  }
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} ${timeStr}`;
}

export interface BranchTreeNode {
  id: string;
  label: string;
  isFolder: boolean;
  branch?: GitBranch;
  children: BranchTreeNode[];
}

/**
 * Groups flat branch list by "/" into folder hierarchy like IntelliJ IDEA's Branches tree
 * e.g. feature/login, feature/pay -> folder "feature" -> children "login", "pay"
 */
export function buildBranchTree(branches: GitBranch[], prefixId: string): BranchTreeNode[] {
  const root: BranchTreeNode[] = [];

  for (const br of branches) {
    const segments = br.name.split('/');
    let level = root;
    let accPath = prefixId;

    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      accPath = `${accPath}/${seg}`;
      const isLast = i === segments.length - 1;

      if (isLast) {
        level.push({
          id: `${accPath}::branch`,
          label: seg,
          isFolder: false,
          branch: br,
          children: [],
        });
      } else {
        let folder = level.find((n) => n.isFolder && n.label === seg);
        if (!folder) {
          folder = {
            id: `${accPath}::folder`,
            label: seg,
            isFolder: true,
            children: [],
          };
          level.push(folder);
        }
        level = folder.children;
      }
    }
  }

  function sortNodes(nodes: BranchTreeNode[]) {
    nodes.sort((a, b) => {
      // Current branch always first
      if (a.branch?.isCurrent) return -1;
      if (b.branch?.isCurrent) return 1;
      // Folders before leaves or alphabetically? IDEA puts branches like master first, then folders
      if (a.isFolder !== b.isFolder) return a.isFolder ? 1 : -1;
      return a.label.localeCompare(b.label);
    });
    for (const n of nodes) {
      if (n.children.length > 0) sortNodes(n.children);
    }
  }

  sortNodes(root);
  return root;
}

export function getFileName(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/');
  const idx = normalized.lastIndexOf('/');
  return idx >= 0 ? normalized.slice(idx + 1) : normalized;
}

export function getDirName(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/');
  const idx = normalized.lastIndexOf('/');
  return idx >= 0 ? normalized.slice(0, idx) : '';
}
