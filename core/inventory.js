// Cross-machine terminal inventory and handoff delivery tracking.
// Pure ESM with no host imports; reusable by external mods (e.g., Raven's Rest).

import { LABELS, reviewFor, session as readSession, handoff } from "./protocol.js";

function district(id, name) {
  return { id, name, counts: {}, total: 0, oldest: null };
}

function countDesk(group, desk) {
  group.total++;
  group.counts[desk.state] = (group.counts[desk.state] ?? 0) + 1;
  if ((desk.state === "blocked" || desk.state === "error") && (!group.oldest || (desk.since ?? Infinity) < (group.oldest.since ?? Infinity))) {
    group.oldest = desk;
  }
}

export function* inventorySteps(spaces, panes, terminals, agents, reviews) {
  const desks = new Map();
  const sites = new Map();
  const active = spaces.find(s => s.active);
  if (active) {
    const site = district(active.machine ?? "This computer", active.machine ?? "This computer");
    const area = district(active.id, active.name);
    area.members = [];
    site.rooms = new Map([[area.id, area]]);
    sites.set(site.id, site);
  }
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
      const tab = t.labels?.[LABELS.herdrTab], group = t.labels?.[LABELS.herdrSpace];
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
    const session = readSession(t);
    const report = t.report ?? {};
    const state = agent?.status ?? pane?.status ?? t.status;
    const name = pane?.name || t.labels?.[LABELS.paneName] || t.name || agent?.program?.name || pane?.program?.name || t.foreground?.name || t.address;
    const title = pane?.title || t.title || "";
    const desk = {
      id: t.address, tab, space,
      machine: t.address.includes("/") ? t.address.split("/")[0] : "This computer",
      since: agent?.since ?? t.status_ms, kind: report.kind, name, parent: t.parent, pane: pane?.pane,
      state: typeof state === "string" ? state : state?.state ?? "terminal",
      activity: [report.msg, report.title, title, t.foreground?.name].find(v => typeof v === "string" && v.trim()) || "",
      progress: report.progress, thinking: session?.thinking === true, branch: pane?.branch, receipt: handoff(t),
      cwd: pane?.cwd ?? t.cwd ?? t.foreground?.cwd ?? "", model: session?.model, effort: session?.effort,
      fast: session?.fast === true, ctx: session?.ctx, pr: reviewFor(reviews, pane)?.pr,
      tokens: session?.tokens, size: session?.size,
      program: agent?.program ?? pane?.program ?? t.program,
      label: pane?.name || t.labels?.[LABELS.paneName] || t.name || tab?.name || name,
      launched: t.first_message?.sent === true, created: t.created_ms,
    };
    desks.set(t.address, desk);
    let site = sites.get(desk.machine);
    if (!site) {
      site = district(desk.machine, desk.machine);
      site.rooms = new Map();
      sites.set(site.id, site);
    }
    const roomId = space?.id ?? "";
    let room = site.rooms.get(roomId);
    if (!room) {
      room = district(roomId, space?.name ?? "Hidden terminals");
      room.members = [];
      site.rooms.set(roomId, room);
    }
    countDesk(site, desk);
    countDesk(room, desk);
    room.members.push(desk);
  }
  return { desks, sites };
}

export function delivery(desk, desks) {
  const receipt = desk.receipt;
  if (receipt && typeof receipt.from === "string" && typeof receipt.title === "string" && Number.isFinite(receipt.at)) {
    const prefix = desk.id.slice(0, desk.id.lastIndexOf("/") + 1);
    const from = prefix + receipt.from;
    if (from !== desk.id && desks.has(from)) return { from, to: desk.id, title: receipt.title, at: receipt.at };
  }
  if (desk.launched && desks.has(desk.parent) && Number.isFinite(desk.created)) {
    return { from: desk.parent, to: desk.id, title: "Launch task", at: desk.created };
  }
}
