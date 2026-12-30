// Sidebar and toolbar share review colors and CI marks.
import { LABELS, label, oneLine, safeURL } from "../../../core/protocol.js";

export { safeURL };

export function badgeFor(terminal, git, toolbar = false) {
  const ci = label(terminal, LABELS.ci) ?? git?.ci;
  const state = oneLine(ci?.state, 24);
  const passed = /^(success|passed)$/i.test(state);
  const failed = /fail|error|cancel|timed_out|action_required/i.test(state);
  const mark = !state ? "" : passed ? "✓" : failed ? "✕" : "◌";
  const ink = passed ? "ansi2" : failed ? "ansi1" : "ansi3";
  const pr = git?.pr;
  if (!pr && (!mark || (passed && !toolbar))) return null;
  const mr = pr?.kind === "mr";
  const number = pr ? (mr ? "!" : "#") + pr.n : "";
  const color = { approved: "ansi2", changes_requested: "ansi1", draft: "dim" }[pr?.state] ?? "ansi4";
  const review = { approved: "Approved", changes_requested: "Changes requested", pending: "Waiting for review", draft: "Draft" }[pr?.state];
  const title = [pr && (mr ? "Merge request " : "Pull request ") + number, review, state && "CI " + state].filter(Boolean).join(" · ");
  return { number, color, mark, ink, title, url: safeURL(pr ? pr.url : ci.url) };
}
