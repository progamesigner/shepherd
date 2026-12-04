function label(terminal, key) {
  const raw = terminal.labels?.[key];
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

export const floorSize = 24;
export const listSize = 12;

export function* inventorySteps(spaces, panes, terminals, agents) {
  const desks = new Map();
  const tabs = new Map(spaces.flatMap(space => space.tabs.map(tab => [tab.id, { tab, space }])));
  const bySpace = new Map(spaces.map(space => [space.id, space]));
  const byPane = new Map(panes.filter(p => p.terminal).map(p => [p.terminal, p]));
  const byAddress = new Map(terminals.map(t => [t.address, t]));
  const byAgent = new Map(agents.map(a => [a.address, a]));
  const locations = new Map();
  function locate(t) {
    const trail = new Set();
    let location;
    while (t && !trail.has(t.address)) {
      if (locations.has(t.address)) { location = locations.get(t.address); break; }
      trail.add(t.address);
      const prefix = t.address.slice(0, t.address.lastIndexOf("/") + 1);
      const tab = t.labels?.["herdr.tab"], group = t.labels?.["herdr.space"];
      const qualify = id => id && (id.includes("/") ? id : prefix + id);
      location = tabs.get(byPane.get(t.address)?.tab) ?? tabs.get(qualify(tab));
      if (location) break;
      if (group || tab) {
        location = { space: bySpace.get(qualify(group)) };
        break;
      }
      t = byAddress.get(t.parent);
    }
    for (const id of trail) locations.set(id, location);
    return location;
  }
  let count = 0;
  for (const t of terminals) {
    if (++count % 128 === 0) yield;
    if (t.state === "finished") continue;
    const { tab, space } = locate(t) ?? {};
    const pane = byPane.get(t.address), agent = byAgent.get(t.address);
    const session = label(t, "shepherd.session");
    const report = t.report ?? {};
    const state = agent?.status ?? pane?.status ?? t.status;
    const name = pane?.name || t.labels?.["shepherd.pane-name"] || t.name || agent?.program?.name || pane?.program?.name || t.foreground?.name || t.address;
    const title = pane?.title || t.title || "";
    const desk = { id: t.address, tab, space, machine: t.address.includes("/") ? t.address.split("/")[0] : "This computer",
      since: agent?.since ?? t.status_ms, kind: report.kind, name, parent: t.parent, pane: pane?.pane,
      state: typeof state === "string" ? state : state?.state ?? "terminal",
      activity: [report.msg, report.title, title, t.foreground?.name].find(v => typeof v === "string" && v.trim()) || "",
      progress: report.progress, thinking: session?.thinking === true, branch: pane?.branch, receipt: label(t, "shepherd.handoff"),
      launched: t.first_message?.sent === true, created: t.created_ms };
    desk.searchText = [desk.name, desk.id, desk.machine, space?.name, tab?.name, desk.branch, desk.state, desk.kind, desk.activity].join(" ").toLowerCase();
    desks.set(t.address, desk);
  }
  const rank = { error: 0, blocked: 0, working: 1, done: 2, idle: 3 };
  if (desks.size >= 128) yield;
  const sorted = [...desks.values()].sort((a,b) => {
    const ar = rank[a.state] ?? 4, br = rank[b.state] ?? 4;
    if (ar !== br) return ar - br;
    const age = ar === 0 ? (a.since ?? Infinity) - (b.since ?? Infinity) : (b.since ?? 0) - (a.since ?? 0);
    return age || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  });
  return new Map(sorted.map(d => [d.id, d]));
}

export function queue(desks, filter, query) {
  const counts = { all: 0, attention: 0, working: 0, done: 0, idle: 0, terminal: 0 };
  const rows = [];
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  for (const d of desks.values()) {
    if (terms.length && !terms.every(term => d.searchText.includes(term))) continue;
    const group = d.state === "blocked" || d.state === "error" ? "attention" : d.state;
    counts.all++;
    if (Object.hasOwn(counts, group)) counts[group]++;
    if (filter === "all" || filter === group) rows.push(d);
  }
  return { rows, counts };
}

export function delivery(desk, desks) {
  const receipt = desk.receipt;
  if (receipt && typeof receipt.from === "string" && typeof receipt.title === "string" && Number.isFinite(receipt.at)) {
    // The reporting hook stores IDs local to the recipient's core.
    const prefix = desk.id.slice(0, desk.id.lastIndexOf("/") + 1);
    const from = prefix + receipt.from;
    if (from !== desk.id && desks.has(from)) return { from, to: desk.id, title: receipt.title, at: receipt.at };
  }
  if (desk.launched && desks.has(desk.parent) && Number.isFinite(desk.created))
    return { from: desk.parent, to: desk.id, title: "Launch task", at: desk.created };
}
