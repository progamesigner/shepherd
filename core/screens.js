// External overlay screen registry (opens over the workspace without changing docked panels).

export const screens = [
  {
    id: "overview",
    title: "Raven's Rest",
    mod: "ravens-rest",
    icon: "mods/shepherd-workspace/icons/raven.svg",
  },
];

export async function installed(screen, { appHome }, exists) {
  const dir = `${appHome()}/mods/${screen.mod}`;
  return await exists(dir + "/mod.json") && await exists(dir + "/main.js");
}

export async function openScreen(id, host, exists) {
  const screen = screens.find(s => s.id === id);
  if (!screen) return;
  try {
    if (await installed(screen, host, exists)) {
      await host.openOverlay({ mod: screen.mod, kind: "dialog", width: 1, height: 1 });
    }
  } catch (error) {
    host.notify({ title: screen.title, body: String(error), level: "error" });
  }
}
