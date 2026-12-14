// Wire format v1. All readers work without a mounted Shepherd view.
export const keys = {
  session: "shepherd.session", quota: "shepherd.quota", handoff: "shepherd.handoff",
  accounts: "shepherd.quota.accounts", events: "shepherd.events", git: "shepherd.spaces.git",
  refresh: "shepherd.quota.refresh", status: "shepherd.quota.status",
};

export function label(terminal, key) {
  const raw = terminal?.labels?.[key];
  if (typeof raw !== "string" || !raw) return null;
  try {
    const value = JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

export const session = terminal => label(terminal, keys.session);
export const quota = terminal => label(terminal, keys.quota);
export const handoff = terminal => label(terminal, keys.handoff);

export function accounts(shared) {
  const list = shared?.(keys.accounts);
  return Array.isArray(list) ? list : [];
}

export function accountFor(list, address) {
  return list.find(a => Array.isArray(a?.users) && a.users.includes(address)) ?? null;
}

export function events(shared) {
  const log = shared?.(keys.events);
  return Array.isArray(log) ? log : [];
}

export const spaceGit = (shared, id) => shared?.(keys.git)?.[id] ?? null;
