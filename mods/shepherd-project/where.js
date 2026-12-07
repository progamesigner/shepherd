// The folder every view of Project shows: the focused pane's, else its space's. A pane whose
// folder is gone (a removed worktree) shows its space's folder, and `gone` names the missing one.
import { spaces, panes, focused } from "herdr";

// Folders a view found missing; Linux also reports one as "<path> (deleted)".
export const goneFolders = new Set();

export function paneLocation() {
  const space = spaces().find((s) => s.active), f = focused();
  const pane = f?.pane ? panes().find((p) => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  const cwd = pane?.cwd || f?.cwd || space?.folder, folder = space?.folder;
  const gone = Boolean(cwd && folder && cwd !== folder && (cwd.endsWith(" (deleted)") || goneFolders.has(cwd)));
  return { cwd: gone ? folder : cwd, on, space: space?.id, folder, gone: gone ? cwd.replace(/ \(deleted\)$/, "") : null };
}
