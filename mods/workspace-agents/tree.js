// A pinned agent can appear twice in one render. Both rows use the same live descendants.
export function descendants(terminals) {
  const children = new Map(), rows = new Map();
  for (const t of terminals) {
    if (!t.parent || t.state !== "live") continue;
    if (!children.has(t.parent)) children.set(t.parent, []);
    children.get(t.parent).push(t);
  }
  return address => {
    if (!children.has(address)) return [];
    if (rows.has(address)) return rows.get(address);
    const result = [], seen = new Set([address]);
    function visit(id, lead) {
      const kids = children.get(id);
      kids?.forEach((t, i) => {
        if (seen.has(t.address)) return;
        seen.add(t.address);
        const last = i === kids.length - 1;
        result.push({ t, lines: [...lead, last ? "└" : "├"] });
        if (children.has(t.address)) visit(t.address, [...lead, last ? "" : "│"]);
      });
    }
    visit(address, []);
    rows.set(address, result);
    return result;
  };
}
