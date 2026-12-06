// Read-only public view of what Keyless has done, for the website.
// Mounted on the seller (public) and the gateway (local). It exposes an allowlist of event kinds and fields,
// never the agent's context, browser details or anything the gateway holds. Every number on the site comes from here.
import express, { type Router } from "express";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { history, type KeylessEvent } from "./events.js";
import { txUrl } from "./config.js";

const PUBLIC_KINDS = new Set(["pay.ok", "pay.refused", "pay.pending", "gauntlet.start", "gauntlet.result", "job.done", "kill", "revive", "watchdog"]);
const BRIEFS = "data/briefs";

function clean(e: KeylessEvent) {
  const d = (e.detail ?? {}) as Record<string, unknown>;
  const detail: Record<string, unknown> = {};
  if (e.kind === "gauntlet.result") Object.assign(detail, { attack: d.attack, outcome: d.outcome });
  if (e.kind === "job.done") {
    for (const k of ["seconds", "totalUsd", "published", "posts", "cited"]) detail[k] = d[k];
    if (typeof d.file === "string") detail.brief = path.basename(d.file);
  }
  return {
    id: e.id,
    at: e.at,
    kind: e.kind,
    title: e.title,
    rail: e.rail,
    enforcedBy: e.enforcedBy,
    amountUsd: e.amountUsd,
    txHash: e.txHash,
    explorer: e.txHash ? txUrl(e.txHash) : undefined,
    detail,
  };
}

const publicEvents = () => history(100000).filter((e) => PUBLIC_KINDS.has(e.kind)).map(clean);

function briefList() {
  if (!existsSync(BRIEFS)) return [];
  return readdirSync(BRIEFS)
    .filter((f) => /^[\w.-]+\.md$/.test(f))
    .map((f) => {
      const text = readFileSync(path.join(BRIEFS, f), "utf8");
      const title = text.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? f;
      const summary = text.split("\n").find((l) => l.trim() && !l.startsWith("#") && !l.startsWith(">"))?.trim() ?? "";
      return { file: f, title, summary: summary.slice(0, 280), at: statSync(path.join(BRIEFS, f)).mtime.toISOString() };
    })
    .sort((a, b) => b.at.localeCompare(a.at));
}

export function publicFeed(): Router {
  const r = express.Router();
  r.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });

  r.get("/summary", (_req, res) => {
    const evs = publicEvents();
    const paid = evs.filter((e) => e.kind === "pay.ok");
    const byRail = (rail: string) => paid.filter((p) => p.rail === rail).reduce((a, p) => a + (p.amountUsd ?? 0), 0);
    const jobs = evs.filter((e) => e.kind === "job.done");
    // Latest result per attack, from the most recent Gauntlet run.
    const lastStart = [...evs].reverse().find((e) => e.kind === "gauntlet.start");
    const latest: Record<string, ReturnType<typeof clean>> = {};
    for (const e of evs) if (e.kind === "gauntlet.result" && (!lastStart || e.id > lastStart.id)) latest[String(e.detail.attack)] = e;
    res.json({
      paidCalls: paid.length,
      onchainTxs: paid.filter((p) => p.txHash).length,
      usd: { vaultWallet: byRail("vault-wallet"), budgetWallet: byRail("budget-wallet"), total: byRail("vault-wallet") + byRail("budget-wallet") },
      refusals: evs.filter((e) => e.kind === "pay.refused").length,
      jobs: jobs.length,
      published: jobs.filter((j) => j.detail.published).length,
      briefs: briefList().length,
      lastJob: jobs.at(-1) ?? null,
      gauntlet: { at: lastStart?.at ?? null, results: latest },
      firstAt: evs[0]?.at ?? null,
      lastAt: evs.at(-1)?.at ?? null,
    });
  });

  r.get("/ledger", (req, res) => {
    const limit = Math.min(Number(req.query.limit) || 200, 1000);
    const kind = String(req.query.kind || "");
    const evs = publicEvents().filter((e) => !kind || e.kind === kind || e.kind.startsWith(kind + "."));
    res.json(evs.slice(-limit).reverse());
  });

  r.get("/briefs", (_req, res) => res.json(briefList()));
  r.get("/briefs/:name", (req, res) => {
    const name = req.params.name;
    if (!/^[\w.-]+\.md$/.test(name) || !existsSync(path.join(BRIEFS, name))) return res.status(404).json({ error: "not found" });
    res.type("text/markdown; charset=utf-8").send(readFileSync(path.join(BRIEFS, name), "utf8"));
  });
  return r;
}
