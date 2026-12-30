import test from "node:test";
import assert from "node:assert/strict";
import { review } from "../../core/git.js";

const location = { on: "host", cwd: "/work/feature" };

function runner(remote, result, runs = []) {
  return async (cmd, args, at) => {
    assert.deepEqual(at, location);
    if (cmd === "git") return { code: 0, stdout: remote + "\n" };
    assert.equal(cmd, remote.includes("github.com") ? "gh" : "glab");
    if (cmd === "gh") assert.ok(args.includes("github.com/team/project"));
    return { code: 0, stdout: JSON.stringify(args[0] === "run" || args[0] === "api" ? runs : result) };
  };
}

test("GitHub review and failing CI come from the open PR on the current branch", async () => {
  const pr = { number: 42, title: "Fix", mergeable: "CONFLICTING", headRefName: "topic", url: "https://github.com/team/project/pull/42",
    reviewDecision: "CHANGES_REQUESTED", statusCheckRollup: [{ conclusion: "SUCCESS" }, { state: "FAILURE" }] };
  const exec = runner("git@github.com:team/project.git", [pr]);
  assert.deepEqual(await review(exec, location, "topic"), {
    project: "github.com/team/project", pr: { title: "Fix", mergeable: "CONFLICTING", n: 42, url: pr.url, kind: "pr", state: "changes_requested" }, ci: { state: "failure", url: pr.url, passed: 1, total: 2 },
  });
  assert.equal(await review(exec, location, "other"), null);
  pr.isDraft = true;
  pr.statusCheckRollup = [{ status: "IN_PROGRESS", conclusion: "" }];
  const draft = await review(exec, location, "topic");
  assert.equal(draft.pr.state, "draft");
  assert.equal(draft.ci.state, "pending");
});

test("GitLab reports an open MR and pipeline, never a closed MR", async () => {
  const mr = { iid: 7, state: "opened", source_branch: "topic", web_url: "https://gitlab.com/team/project/-/merge_requests/7",
    draft: true, head_pipeline: { status: "success", web_url: "https://gitlab.com/team/project/-/pipelines/55" } };
  const exec = runner("https://gitlab.com/team/project.git", mr);
  const out = await review(exec, location, "topic");
  assert.equal(out.pr.kind, "mr");
  assert.equal(out.pr.state, "draft");
  assert.equal(out.ci.state, "success");
  mr.state = "merged";
  assert.equal(await review(exec, location, "topic"), null);
});

test("branch CI works without a PR, and missing providers cannot break local Git", async () => {
  const run = { conclusion: "success", url: "https://github.com/team/project/actions/runs/1" };
  assert.deepEqual(await review(runner("https://github.com/team/project", [], [run]), location, "main"),
    { project: "github.com/team/project", ci: { state: "success", url: run.url, passed: 1, total: 1 } });
  assert.equal(await review(async () => { throw Error("offline"); }, location, "topic"), null);
  assert.equal(await review(runner("https://example.org/team/project.git", []), location, "topic"), null);
});

test("GitLab requires an approval record before showing approved", async () => {
  const mr = { state: "opened", source_branch: "topic", iid: 9, web_url: "https://gitlab.com/team/project/-/merge_requests/9" };
  const approvals = { approved: true, approved_by: [] };
  const exec = runner("git@gitlab.com:team/project.git", mr, approvals);
  assert.equal((await review(exec, location, "topic")).pr.state, null);
  approvals.approved_by.push({ user: { id: 1 } });
  assert.equal((await review(exec, location, "topic")).pr.state, "approved");
});
