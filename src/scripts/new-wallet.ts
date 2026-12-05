// npm run new-wallet -- budget|seller|rogue
// Creates a fresh wallet and writes it straight into .env, so the private key is never copied or pasted.
// Prints only the public address. Refuses to overwrite a key that is already set.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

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
if (!existsSync(".env")) {
  console.log("No .env here. Run this from the keyless folder after: Copy-Item .env.example .env");
  process.exit(1);
}

let env = readFileSync(".env", "utf8");
const current = (k: string) => env.match(new RegExp(`^${k}=([^\\s#]*)`, "m"))?.[1] ?? "";
const target = p.key ?? p.address!;
if (current(target)) {
  console.log(`${target} is already set in .env. Not overwriting it.`);
  process.exit(1);
}
const set = (k: string, v: string) => {
  const re = new RegExp(`^${k}=.*$`, "m");
  env = re.test(env) ? env.replace(re, `${k}=${v}`) : env.trimEnd() + `\n${k}=${v}\n`;
};

const pk = generatePrivateKey();
const address = privateKeyToAccount(pk).address;
if (p.key) set(p.key, pk);
if (p.address) set(p.address, address);
writeFileSync(".env", env);

console.log(`New ${kind} wallet: ${address}`);
console.log(`  saved to .env as ${[p.key, p.address].filter(Boolean).join(" and ")}`);
console.log(`  ${p.why}`);
console.log(`  explorer: https://celoscan.io/address/${address}`);
if (p.key) console.log("  Back up .env somewhere private: it is the only copy of this key.");
