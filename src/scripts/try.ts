// For friends trying Keyless with THEIR OWN wallet and funds (never fund them first: it would not count).
//   $env:TRY_PRIVATE_KEY="0x..."   (PowerShell; their own wallet on Celo, holding a little USDC or USD₮)
//   npm run try -- "Your research question" notes.txt
// notes.txt: the material to brief on, paragraphs separated by a blank line (each becomes a cited source).
// Pays the public Keyless seller over x402 (Celo's facilitator) and prints the brief and the transaction.
import { readFileSync, existsSync } from "node:fs";
import { wrapFetchWithPayment, x402Client, decodePaymentResponseHeader } from "@x402/fetch";
import { ExactEvmScheme } from "@x402/evm/exact/client";
import { privateKeyToAccount } from "viem/accounts";
import type { Hex } from "viem";
import { CELO, TOKENS, txUrl } from "../lib/config.js";

const SELLER = (process.env.TRY_SELLER_URL || process.env.SELLER_URL || "").replace(/\/$/, "");
const pk = process.env.TRY_PRIVATE_KEY as Hex | undefined;
const [topic, notesFile] = process.argv.slice(2);
const MAX_USD = 0.1;

if (!pk || !topic || !notesFile || !SELLER) {
  console.log('usage: set TRY_PRIVATE_KEY (your own wallet) and TRY_SELLER_URL, then: npm run try -- "question" notes.txt');
  process.exit(1);
}
if (!existsSync(notesFile)) {
  console.log(`No file at ${notesFile}`);
  process.exit(1);
}
const sources = readFileSync(notesFile, "utf8")
  .split(/\n\s*\n/)
  .map((t) => t.trim())
  .filter(Boolean)
  .slice(0, 60)
  .map((text, i) => ({ id: `n${i + 1}`, text: text.slice(0, 2000) }));
if (!sources.length) {
  console.log("The notes file is empty.");
  process.exit(1);
}

const account = privateKeyToAccount(pk);
const client = new x402Client().register(CELO.caip2, new ExactEvmScheme(account)).setSpendControls({
  maxAmountPerPayment: `$${MAX_USD}`,
  allowedAssets: [
    { network: CELO.caip2, asset: TOKENS.USDC.address, maxAmountPerPayment: String(MAX_USD * 1e6) },
    { network: CELO.caip2, asset: TOKENS.USDT.address, maxAmountPerPayment: String(MAX_USD * 1e6) },
  ],
});
const fetchPaid = wrapFetchWithPayment(fetch, client);

console.log(`Paying ${SELLER}/v1/brief from ${account.address} (at most $${MAX_USD})…`);
const res = await fetchPaid(`${SELLER}/v1/brief`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ topic, sources }) });
const header = res.headers.get("payment-response");
const settlement = header ? decodePaymentResponseHeader(header) : undefined;
if (!res.ok) {
  console.log(`Seller answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
  process.exit(1);
}
const brief: any = await res.json();
console.log(`\n# ${topic}\n\n${brief.summary}\n`);
for (const f of brief.findings ?? []) console.log(`- ${f.claim} [${(f.sources ?? []).join(", ")}]`);
if (brief.open_questions?.length) console.log(`\nOpen questions:\n${brief.open_questions.map((q: string) => `- ${q}`).join("\n")}`);
console.log(`\nPaid over x402 on Celo: ${settlement?.transaction ? txUrl(settlement.transaction) : "(no settlement header returned)"}`);
