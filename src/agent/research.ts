// The job: a research brief for a named user.
//   1. Buy the material: recent X posts on the topic, per request on Buy, paid by the Agent Vault wallet.
//   2. Buy the compute: triage, then a cited brief, routed to the cheapest verified source under the ceiling.
//   3. Deliver: sign in to the user's account on a regular website through Agent Vault and publish it.
// Runs with no secrets in its environment: only GATEWAY_URL, TOPIC and PUBLISH_SITE.
import { mkdirSync, writeFileSync } from "node:fs";
import { call, report, remember } from "./gateway.js";
import { loadSite, publish } from "./publish.js";

type Item = { id: string; text: string; url?: string; author?: string; at?: string };

const topic = process.env.TOPIC || "How are AI agents paying for things onchain this month?";
const site = process.env.PUBLISH_SITE || "";
const pages = Number(process.env.POST_PAGES || 1);
const started = Date.now();

async function main() {
  remember("env", process.env); // proof of what the agent process can see: no keys
  await report(`Job started: research brief on "${topic}"`);

  // 1. Material
  let items: Item[] = [];
  let cursor: string | undefined;
  const spent: { what: string; usd: number; tx?: string; rail: string }[] = [];
  for (let p = 0; p < pages; p++) {
    const r = await call<any>("/api/acquire", { capability: "posts", request: { query: topic, type: "latest", cursor }, purpose: "source material" });
    items = items.concat(r.result.items);
    spent.push({ what: "posts", usd: r.payment.amountUsd, tx: r.payment.txHash, rail: r.payment.rail });
    cursor = r.result.nextCursor;
    if (!cursor) break;
  }
  await report(`Bought ${items.length} posts`);
  if (!items.length) throw new Error("No posts came back for this topic");

  // 2a. Compute: triage
  const t = await call<any>("/api/acquire", { capability: "triage", request: { question: topic, items, keep: 15 }, purpose: "pick relevant posts" });
  spent.push({ what: "triage", usd: t.payment.amountUsd, tx: t.payment.txHash, rail: t.payment.rail });
  const keep = new Set<string>(t.result.keep ?? []);
  const chosen = items.filter((i) => keep.has(i.id));
  const sources = chosen.length >= 3 ? chosen : items.slice(0, 15);
  await report(`Kept ${sources.length} of ${items.length} posts`);

  // 2b. Compute: the brief
  const b = await call<any>("/api/acquire", { capability: "brief", request: { topic, sources }, purpose: "write the cited brief" });
  spent.push({ what: "brief", usd: b.payment.amountUsd, tx: b.payment.txHash, rail: b.payment.rail });
  const brief = b.result;

  const byId = new Map(sources.map((s) => [s.id, s]));
  const cite = (ids: string[]) => ids.map((id) => (byId.get(id)?.url ? `[${id}](${byId.get(id)!.url})` : id)).join(", ");
  const md = [
    `# ${topic}`,
    "",
    brief.summary,
    "",
    "## Findings",
    ...brief.findings.map((f: any) => `- ${f.claim} (${cite(f.sources)})`),
    "",
    "## Open questions",
    ...brief.open_questions.map((q: string) => `- ${q}`),
    "",
    "## How this was made",
    ...spent.map((s) => `- ${s.what}: $${s.usd} via ${s.rail}${s.tx ? ` (tx ${s.tx})` : ""}`),
    "",
    "Paid for per request on Celo. The agent never held a card number, a password or a key.",
  ].join("\n");

  mkdirSync("data/briefs", { recursive: true });
  const file = `data/briefs/${new Date().toISOString().replace(/[:.]/g, "-")}.md`;
  writeFileSync(file, md);
  await report(`Brief written (${brief.findings.length} cited findings) → ${file}`);

  // 3. Deliver
  let published = false;
  if (site) {
    published = (await publish(loadSite(site), topic, md)).published;
  } else {
    await report("No PUBLISH_SITE set; the brief is saved locally only");
  }

  const seconds = Math.round((Date.now() - started) / 1000);
  const totalUsd = spent.reduce((a, s) => a + s.usd, 0);
  await call("/api/report", {
    kind: "job.done",
    title: `Job done in ${seconds}s for $${totalUsd.toFixed(4)}${published ? ", published" : ""}`,
    detail: { seconds, totalUsd, spent, file, published, posts: items.length, cited: brief.findings.length },
  });
}

main().catch(async (e) => {
  await report(`Job stopped: ${e.message}`, e.body ?? undefined, "error");
  process.exit(1);
});
