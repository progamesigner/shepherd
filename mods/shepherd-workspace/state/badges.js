// Badge resolution for agent rows in the sidebar.

import { LABELS, label, oneLine, safeURL } from "../../../core/protocol.js";

const TEXT_MAX = 24;
const text = value => oneLine(value, TEXT_MAX);

export { safeURL };

function linked(kind, badgeLabel, url, color, title = badgeLabel) {
  const value = text(badgeLabel);
  return value ? { kind, text: value, url: safeURL(url), color, title } : null;
}

export function badgeFor(terminal, git = null, spaceGit = null) {
  const labels = terminal?.labels ?? {};
  const raw = labels[LABELS.badge];
  if (typeof raw === "string" && raw.trim()) {
    const custom = label(terminal, LABELS.badge);
    if (custom) {
      const color = typeof custom.color === "string" && (/^#[\da-f]{3}(?:[\da-f]{3})?$/i.test(custom.color) || /^[a-z]+$/i.test(custom.color))
        ? custom.color.replace(/^#([\da-f])([\da-f])([\da-f])$/i, "#$1$1$2$2$3$3") : null;
      const b = linked("custom", custom.text, custom.url, color);
      if (b) return b;
    } else {
      const b = linked("custom", raw, null, null);
      if (b) return b;
    }
  }

  const issue = label(terminal, LABELS.issue);
  if (issue && (typeof issue.n === "number" || typeof issue.n === "string")) {
    const b = linked("issue", `Issue #${issue.n}`, issue.url, null, `Issue #${issue.n}`);
    if (b) return b;
  }

  const ci = label(terminal, LABELS.ci);
  const session = label(terminal, LABELS.session);
  const pr = session?.pr;
  if (pr && (typeof pr.n === "number" || typeof pr.n === "string")) {
    const number = (pr.kind === "mr" ? "!" : "#") + pr.n;
    const ciState = text(ci?.state);
    const mark = /^(success|passed)$/i.test(ciState) ? "✓" : /fail|error/i.test(ciState) ? "✕" : "…";
    const badgeLabel = ciState ? `${number} ${mark}` : number;
    const review = { approved: "Approved", changes_requested: "Changes requested", pending: "Waiting for review", draft: "Draft" }[pr.state];
    const title = `${pr.kind === "mr" ? "Merge request" : "Pull request"} ${pr.n}${review ? ` · ${review}` : ""}${ciState ? ` · CI ${ciState}` : ""}`;
    const color = pr.state === "approved" ? "done" : pr.state === "changes_requested" ? "blocked" : pr.state === "draft" ? "dim" : "accent";
    const b = linked("pr", badgeLabel, pr.url, color, title);
    if (b) return b;
  }

  if (ci && typeof ci.state === "string") {
    const color = ci.state === "success" ? "done" : /fail|error/i.test(ci.state) ? "blocked" : "accent";
    const b = linked("ci", `CI ${ci.state}`, ci.url, color, `CI ${ci.state}`);
    if (b) return b;
  }

  const preview = labels[LABELS.preview];
  if (safeURL(preview)) return linked("preview", "Preview", preview, "accent");
  if (git === spaceGit) return null;
  if (git?.dirty > 0) return linked("diff", `Diff ±${git.dirty}`, null, "accent", `${git.dirty} changed files`);
  if (git?.linked) return linked("worktree", "Worktree", null, "accent", "Git worktree");
  return null;
}
