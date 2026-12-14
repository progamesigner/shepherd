const base = (path) => path.replace(/\/+$/, "").split("/").pop();

export async function checkout(exec, { on, cwd }) {
  // No optional locks, no fsmonitor: writes nothing under .git that watch() would wake on.
  const r = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v2", "--branch"], { cwd, on });
  if (r.code !== 0) {
    // Only git's own "no" is remembered as no repo; anything else is asked again.
    return { info: null, retry: !/not a git repository/i.test(r.stderr) };
  }
  // The repo's own .git folder names it; a worktree's top differs from it.
  const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on });
  const common = await exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, on });
  const repo = common.stdout.trim();
  const name = repo.endsWith("/.git") ? base(repo.slice(0, -5)) : base(repo).replace(/\.git$/, "");
  const info = { name, branch: null, ahead: 0, behind: 0, dirty: 0, repo: JSON.stringify([on, repo]), linked: repo !== `${top.stdout.trim()}/.git` };
  for (const line of r.stdout.split("\n")) {
    if (line.startsWith("# branch.head ")) info.branch = line.slice(14);
    else if (line.startsWith("# branch.ab ")) {
      const [a, b] = line.slice(12).split(" ");
      info.ahead = Math.abs(parseInt(a, 10)) || 0;
      info.behind = Math.abs(parseInt(b, 10)) || 0;
    } else if (line && !line.startsWith("#")) info.dirty++;
  }
  return { info, repo };
}
