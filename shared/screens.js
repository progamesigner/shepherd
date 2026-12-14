// A screen opens independently of the current space's docked panel.
export const screens = [
  { id: "overview", title: "Raven's Rest", mod: "ravens-rest", fallback: "shepherd-overview" },
  { id: "swarm", title: "Agent Swarm", mod: "maestro", icon: "mods/shepherd-tabs/swarm.svg" },
];

export async function openScreen(id, { appHome, openOverlay, run, notify }, exists) {
  const screen = screens.find(s => s.id === id);
  if (!screen) return;
  const dir = `${appHome()}/mods/${screen.mod}`;
  try {
    if (await exists(dir + "/mod.json") && await exists(dir + "/main.js")) {
      await openOverlay({ mod: screen.mod, kind: "dialog", width: 1, height: 1 });
      return;
    }
  } catch (error) {
    notify({ title: screen.title, body: String(error), level: "error" });
    if (!screen.fallback) return;
  }
  if (screen.fallback) run("mod.open", { name: screen.fallback });
  else notify({ title: screen.title, body: `Install the ${screen.mod} mod to open this screen.`, level: "info" });
}
