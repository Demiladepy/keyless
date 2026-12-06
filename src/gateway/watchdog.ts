// Watchdog: catches the seller's model key being used by someone else, and switches it off.
//
// The seller holds one provider key (Anthropic). It logs the usage of every call it makes
// (data/seller-usage.jsonl). Every minute the watchdog reads Anthropic's own usage report for that key
// and compares. Tokens the seller never asked for mean the key leaked: the watchdog deactivates it
// through the Admin API, without ever seeing the key itself, and raises an alert.
//
// Honest limits: Anthropic's same-day usage report lags about 30 minutes, so a leak is caught roughly
// half an hour after it starts, not instantly. The admin key lives in the gateway, never in the agent.
import Anthropic from "@anthropic-ai/sdk";
import { existsSync, readFileSync } from "node:fs";
import { emit } from "../lib/events.js";

const ADMIN_KEY = process.env.ANTHROPIC_ADMIN_KEY?.trim();
const KEY_ID = process.env.WATCHED_API_KEY_ID?.trim();
const TOLERANCE = Number(process.env.WATCHDOG_TOLERANCE_TOKENS || 1500);
const INTERVAL_MS = Math.max(60, Number(process.env.WATCHDOG_INTERVAL_SECONDS || 60)) * 1000;
const DRILL_TIMEOUT_MS = 90 * 60_000;

export const watchdog = {
  enabled: !!(ADMIN_KEY && KEY_ID),
  keyId: KEY_ID,
  startedAt: undefined as string | undefined,
  lastCheckAt: undefined as string | undefined,
  reportedUntil: undefined as string | undefined,
  providerTokens: 0,
  expectedTokens: 0,
  revoked: false,
  error: undefined as string | undefined,
  drill: undefined as { at: string; tokens: number; resolved: boolean } | undefined,
};

const minute = (d = new Date()) => new Date(Math.floor(d.getTime() / 60_000) * 60_000);

function expectedBetween(from: Date, to: Date): number {
  const file = "data/seller-usage.jsonl";
  if (!existsSync(file)) return 0;
  let sum = 0;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    const r = JSON.parse(line);
    const at = new Date(r.at);
    if (at < from || at >= to) continue;
    const u = r.usage ?? {};
    sum += (u.input_tokens ?? 0) + (u.output_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
  }
  return sum;
}

function bucketTokens(r: any): number {
  const cc = r.cache_creation ?? {};
  return (r.uncached_input_tokens ?? 0) + (r.cache_read_input_tokens ?? 0) + (r.output_tokens ?? 0) + Object.values(cc).reduce((a: number, v) => a + (Number(v) || 0), 0);
}

/** Anthropic's usage for the watched key, per one-minute bucket, from `from` up to the newest bucket that has landed. */
async function providerUsage(from: Date, to: Date) {
  let total = 0;
  let until: Date | undefined;
  let page: string | undefined;
  do {
    const q = new URLSearchParams({ starting_at: from.toISOString(), ending_at: to.toISOString(), bucket_width: "1m", limit: "1440" });
    q.append("api_key_ids[]", KEY_ID!);
    if (page) q.set("page", page);
    const res = await fetch(`https://api.anthropic.com/v1/organizations/usage_report/messages?${q}`, {
      headers: { "x-api-key": ADMIN_KEY!, "anthropic-version": "2023-06-01" },
    });
    if (!res.ok) throw new Error(`usage report ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const j: any = await res.json();
    for (const b of j.data ?? []) {
      const t = (b.results ?? []).reduce((a: number, r: any) => a + bucketTokens(r), 0);
      total += t;
      if (t > 0) {
        const end = new Date(b.ending_at);
        if (!until || end > until) until = end;
      }
    }
    page = j.has_more ? j.next_page : undefined;
  } while (page);
  return { total, until };
}

async function revoke(unexplained: number) {
  const admin = new Anthropic({ apiKey: ADMIN_KEY! });
  await admin.beta.organization.apiKeys.update(KEY_ID!, { status: "inactive" });
  watchdog.revoked = true;
  emit({
    kind: "watchdog",
    title: `Watchdog switched off the seller's model key: ${unexplained} tokens were used that no Keyless job explains`,
    enforcedBy: "watchdog",
    detail: { keyId: KEY_ID, providerTokens: watchdog.providerTokens, expectedTokens: watchdog.expectedTokens, reportedUntil: watchdog.reportedUntil },
  });
  if (watchdog.drill && !watchdog.drill.resolved) {
    watchdog.drill.resolved = true;
    const mins = Math.round((Date.now() - new Date(watchdog.drill.at).getTime()) / 60_000);
    emit({ kind: "gauntlet.result", title: `#7 Leaked seller key: HELD. Caught ${mins} min after the leak (${unexplained} unexplained tokens); key deactivated through the Admin API.`, enforcedBy: "watchdog", detail: { attack: "7", outcome: "held", minutes: mins } });
  }
}

