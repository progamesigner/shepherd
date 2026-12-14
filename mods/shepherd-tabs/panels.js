// The stack owns panel order. A layout may supply toolbar metadata for extra blocks.
export function panelItems(body, panels) {
  return (body?.children ?? []).map(({ id }) => ({
    id,
    title: panels?.[id]?.title ?? id.charAt(0).toUpperCase() + id.slice(1),
    icon: panels?.[id]?.icon ?? "mods/workspace-chrome/monitor.svg",
  }));
}
