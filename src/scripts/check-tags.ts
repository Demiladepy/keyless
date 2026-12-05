// Check that transactions carry our attribution tag.  npm run check-tags -- 0xhash 0xhash ...
import type { Hex } from "viem";
import { checkTag, attributionCodes } from "../lib/chain.js";

const hashes = process.argv.slice(2) as Hex[];
console.log(`expected code(s): ${attributionCodes().join(", ")}`);
let bad = 0;
for (const h of hashes) {
  const t = await checkTag(h);
  if (!t.ok) bad++;
  console.log(`${h}  ${t.ok ? "TAGGED" : "NOT TAGGED"}  ${JSON.stringify(t.decoded?.codes ?? null)}`);
}
process.exit(bad ? 1 : 0);
