// Reads an agent's terminal screen: its last words, and the numbered choice it waits on, if any.
const DECOR = /^[\s│┃║╭╮╰╯─━┌┐└┘├┤┬┴┼═╔╗╚╝▌▐█▀▄]*$/;
const OPTION = /^\s*(?:[❯›>▶➜]\s*)?(\d)[.)]\s+(.+?)\s*$/;
// An option's indented description, as under Claude Code's question choices.
const ABOUT = /^\s{4,}\S/;
// An input prompt line; "››" starts a status line instead.
const PROMPT = /^\s*[>›❯](?![>›])(\s|$)/;
// Where an agent's own words start (Claude Code ●/⏺, Codex •).
const BULLET = /^\s*[●⏺•]\s+/;
// A form's question tabs, as "←  ☐ Goal  ✔ Submit  →".
const TABS = /^\s*←.*[☐☒✔✓■□].*→\s*$/;
// Screen chrome that says nothing: collapsed messages and expand hints.
const NOISE = /\(ctrl\+o to expand\)|^\s*Enter to select\b|^\s*[✻✳✶✽✢✺]\s|^\s*─*\s*Worked for \d|^\s*new task\? \/clear/;
// Options every Claude Code question carries: answered by the reply box and a link instead.
const EXTRA = [[/^type something\.?$/i, "type"], [/^chat about this\.?$/i, "chat"]];
const RECOMMENDED = /\s*\(recommended\)\s*$/i;

// Looks for a choice only while the agent waits on you, so a numbered list in its reply is not one.
export function parseScreen(text, asking = true) {
  const lines = String(text ?? "").split("\n")
    .map(l => l.replace(/^\s*[│┃║]\s?/, "").replace(/\s?[│┃║]\s*$/, "").trimEnd())
    .map(l => DECOR.test(l) ? "" : l); // Blank and rule lines keep only the break they make.
  let start = -1, end = -1;
  for (let i = lines.length - 1; asking && i >= Math.max(0, lines.length - 30); i--) {
    if (OPTION.test(lines[i])) { if (end < 0) end = i; start = i; } else if (end >= 0 && lines[i] && !ABOUT.test(lines[i])) break;
  }
  const all = [];
  for (const l of end < 0 ? [] : lines.slice(start, end + 1)) {
    const m = l.match(OPTION);
    if (m) all.push({ n: m[1], label: m[2] });
    else if (l) all.at(-1).about = [all.at(-1).about, l.trim()].filter(Boolean).join(" ");
  }
  if (all.length >= 2 && all[0].n === "1") {
    let q = start - 1;
    while (q > 0 && !lines[q]) q--;
    for (let i = start - 1; i >= Math.max(0, start - 6); i--) if (/[?？]\s*$/.test(lines[i])) { q = i; break; }
    const options = [], extras = [];
    for (const o of all) {
      const kind = EXTRA.find(([re]) => re.test(o.label))?.[1];
      if (kind) extras.push({ ...o, kind });
      else options.push(RECOMMENDED.test(o.label) ? { ...o, label: o.label.replace(RECOMMENDED, ""), recommended: true } : o);
    }
    const before = lines.slice(0, Math.max(0, q));
    const tabs = before.findLast(l => TABS.test(l));
    return { question: lines[q]?.trim() || null, options, extras, tabs: tabs ? tabsOf(tabs) : [], message: said(before) };
  }
  const menu = asking && arrowMenu(lines);
  if (menu) return menu;
  // No choice pending: drop the input box and status lines under it.
  let cut = lines.length;
  for (let i = lines.length - 1; i >= Math.max(0, lines.length - 8); i--) if (PROMPT.test(lines[i])) { cut = i; break; }
  return { question: null, options: [], extras: [], tabs: [], message: said(lines.slice(0, cut)) };
}

// A menu without numbers, picked with the arrow keys: the cursor's item and its siblings at the same
// indent, near the bottom. An input prompt has no siblings, so it is not one.
function arrowMenu(lines) {
  const at = lines.findLastIndex((l, i) => i >= lines.length - 12 && /^\s*❯\s+\S/.test(l));
  if (at < 0) return null;
  const indent = lines[at].indexOf("❯") + 2, item = l => l.length > indent && /^\s*$/.test(l.slice(0, indent)) && l[indent] !== " ";
  let start = at, end = at;
  while (start > 0 && item(lines[start - 1])) start--;
  while (end < lines.length - 1 && item(lines[end + 1])) end++;
  if (end === start) return null;
  let q = start - 1;
  for (let i = start - 1; i >= Math.max(0, start - 10); i--) if (/[?？]/.test(lines[i])) { q = i; break; }
  while (q > 0 && !lines[q]) q--;
  const options = lines.slice(start, end + 1).map((l, i) => {
    const step = start + i - at;
    return { n: String(i + 1), label: l.replace("❯", "").trim(), keys: [...Array(Math.abs(step)).fill(step < 0 ? "up" : "down"), "enter"] };
  });
  let to = q;
  while (to + 1 < start && lines[to + 1]) to++;
  const question = lines.slice(q, to + 1).map(l => l.trim()).join(" ") || null;
  return { question, options, extras: [], tabs: [], message: said(lines.slice(0, Math.max(0, q))) };
}

// The agent's last words: from its last bullet on, without chrome; else the screen's tail.
function said(lines) {
  const kept = lines.filter(l => !TABS.test(l) && !NOISE.test(l));
  let from = -1;
  for (let i = kept.length - 1; i >= 0 && from < 0; i--) if (BULLET.test(kept[i])) from = i;
  return tail(from < 0 ? kept : kept.slice(from));
}

function tabsOf(line) {
  return line.replace(/^\s*←|→\s*$/g, "").split(/\s{2,}/).map(s => s.trim()).filter(Boolean)
    .map(s => ({ done: /^[☒✔✓■]/.test(s), name: s.replace(/^[☐☒✔✓■□]\s*/, "") }))
    .filter(x => !/^submit$/i.test(x.name));
}

// The last 14 lines with words, blank lines between kept once as paragraph breaks.
function tail(lines) {
  const out = [];
  for (const l of lines) if (l.trim() || (out.length && out.at(-1))) out.push(l.trim() ? l : "");
  while (out.length && !out.at(-1)) out.pop();
  let words = 0, from = out.length;
  while (from > 0 && (words < 14 || !out[from - 1])) { from--; if (out[from]) words++; if (words === 14) break; }
  return out.slice(from);
}

const CJK = /[⺀-鿿＀-￯]/;
// Screen lines as paragraphs: wrapped lines join; bullets and list items start a new one.
export function paragraphs(lines) {
  const out = [];
  let gap = false;
  for (const raw of lines) {
    if (!raw.trim()) { gap = true; continue; }
    const fresh = gap || BULLET.test(raw) || /^\s*([-*]|\d+[.)]|[├└])\s/.test(raw) || !/^\s/.test(raw) || !out.length;
    const l = raw.replace(BULLET, "").trim();
    gap = false;
    if (fresh) out.push(l);
    else { const p = out.at(-1); out[out.length - 1] = p + (CJK.test(p.at(-1)) && CJK.test(l[0]) ? "" : " ") + l; }
  }
  return out;
}
