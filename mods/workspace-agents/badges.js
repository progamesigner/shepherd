const TEXT_MAX = 24;

const text = (value) => typeof value === "string"
  ? [...value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim()].slice(0, TEXT_MAX).join("")
  : "";

export function safeURL(value) {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? value : null;
  } catch {
    return null;
  }
}

function objectLabel(labels, key) {
  if (!labels?.[key]) return null;
  try {
    const value = JSON.parse(labels[key]);
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

function linked(kind, label, url, color, title = label) {
  const value = text(label);
  return value ? { kind, text: value, url: safeURL(url), color, title } : null;
}

export function badgeFor(terminal, git = null) {
  const labels = terminal?.labels ?? {};
  const raw = labels["shepherd.badge"];
  if (typeof raw === "string" && raw.trim()) {
    const custom = objectLabel(labels, "shepherd.badge");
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

  const issue = objectLabel(labels, "shepherd.issue");
  if (issue && (typeof issue.n === "number" || typeof issue.n === "string")) {
    const b = linked("issue", `Issue #${issue.n}`, issue.url, null, `Issue #${issue.n}`);
    if (b) return b;
  }

  const ci = objectLabel(labels, "shepherd.ci");
  const session = objectLabel(labels, "shepherd.session");
  const pr = session?.pr;
  if (pr && (typeof pr.n === "number" || typeof pr.n === "string")) {
    const number = (pr.kind === "mr" ? "!" : "#") + pr.n;
    const ciState = text(ci?.state);
    const mark = /^(success|passed)$/i.test(ciState) ? "✓" : /fail|error/i.test(ciState) ? "✕" : "…";
    const label = ciState ? number + " " + mark : number;
    const review = { approved: "Approved", changes_requested: "Changes requested", pending: "Waiting for review", draft: "Draft" }[pr.state];
    const title = `${pr.kind === "mr" ? "Merge request" : "Pull request"} ${pr.n}${review ? ` · ${review}` : ""}${ciState ? ` · CI ${ciState}` : ""}`;
    const b = linked("pr", label, pr.url, pr.state === "approved" ? "done" : pr.state === "changes_requested" ? "blocked" : pr.state === "draft" ? "dim" : "accent", title);
    if (b) return b;
  }

  if (ci && typeof ci.state === "string") {
    const b = linked("ci", `CI ${ci.state}`, ci.url, ci.state === "success" ? "done" : /fail|error/i.test(ci.state) ? "blocked" : "accent", `CI ${ci.state}`);
    if (b) return b;
  }

  const preview = labels["shepherd.preview"];
  if (safeURL(preview)) return linked("preview", "Preview", preview, "accent");
  if (git?.dirty > 0) return linked("diff", `Diff ±${git.dirty}`, null, "accent", `${git.dirty} changed files`);
  if (git?.linked) return linked("worktree", "Worktree", null, "accent", "Git worktree");
  return null;
}
