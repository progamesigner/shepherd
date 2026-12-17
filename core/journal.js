// Agent state-change journal backed by localStorage and published to app shared state.

import { SHARED } from "./protocol.js";

const MAX = 400, AGE = 3 * 86400000;

export function journal(storage, publish) {
  let log = [];
  try {
    const parsed = JSON.parse(storage.getItem("events") ?? "[]");
    if (Array.isArray(parsed)) log = parsed;
  } catch {}
  const last = new Map(log.map(e => [e.id, e.s]));
  publish(SHARED.events, log);
  return (agents, now) => {
    const added = [];
    for (const a of agents) {
      if (last.get(a.address) === a.status) continue;
      last.set(a.address, a.status);
      added.push({ id: a.address, s: a.status, at: Number.isFinite(a.since) ? a.since : now });
    }
    if (!added.length) return;
    log = [...log, ...added].filter(e => now - e.at < AGE).slice(-MAX);
    storage.setItem("events", JSON.stringify(log));
    publish(SHARED.events, log);
  };
}
