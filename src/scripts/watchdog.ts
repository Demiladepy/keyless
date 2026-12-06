// npm run watchdog -- keys [--save]
// Lists the organization's API keys (names and redacted hints only) and points out the one that matches
// the seller's ANTHROPIC_API_KEY, so you can set WATCHED_API_KEY_ID without copying keys around.
// --save writes that id into .env. Needs ANTHROPIC_ADMIN_KEY (an Admin API key, sk-ant-admin...).
import "dotenv/config";
import Anthropic from "@anthropic-ai/sdk";
import { envFileSet } from "../lib/envfile.js";

const [cmd, flag] = process.argv.slice(2);
const admin = process.env.ANTHROPIC_ADMIN_KEY?.trim();
if (cmd !== "keys") {
  console.log("usage: npm run watchdog -- keys [--save]");
  process.exit(1);
}
if (!admin) {
  console.log("Set ANTHROPIC_ADMIN_KEY in .env first (Console → Settings → Admin keys; org admins only).");
  process.exit(1);
}

const mine = process.env.ANTHROPIC_API_KEY?.trim();
// A hint looks like "sk-ant-api03-R2D...igAA": compare its two visible ends with the seller's key.
const matches = (hint: string | null) => {
  if (!hint || !mine) return false;
  const [head, tail] = hint.split("...");
  return !!head && !!tail && mine.startsWith(head) && mine.endsWith(tail);
};

const client = new Anthropic({ apiKey: admin });
let match: string | undefined;
for await (const k of client.beta.organization.apiKeys.list()) {
  const hit = matches(k.partial_key_hint);
  if (hit && k.status === "active") match = k.id;
  console.log(`${hit ? "→" : " "} ${k.id}  ${k.status.padEnd(8)} ${k.name}  (${k.partial_key_hint ?? "no hint"})`);
}
if (!mine) console.log("\nANTHROPIC_API_KEY is not set, so no key can be matched.");
else if (!match) console.log("\nNo active key matches ANTHROPIC_API_KEY. Copy the right id into WATCHED_API_KEY_ID by hand.");
else if (flag === "--save") {
  envFileSet({ WATCHED_API_KEY_ID: match });
  console.log(`\nSaved WATCHED_API_KEY_ID=${match} to .env. Restart the gateway to start the watchdog.`);
} else console.log(`\nThe seller's key is ${match}. Run again with --save to put it in .env.`);
