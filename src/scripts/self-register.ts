// npm run self-register
// Registers Keyless's agent on Self Agent ID (Celo mainnet): you scan a QR code with the Self app and your
// passport, which binds a fresh agent key to proof that a real human stands behind it. Nothing about the
// passport is disclosed beyond that. The agent key is written straight into .env, never printed.
//   npm run self-register              register (or resume if SELF_AGENT_PRIVATE_KEY is set: shows status)
import "dotenv/config";
import { requestRegistration } from "@selfxyz/agent-sdk";
import { envFileExists, envFileGet, envFileSet } from "../lib/envfile.js";
import { SELF_NETWORK, selfAgent } from "../lib/selfAgent.js";

if (!envFileExists()) {
  console.log("No .env here. Run this from the keyless folder.");
  process.exit(1);
}

if (envFileGet("SELF_AGENT_PRIVATE_KEY")) {
  process.env.SELF_AGENT_PRIVATE_KEY = envFileGet("SELF_AGENT_PRIVATE_KEY");
  const info: any = await selfAgent()!.getInfo();
  console.log(`Self agent already set up: #${info.agentId}  verified=${info.isVerified}  proof fresh=${info.isProofFresh}  expires in ${info.daysUntilExpiry} days`);
  process.exit(0);
}

const session = await requestRegistration({ mode: "wallet-free", network: SELF_NETWORK, disclosures: {} });
console.log(`\nRegistering a Keyless agent on Self Agent ID (${SELF_NETWORK}).`);
console.log(`Agent address: ${session.agentAddress}\n`);
console.log("1. Open this QR code on your computer screen:");
console.log(`   ${session.scanUrl}`);
console.log("2. Scan it with the Self app on your phone and follow the passport steps.");
console.log(`   (On the phone itself you can open: ${session.deepLink})`);
for (const line of session.humanInstructions ?? []) console.log(`   · ${line}`);
console.log(`\nWaiting for the proof (session expires ${session.expiresAt})…`);

const { agentId } = await session.waitForCompletion({ timeoutMs: 30 * 60_000 });
const key = await session.exportKey();
envFileSet({ SELF_AGENT_PRIVATE_KEY: key, SELF_AGENT_ID: String(agentId) });
console.log(`\nDone. Self agent #${agentId} (${session.agentAddress}) is human-backed.`);
console.log("Saved to .env as SELF_AGENT_PRIVATE_KEY and SELF_AGENT_ID. Back up .env privately.");
console.log("To serve only human-backed agents on your seller, set SELF_AGENT_GATE=1 and restart it.");
