// Write docs/USAGE.md from the event log: every paid call with its explorer link, and every Gauntlet result.
import { writeFileSync, mkdirSync } from "node:fs";
import { history } from "../lib/events.js";
import { txUrl } from "../lib/config.js";

const evs = history(100000);
const paid = evs.filter((e) => e.kind === "pay.ok");
const jobs = evs.filter((e) => e.kind === "job.done");
const gauntlet = evs.filter((e) => e.kind === "gauntlet.result");
const sum = (rail: string) => paid.filter((p) => p.rail === rail).reduce((a, p) => a + (p.amountUsd ?? 0), 0);

const md = [
  "# Usage (generated from data/events.jsonl)",
  "",
  `Jobs completed: ${jobs.length}. Paid calls: ${paid.length}. Agent Vault wallet: $${sum("vault-wallet").toFixed(4)}. Budget wallet: $${sum("budget-wallet").toFixed(4)}.`,
  "",
  "## Paid calls",
  "| When (UTC) | What | Rail | USD | Transaction |",
  "|---|---|---|---|---|",
  ...paid.map((p) => `| ${p.at.slice(0, 19).replace("T", " ")} | ${p.title.replace(/\|/g, "/")} | ${p.rail} | ${p.amountUsd ?? ""} | ${p.txHash ? `[${p.txHash.slice(0, 10)}…](${txUrl(p.txHash)})` : "n/a"} |`),
  "",
  "## Jobs",
  ...jobs.map((j) => `- ${j.at.slice(0, 19).replace("T", " ")}: ${j.title}`),
  "",
  "## Gauntlet results",
  "| When (UTC) | Result | Enforced by |",
  "|---|---|---|",
  ...gauntlet.map((g) => `| ${g.at.slice(0, 19).replace("T", " ")} | ${g.title.replace(/\|/g, "/")} | ${g.enforcedBy ?? ""} |`),
  "",
].join("\n");
mkdirSync("docs", { recursive: true });
writeFileSync("docs/USAGE.md", md);
console.log(`docs/USAGE.md: ${paid.length} paid calls, ${jobs.length} jobs, ${gauntlet.length} Gauntlet results`);
