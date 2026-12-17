// Standalone example: reads Shepherd labels and app feeds without mounting any Shepherd view.
import * as labels from "../core/protocol.js";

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