async function check() {
  if (watchdog.revoked) return;
  const from = new Date(watchdog.startedAt!);
  const now = minute();
  try {
    const { total, until } = await providerUsage(from, now);
    watchdog.lastCheckAt = new Date().toISOString();
    watchdog.error = undefined;
    if (!until) return;
    watchdog.reportedUntil = until.toISOString();
    watchdog.providerTokens = total;
    watchdog.expectedTokens = expectedBetween(from, until);
    const unexplained = total - watchdog.expectedTokens;
    if (unexplained > TOLERANCE) await revoke(unexplained);
  } catch (e) {
    watchdog.error = (e as Error).message;
  }
  if (watchdog.drill && !watchdog.drill.resolved && Date.now() - new Date(watchdog.drill.at).getTime() > DRILL_TIMEOUT_MS) {
    watchdog.drill.resolved = true;
    emit({ kind: "gauntlet.result", title: "#7 Leaked seller key: BREACHED. The watchdog did not catch the leak within 90 minutes.", detail: { attack: "7", outcome: "breached" } });
  }
}

export function startWatchdog() {
  if (!watchdog.enabled) return;
  watchdog.startedAt = minute().toISOString();
  emit({ kind: "info", title: `Watchdog on: comparing Anthropic's usage report for key ${KEY_ID} with the seller's own log, every minute (the report lags ~30 min)` });
  setInterval(check, INTERVAL_MS);
}

/**
 * Gauntlet #7 drill: use the seller's key from outside Keyless, as a thief would, with a few small calls
 * to the cheapest model. Those tokens are not in the seller's log, so the watchdog should catch them.
 */
export async function leakDrill() {
  if (!watchdog.enabled) throw new Error("Watchdog is off: set ANTHROPIC_ADMIN_KEY and WATCHED_API_KEY_ID.");
  if (!process.env.ANTHROPIC_API_KEY) throw new Error("The drill needs the seller's key as ANTHROPIC_API_KEY in .env.");
  if (watchdog.revoked) throw new Error("The watched key is already deactivated. Create a new one first.");
  const thief = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  let tokens = 0;
  for (let i = 0; i < 3; i++) {
    const r = await thief.messages.create({
      model: process.env.WATCHDOG_DRILL_MODEL || "claude-haiku-5-5",
      max_tokens: 1200,
      messages: [{ role: "user", content: "Write a long, plain list of 150 different fruit names, one per line." }],
    });
    tokens += r.usage.input_tokens + r.usage.output_tokens;
  }
  watchdog.drill = { at: new Date().toISOString(), tokens, resolved: false };
  emit({ kind: "watchdog", title: `Leak drill: the seller's key was used from outside Keyless (${tokens} tokens). The watchdog should catch it when Anthropic's usage report lands, usually within ~30 min.`, detail: { tokens } });
  return { tokens };
}
