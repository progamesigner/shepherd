// Unified Git status and repository inspection.
// Works with Herdr's async `exec(cmd, args, opts)` or any compatible runner.

const base = path => path.replace(/\/+$/, "").split("/").pop();

// Optional locks and fsmonitor writes would wake the workspace's own Git watcher.
export async function status(exec, location, visit) {
  const r = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v2", "--branch"], location);
  if (r.code !== 0) return { info: null, retry: !/not a git repository/i.test(r.stderr) };
  const info = { branch: null, ahead: 0, behind: 0, dirty: 0, staged: 0, unstaged: 0, untracked: 0, conflicts: 0 };
  let upstream;
  for (const line of r.stdout.split("\n")) {
    if (line.startsWith("# branch.head ")) info.branch = line.slice(14);
    else if (line.startsWith("# branch.upstream ")) upstream = line.slice(18);
    else if (line.startsWith("# branch.ab ")) [info.ahead, info.behind] = line.slice(12).split(" ").map(x => Math.abs(Number(x)) || 0);
    else if (line && !line.startsWith("#")) {
      info.dirty++;
      if (line.startsWith("? ")) info.untracked++;
      else if (line.startsWith("u ")) info.conflicts++;
      else if (/^[12] /.test(line)) {
        if (line[2] !== ".") info.staged++;
        if (line[3] !== ".") info.unstaged++;
      }
      visit?.(line);
    }
  }
  return { info, upstream };
}

export async function repository(exec, location) {
  const paths = await exec("git", ["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"], location);
  if (paths.code !== 0) throw Error(paths.stderr);
  const [top, repo] = paths.stdout.trimEnd().split("\n");
  return { top, repo, linked: repo !== `${top}/.git` };
}

export async function checkout(exec, location) {
  const result = await status(exec, location);
  if (!result.info) return result;
  const { repo, linked } = await repository(exec, location);
  const name = repo.endsWith("/.git") ? base(repo.slice(0, -5)) : base(repo).replace(/\.git$/, "");
  return { repo, info: { ...result.info, upstream: result.upstream, name, repo: JSON.stringify([location.on, repo]), linked } };
}

function checks(rows, url) {
  if (!rows?.length) return null;
  const states = rows.map(r => (r.conclusion || r.state || r.status || "").toLowerCase());
  const failed = states.some(s => ["failure", "failed", "error", "timed_out", "cancelled", "canceled", "action_required"].includes(s));
  const passed = states.filter(s => ["success", "neutral", "skipped"].includes(s)).length;
  return { state: failed ? "failure" : passed === rows.length ? "success" : "pending", url, passed, total: rows.length };
}

export async function review(exec, location, branch) {
  if (!branch || branch === "(detached)") return null;
  try {
    const origin = await exec("git", ["remote", "get-url", "origin"], location);
    if (origin.code !== 0) return null;
    const remote = origin.stdout.trim().replace(/\/$/, "").replace(/\.git$/, "");
    const match = /^(?:https:\/\/|ssh:\/\/git@|git@)(github\.com|gitlab\.com)[:/]([\w.-]+(?:\/[\w.-]+)+)$/i.exec(remote);
    if (!match) return null;
    const [, host, project] = match;
    const github = host.toLowerCase() === "github.com";
    const read = async args => {
      const r = await exec(github ? "gh" : "glab", args, location);
      return r.code === 0 ? JSON.parse(r.stdout) : null;
    };
    if (github) {
      const repo = ["--repo", "github.com/" + project];
      const fields = "number,url,headRefName,isCrossRepository,isDraft,reviewDecision,title,mergeable,statusCheckRollup";
      const rows = await read(["pr", "list", ...repo, "--state", "open", "--head=" + branch, "--limit", "2", "--json", fields]);
      if (!Array.isArray(rows) || rows.length > 1) return null;
      const p = rows[0];
      if (p) {
        if (p.isCrossRepository || p.headRefName !== branch || !Number.isInteger(p.number)) return null;
        const state = p.isDraft ? "draft" : p.reviewDecision?.toLowerCase() || null;
        const pr = { title: p.title, mergeable: p.mergeable, n: p.number, url: p.url, kind: "pr", state: state === "review_required" ? "pending" : state };
        return { project: host + "/" + project, pr, ci: checks(p.statusCheckRollup, p.url) };
      }
      const runs = await read(["run", "list", ...repo, "--branch=" + branch, "--limit", "1", "--json", "url,conclusion,status"]);
      return runs?.length ? { project: host + "/" + project, ci: checks(runs, runs[0].url) } : null;
    }
    const api = endpoint => read(["api", "--hostname", "gitlab.com", `projects/${encodeURIComponent(project)}/${endpoint}`]);
    const mr = await read(["mr", "view", "--repo", "gitlab.com/" + project, "--output", "json", "--", branch]);
    if (mr?.state === "opened" && mr.source_branch === branch && Number.isInteger(mr.iid)) {
      let state = mr.draft ? "draft" : mr.detailed_merge_status === "not_approved" ? "pending" : null;
      if (mr.detailed_merge_status === "requested_changes") state = "changes_requested";
      if (!state) {
        const approval = await api(`merge_requests/${mr.iid}/approvals`).catch(() => null);
        if (approval?.approved && approval.approved_by?.length) state = "approved";
      }
      const pr = { title: mr.title, mergeable: mr.detailed_merge_status, n: mr.iid, url: mr.web_url, kind: "mr", state };
      const pipeline = mr.head_pipeline;
      return { project: host + "/" + project, pr, ci: pipeline ? checks([pipeline], pipeline.web_url) : null };
    }
    const runs = await api(`pipelines?ref=${encodeURIComponent(branch)}&per_page=1`);
    return runs?.length ? { project: host + "/" + project, ci: checks(runs, runs[0].web_url) } : null;
  } catch {
    return null;
  }
}
