// Reads an agent's terminal screen: its last words, and the numbered choice it waits on, if any.
const DECOR = /^[\s│┃║╭╮╰╯─━┌┐└┘├┤┬┴┼═╔╗╚╝▌▐█▀▄]*$/;
const OPTION = /^\s*(?:[❯›>▶➜]\s*)?(\d)[.)]\s+(.+?)\s*$/;
// An input prompt line; "››" starts a status line instead.
const PROMPT = /^\s*[>›❯](?![>›])(\s|$)/;

// Looks for a choice only while the agent waits on you, so a numbered list in its reply is not one.
export function parseScreen(text, asking = true) {
  const lines = String(text ?? "").split("\n")
    .map(l => l.replace(/^\s*[│┃║]\s?/, "").replace(/\s?[│┃║]\s*$/, "").trimEnd())
    .filter(l => !DECOR.test(l));
  let start = -1, end = -1;
  for (let i = lines.length - 1; asking && i >= Math.max(0, lines.length - 30); i--) {
    if (OPTION.test(lines[i])) { if (end < 0) end = i; start = i; } else if (end >= 0) break;
  }
  const options = end < 0 ? [] : lines.slice(start, end + 1).map(l => { const [, n, label] = l.match(OPTION); return { n, label }; });
  if (options.length >= 2 && options[0].n === "1") {
    let q = start - 1;
    for (let i = start - 1; i >= Math.max(0, start - 6); i--) if (/[?？]\s*$/.test(lines[i])) { q = i; break; }
    return { question: lines[q]?.trim() || null, options, message: tail(lines.slice(0, Math.max(0, q))) };
  }
  // No choice pending: drop the input box and status lines under it.
  let cut = lines.length;
  for (let i = lines.length - 1; i >= Math.max(0, lines.length - 8); i--) if (PROMPT.test(lines[i])) { cut = i; break; }
  return { question: null, options: [], message: tail(lines.slice(0, cut)) };
}

const tail = lines => lines.filter(l => l.trim()).slice(-14);
