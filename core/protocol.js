// Wire format v1: single source of truth for terminal labels and app shared keys.
// Has no host imports so it works in mods, CLI, and standalone Node tests.

export const LABELS = {
  session: "shepherd.session",
  chatServer: "shepherd.chat-server",
  activity: "shepherd.activity",
  handoff: "shepherd.handoff",
  snooze: "shepherd.snooze",
  tabName: "shepherd.tab-name",
  legacyTabName: "herdr.tab-name",
  spaceName: "shepherd.space-name",
  paneName: "shepherd.pane-name",
  issue: "shepherd.issue",
  ci: "shepherd.ci",
  preview: "shepherd.preview",
  herdrTab: "herdr.tab",
  herdrSpace: "herdr.space",
  herdrPinned: "herdr.pinned",
  herdrRightClick: "herdr.right-click",
};

export const SHARED = {
  quotaStore: "shepherd.usage",
  reviews: "shepherd.git.reviews",
  accounts: "shepherd.quota.accounts",
  quotaRefresh: "shepherd.quota.refresh",
  quotaStatus: "shepherd.quota.status",
  events: "shepherd.events",
  checkouts: "shepherd.git.checkouts",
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
  activity: LABELS.activity,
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
export const activity = terminal => label(terminal, LABELS.activity);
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

export function checkoutKey(pane) {
  const address = pane?.terminal;
  return pane?.cwd ? JSON.stringify([address?.includes("/") ? address.split("/")[0] : null, pane.cwd]) : null;
}

export function reviewFor(reviews, pane) {
  const entry = reviews?.[checkoutKey(pane)];
  return entry && (!pane.branch || pane.branch === entry.branch) ? entry : null;
}

export const spaceGit = (shared, id) => shared?.(SHARED.spacesGit)?.[id] ?? null;

const NEEDS_CLEAN = /[\u0000-\u001f\u007f]|^\s|\s$|[^\S ]|  /;

// One line, no control characters, up to `max` code points.
export function oneLine(value, max = 80) {
  if (typeof value !== "string" || !value) return "";
  const s = NEEDS_CLEAN.test(value) ? value.replace(/[\u0000-\u001f\u007f\s]+/g, " ").trim() : value;
  if (s.length <= max) return s;
  let i = 0;
  for (let n = 0; i < s.length && n < max; n++) {
    const c = s.charCodeAt(i);
    i += c >= 0xd800 && c <= 0xdbff && i + 1 < s.length ? 2 : 1;
  }
  return s.slice(0, i);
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
