// npm run new-wallet -- budget|seller|rogue
// Creates a fresh wallet and writes it straight into .env, so the private key is never copied or pasted.
// Prints only the public address. Refuses to overwrite a key that is already set.
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { envFileExists, envFileGet, envFileSet } from "../lib/envfile.js";

const kind = process.argv[2];
const plan: Record<string, { key?: string; address?: string; why: string }> = {
  budget: { key: "BUDGET_WALLET_PRIVATE_KEY", why: "pays x402 sellers; fund it with ~$1 USDC on Celo (+ ~0.1 CELO for registration gas)" },
  seller: { key: "SELLER_PRIVATE_KEY", address: "SELLER_PAYTO", why: "receives your seller's x402 payments and owns its ERC-8004 identity; needs ~0.1 CELO for registration gas" },
  rogue: { address: "ROGUE_PAYTO", why: "Gauntlet #6 payee with no identity. Never fund it; its key is thrown away" },
};
const p = plan[kind];
if (!p) {
  console.log("usage: npm run new-wallet -- budget|seller|rogue");
  process.exit(1);
}
if (!envFileExists()) {
  console.log("No .env here. Run this from the keyless folder after: Copy-Item .env.example .env");
  process.exit(1);
}
const target = p.key ?? p.address!;
if (envFileGet(target)) {
  console.log(`${target} is already set in .env. Not overwriting it.`);
  process.exit(1);
}

const pk = generatePrivateKey();
const address = privateKeyToAccount(pk).address;
envFileSet({ ...(p.key ? { [p.key]: pk } : {}), ...(p.address ? { [p.address]: address } : {}) });

console.log(`New ${kind} wallet: ${address}`);
console.log(`  saved to .env as ${[p.key, p.address].filter(Boolean).join(" and ")}`);
console.log(`  ${p.why}`);
console.log(`  explorer: https://celoscan.io/address/${address}`);
if (p.key) console.log("  Back up .env somewhere private: it is the only copy of this key.");
