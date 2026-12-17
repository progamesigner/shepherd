// Wire format v1: single source of truth for terminal labels and app shared keys.
// Has no host imports so it works in mods, CLI, and standalone Node tests.

export const LABELS = {
  session: "shepherd.session",
  quota: "shepherd.quota",
  handoff: "shepherd.handoff",
  snooze: "shepherd.snooze",
  tabName: "shepherd.tab-name",
  legacyTabName: "herdr.tab-name",
  spaceName: "shepherd.space-name",
  paneName: "shepherd.pane-name",
  badge: "shepherd.badge",
  issue: "shepherd.issue",
  ci: "shepherd.ci",
  preview: "shepherd.preview",
  herdrTab: "herdr.tab",
  herdrSpace: "herdr.space",
  herdrPinned: "herdr.pinned",
  herdrRightClick: "herdr.right-click",
};

export const SHARED = {
  quotaStore: "shepherd.quota",
  accounts: "shepherd.quota.accounts",
  quotaRefresh: "shepherd.quota.refresh",
  quotaStatus: "shepherd.quota.status",
  events: "shepherd.events",
  spacesGit: "shepherd.spaces.git",
  spaceColors: "space.colors",
  chat: "shepherd.chat",
  projectShow: "shepherd.project.show",
  preview: "shepherd.preview",
  agentsSort: "agents.sort",
};

// Backward-compatible flat key map used by external readers.
export const keys = {
  session: LABELS.session,
  quota: LABELS.quota,
  handoff: LABELS.handoff,
  accounts: SHARED.accounts,
  events: SHARED.events,
  git: SHARED.spacesGit,
  refresh: SHARED.quotaRefresh,
  status: SHARED.quotaStatus,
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

export const session = terminal => label(terminal, LABELS.session);
export const quota = terminal => label(terminal, LABELS.quota);
export const handoff = terminal => label(terminal, LABELS.handoff);

export function snooze(terminal) {
  const s = label(terminal, LABELS.snooze);
  return typeof s?.until === "number" ? s : null;
}

export function accounts(shared) {
  const list = shared?.(SHARED.accounts);
  return Array.isArray(list) ? list : [];
}

export function accountFor(list, address) {
  return list.find(a => Array.isArray(a?.users) && a.users.includes(address)) ?? null;
}

export function events(shared) {
  const log = shared?.(SHARED.events);
  return Array.isArray(log) ? log : [];
}

export const spaceGit = (shared, id) => shared?.(SHARED.spacesGit)?.[id] ?? null;

// One line, no control characters, up to `max` code points.
export function oneLine(value, max = 80) {
  if (typeof value !== "string") return "";
  return [...value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim()]
    .slice(0, max)
    .join("");
}

export function safeURL(value) {
  if (typeof value !== "string") return null;
  try {
    const u = new URL(value);
    return (u.protocol === "http:" || u.protocol === "https:") && !u.username && !u.password ? value : null;
  } catch {
    return null;
  }
}
