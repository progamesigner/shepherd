// Unified Git status and repository inspection.
// Works with Herdr's async `exec(cmd, args, opts)` or any compatible runner.

const base = path => path.replace(/\/+$/, "").split("/").pop();

// Optional locks and fsmonitor writes would wake the workspace's own Git watcher.
export async function status(exec, location, visit) {
  const r = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v2", "--branch"], location);
  if (r.code !== 0) return { info: null, retry: !/not a git repository/i.test(r.stderr) };
  const info = { branch: null, ahead: 0, behind: 0, dirty: 0 };
  let upstream;
  for (const line of r.stdout.split("\n")) {
    if (line.startsWith("# branch.head ")) info.branch = line.slice(14);
    else if (line.startsWith("# branch.upstream ")) upstream = line.slice(18);
    else if (line.startsWith("# branch.ab ")) [info.ahead, info.behind] = line.slice(12).split(" ").map(x => Math.abs(Number(x)) || 0);
    else if (line && !line.startsWith("#")) {
      info.dirty++;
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
  return { repo, info: { ...result.info, name, repo: JSON.stringify([location.on, repo]), linked } };
}
