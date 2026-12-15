// A screen opens independently of the current space's docked panel.
export const screens = [
  { id: "overview", title: "Raven's Rest", mod: "ravens-rest", button: "foot",
    icon: "mods/shepherd-quota/icons/raven.svg" },
  { id: "swarm", title: "Agent Swarm", mod: "maestro", button: "toolbar",
    icon: "mods/shepherd-tabs/swarm.svg", installHint: true },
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
    } else if (screen.installHint) {
      host.notify({ title: screen.title, body: `Install the ${screen.mod} mod to open this screen.`, level: "info" });
    }
  } catch (error) {
    host.notify({ title: screen.title, body: String(error), level: "error" });
  }
}
