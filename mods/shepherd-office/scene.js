function label(terminal, key) {
  try { return JSON.parse(terminal.labels?.[key]); } catch { return null; }
}

export function office(space, panes, terminals, agents) {
  const desks = new Map();
  if (!space) return desks;
  const tabs = new Map(space.tabs.map(tab => [tab.id, tab]));
  const byPane = new Map(panes.filter(p => p.terminal).map(p => [p.terminal, p]));
  const byAddress = new Map(terminals.map(t => [t.address, t]));
  const byAgent = new Map(agents.map(a => [a.address, a]));
  function tabFor(t) {
    const seen = new Set();
    while (t && !seen.has(t.address)) {
      seen.add(t.address);
      const pane = byPane.get(t.address);
      if (pane) return tabs.get(pane.tab);
      const prefix = t.address.slice(0, t.address.lastIndexOf("/") + 1);
      const tab = t.labels?.["herdr.tab"], group = t.labels?.["herdr.space"];
      if (group && group !== space.id && prefix + group !== space.id) return;
      if (tab) return tabs.get(tab) ?? tabs.get(prefix + tab);
      t = byAddress.get(t.parent);
    }
  }
  for (const t of terminals) {
    if (t.state === "finished") continue;
    const tab = tabFor(t);
    if (!tab) continue;
    const pane = byPane.get(t.address), agent = byAgent.get(t.address);
    const session = label(t, "shepherd.session");
    const report = t.report ?? {};
    const state = agent?.status ?? pane?.status ?? t.status;
    const name = pane?.name || t.labels?.["shepherd.pane-name"] || t.name || agent?.program?.name || pane?.program?.name || t.foreground?.name || t.address;
    const title = pane?.title || t.title || "";
    desks.set(t.address, { id: t.address, tab, name, parent: t.parent, pane: pane?.pane,
      state: typeof state === "string" ? state : state?.state ?? "terminal",
      activity: [report.msg, report.title, title, t.foreground?.name].find(v => typeof v === "string" && v.trim()) || "",
      progress: report.progress, thinking: session?.thinking === true, branch: pane?.branch, receipt: label(t, "shepherd.handoff"),
      launched: t.first_message?.sent === true, created: t.created_ms });
  }
  return desks;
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
