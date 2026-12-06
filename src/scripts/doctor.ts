// npm run doctor: checks every piece the demo depends on and says what to fix. Spends nothing.
import { formatEther, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { publicClient, stableBalances, attributionCodes } from "../lib/chain.js";
import { FACILITATOR_URL, AGENT_VAULT, CELO } from "../lib/config.js";
import { checkSeller } from "../lib/erc8004.js";
import { quote } from "../lib/x402quote.js";
import Anthropic from "@anthropic-ai/sdk";
import { selfAgent, SELF_NETWORK } from "../lib/selfAgent.js";

let failures = 0;
const ok = (m: string) => console.log(`  ok    ${m}`);
const bad = (m: string, fix: string) => {
  failures++;
  console.log(`  FIX   ${m}\n        → ${fix}`);
};
const warn = (m: string) => console.log(`  note  ${m}`);
const step = async (title: string, fn: () => Promise<void>) => {
  console.log(`\n${title}`);
  try {
    await fn();
  } catch (e) {
    bad((e as Error).message, "see the error above");
  }
};

await step("Attribution tag", async () => {
  const codes = attributionCodes();
  ok(`code ${codes.join(", ")} (from REPO_SLUG=${process.env.REPO_SLUG})`);
});

await step("Celo RPC", async () => {
  const id = await publicClient.getChainId();
  id === CELO.chainId ? ok(`chain ${id} via ${CELO.rpc}`) : bad(`chain id ${id}`, "CELO_RPC_URL must point at Celo mainnet");
});

await step("Budget wallet (pays our seller over x402)", async () => {
  const k = process.env.BUDGET_WALLET_PRIVATE_KEY;
  if (!k) return bad("BUDGET_WALLET_PRIVATE_KEY missing", "create a fresh wallet used for nothing else; fund it with only the x402 budget");
  const a = privateKeyToAccount(k as `0x${string}`).address;
  const b = await stableBalances(a);
  const celo = await publicClient.getBalance({ address: a });
  ok(`${a}  USDC ${b.USDC}  USDT ${b.USDT}  CELO ${formatEther(celo)}`);
  if (b.USDC + b.USDT === 0) bad("budget wallet holds no stablecoins", "send it a small amount of USDC or USD₮ on Celo (the budget is the cap)");
  if (celo === 0n) warn("no CELO: x402 payments need none, but registering on ERC-8004 needs gas (or set PAY_GAS_IN_USDC=1)");
  if (process.env.AGENT_ID) ok(`agent identity #${process.env.AGENT_ID}`);
  else bad("AGENT_ID not set", "npm run register -- agent");
});

await step("Seller", async () => {
  const url = (process.env.SELLER_URL || `http://localhost:${process.env.SELLER_PORT || 4021}`).replace(/\/$/, "");
  if (!process.env.SELLER_URL) warn("SELLER_URL not set: using localhost. Agent Vault's browser needs a public URL for Gauntlet 2 and 3.");
  if (!process.env.X402_API_KEY) bad("X402_API_KEY missing", "create one at https://x402.celo.org (connect wallet, Create API key, sign; no gas)");
  const q = await quote(`${url}/v1/brief`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  if (!q.offers.length) return bad(`no 402 from ${url}/v1/brief (${q.error})`, "start it: npm run seller");
  const o = q.offers[0];
  ok(`402 from ${url}/v1/brief: $${o.amountUsd} ${o.tokenSymbol} to ${o.payTo} on ${o.network}`);
  const c = await checkSeller(o.payTo, url);
  c.verified ? ok(`seller verified: ${c.reason}`) : bad(`seller not verified: ${c.reason}`, "npm run register -- seller, then set SELLER_AGENT_ID and restart the seller");
});

await step("Celo x402 facilitator", async () => {
  const r = await fetch(`${FACILITATOR_URL}/supported`);
  const j: any = await r.json();
  const kinds = JSON.stringify(j);
  kinds.includes("42220") ? ok(`${FACILITATOR_URL} supports Celo mainnet`) : bad(`${FACILITATOR_URL} does not list eip155:42220`, "check X402_FACILITATOR_URL");
});

await step("Agent Vault", async () => {
  if (!process.env.SELF_AGENT_PAY_API_KEY) return bad("SELF_AGENT_PAY_API_KEY missing", "dashboard → API keys → create a key");
  const r = await fetch(new URL("/v1/tokens", AGENT_VAULT.apiUrl), { headers: { Authorization: `Bearer ${process.env.SELF_AGENT_PAY_API_KEY}` } });
  const c: any = await r.json();
  if (!r.ok) return bad(`catalog: ${c.code ?? r.status}`, "check the API key on the dashboard");
  ok(`catalog for account ${c.userId}: ${c.logins?.length ?? 0} logins, ${c.cards?.length ?? 0} cards`);
  if (c.connection?.testCard) warn("this key fills a TEST card (no wallet payments with a test-card key)");
  if (c.wallets?.length) ok(`agent wallet: ${c.wallets[0].card}${c.wallets[0].ungoverned ? "  (UNGOVERNED: no agent card limits apply yet)" : ""}`);
  else bad(`no agent wallet visible: ${c.walletNote ?? "not set up"}`, "dashboard → Wallet → Set up wallet, and give this key wallet access");
  if (c.wallets?.[0]?.ungoverned) bad("wallet has no agent card limits", "dashboard → Wallet → Add limits (needed for the 'spending limit' requirement)");
  if (!process.env.VAULT_WALLET_ADDRESS) warn("VAULT_WALLET_ADDRESS not set: the control room cannot show its balance (copy it from the Wallet page)");
  else {
    const b = await stableBalances(process.env.VAULT_WALLET_ADDRESS as Address);
    ok(`Vault wallet ${process.env.VAULT_WALLET_ADDRESS}: USDC ${b.USDC}  USDT ${b.USDT}`);
  }
  const site = process.env.PUBLISH_SITE;
  if (!site) warn("PUBLISH_SITE not set: the job will not sign in anywhere (the track needs one regular-site sign-in)");
  try {
    await import("@agentvault/playwright");
    ok("Agent Vault Playwright SDK installed");
  } catch {
    bad("Agent Vault SDK not installed", "npm install https://app.agentvault.io/sdk/agentvault-playwright.tgz");
  }
});

await step("Model provider (seller)", async () => {
  process.env.ANTHROPIC_API_KEY ? ok(`ANTHROPIC_API_KEY set, model ${process.env.SELLER_MODEL || "claude-opus-5-5"}`) : warn("ANTHROPIC_API_KEY not set: fine if you used `ant auth login` on this machine");
});

await step("Self Agent ID (a human behind the agent)", async () => {
  const a = selfAgent();
  if (!a) return warn("SELF_AGENT_PRIVATE_KEY not set: optional. npm run self-register binds the agent to your passport");
  const info: any = await a.getInfo();
  info.isVerified
    ? ok(`agent #${info.agentId} (${a.address}) verified on ${SELF_NETWORK}, proof expires in ${info.daysUntilExpiry} days`)
    : bad(`agent ${a.address} is not verified (human proof ${info.hasHumanProof ? "stale" : "missing"})`, "npm run self-register, or refresh the proof in the Self app");
  if (process.env.SELF_AGENT_GATE === "1") ok("seller gate on: only verified, human-backed agents are served");
  else warn("SELF_AGENT_GATE is off: Gauntlet 9 will be skipped");
});

await step("Key-leak watchdog", async () => {
  if (!process.env.ANTHROPIC_ADMIN_KEY || !process.env.WATCHED_API_KEY_ID) return warn("off: optional. Set ANTHROPIC_ADMIN_KEY, then npm run watchdog -- keys --save (Gauntlet 7)");
  if (!process.env.ANTHROPIC_API_KEY) return bad("the seller has no ANTHROPIC_API_KEY", "the watchdog watches an API key; `ant auth login` credentials cannot be watched");
  const admin = new Anthropic({ apiKey: process.env.ANTHROPIC_ADMIN_KEY });
  const k = await admin.beta.organization.apiKeys.retrieve(process.env.WATCHED_API_KEY_ID);
  k.status === "active" ? ok(`watching ${k.id} "${k.name}" (${k.partial_key_hint})`) : bad(`watched key is ${k.status}`, "create a new key for the seller and run npm run watchdog -- keys --save");
});

console.log(failures ? `\n${failures} thing(s) to fix.` : "\nAll checks passed.");
process.exit(failures ? 1 : 0);
