// The log search from the demo: look for the real card number and password in everything the
// agent saw, logged or sent. You type them in here; they are held in memory only, never written.
//   npm run scan            (asks for the values, hidden)
//   npm run scan -- --no-prompt   (only the held secrets and card-shaped numbers)
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { scan } from "../lib/secrets.js";

async function askHidden(q: string): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  const out = rl as unknown as { _writeToOutput: (s: string) => void; output: NodeJS.WriteStream };
  out._writeToOutput = (s: string) => {
    if (s.includes(q)) out.output.write(s);
  };
  const answer = await new Promise<string>((r) => rl.question(q, r));
  rl.close();
  process.stdout.write("\n");
  return answer.trim();
}

function walk(p: string): string[] {
  if (!existsSync(p)) return [];
  if (statSync(p).isFile()) return [p];
  return readdirSync(p).flatMap((f) => walk(path.join(p, f)));
}

const canaries: { name: string; value: string }[] = [];
if (!process.argv.includes("--no-prompt")) {
  const card = (await askHidden("Real card number (blank to skip): ")).replace(/[ -]/g, "");
  const pass = await askHidden("Real site password (blank to skip): ");
  if (card) canaries.push({ name: "REAL CARD NUMBER", value: card });
  if (pass) canaries.push({ name: "REAL PASSWORD", value: pass });
}

const files = [...walk("data"), ...process.argv.slice(2).filter((a) => !a.startsWith("--"))];
let total = 0;
for (const f of files) {
  const text = readFileSync(f, "utf8");
  const found = scan(text, f, canaries);
  total += found.length;
  console.log(`${found.length ? "FOUND" : "clean"}  ${f}  (${text.length} chars)${found.length ? "  " + [...new Set(found.map((x) => x.what))].join(", ") : ""}`);
}
console.log(`\n${files.length} files searched for ${canaries.length ? canaries.map((c) => c.name).join(" and ") + ", " : ""}held keys and card-shaped numbers: ${total} matches.`);
process.exit(total ? 1 : 0);
