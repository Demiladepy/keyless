// Gateway state: the kill switch and what has been spent this session.
export const state = {
  killed: false,
  killedAt: undefined as string | undefined,
  spend: { "vault-wallet": 0, "budget-wallet": 0 } as Record<string, number>,
};

export class Killed extends Error {
  code = "killed";
  constructor() {
    super("Kill switch is on: Keyless refuses every payment and browser action");
  }
}

export function assertAlive() {
  if (state.killed) throw new Killed();
}
