// Right-panel registry helper: panel order comes from the layout stack.

export function panelItems(body, panels) {
  return (body?.children ?? []).map(({ id }) => ({
    id,
    title: panels?.[id]?.title ?? id.charAt(0).toUpperCase() + id.slice(1),
    icon: panels?.[id]?.icon ?? "mods/workspace-chrome/monitor.svg",
  }));
}
