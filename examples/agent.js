// Copy data.js into your mod. Pass any compatible source to use a different backend.
import * as labels from "./data.js";

export function agentCard(terminal, space, shared, source = labels) {
  const session = source.session(terminal);
  const account = source.accountFor(source.accounts(shared), terminal.address);
  return {
    id: terminal.address,
    name: terminal.name || terminal.title || terminal.address,
    state: terminal.status?.state ?? terminal.status,
    model: session?.model ?? terminal.program?.name,
    context: session?.ctx,
    usage: account?.windows,
    git: source.spaceGit(shared, space?.id),
  };
}
