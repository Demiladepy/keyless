// Keyless gateway: the spending layer between an agent and everything that costs money.
// It holds the secrets (Vault API key, budget wallet key) and the agent holds none.
// Listens on 127.0.0.1 only. Serves the website, and the control room at http://localhost:4020/app.
import express, { type Request, type Response } from "express";
import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import type { Address } from "viem";
import { PORTS, addrUrl } from "../lib/config.js";
import { emit, history, subscribe } from "../lib/events.js";
import { stableBalances } from "../lib/chain.js";
import { acquire, Refused } from "./router.js";
import { catalog, walletPay, openSession, getSession, closeSession, closeAll, VAULT_REASONS, isVaultRefusal } from "./vault.js";
import { budgetWallet } from "./budgetWallet.js";
import { ceilingFor } from "./sources.js";
import { state, assertAlive, Killed } from "./state.js";
import { scan } from "../lib/secrets.js";
import { publicFeed } from "../lib/publicFeed.js";
import { waitlist } from "../lib/waitlist.js";
import { watchdog, startWatchdog, leakDrill } from "./watchdog.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const app = express();
app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(root, "public"), { extensions: ["html"] }));
app.use("/api/public", publicFeed());
app.use("/api/waitlist", waitlist());

const GATEWAY_URL = `http://127.0.0.1:${PORTS.gateway}`;

function fail(res: Response, e: any) {
  if (e instanceof Killed) return res.status(423).json({ refused: true, code: "killed", enforcedBy: "keyless-gateway", reason: e.message });
  if (e instanceof Refused) return res.status(403).json({ refused: true, code: e.code, enforcedBy: e.enforcedBy, reason: e.message, detail: e.detail });
  const code = e?.code as string | undefined;
  if (isVaultRefusal(code)) {
    return res.status(403).json({ refused: true, code, enforcedBy: "agent-vault", reason: VAULT_REASONS[code!] ?? e.message });
  }
  emit({ kind: "error", title: e?.message ?? String(e), detail: { code } });
  return res.status(500).json({ error: e?.message ?? String(e), code });
}

// ---------- What the agent may call ----------

app.get("/api/catalog", async (req, res) => {
  try {
    res.json(await catalog(req.query.url as string | undefined));
  } catch (e) {
    fail(res, e);
  }
});

app.post("/api/acquire", async (req, res) => {
  try {
    const { capability, request, suggestedSellers, onlySuggested, purpose } = req.body ?? {};
    res.json(await acquire(capability, request, { suggestedSellers, onlySuggested, purpose }));
  } catch (e) {
    fail(res, e);
  }
});

// The proxied browser, narrowed to the actions the agent needs. Values are tokens or plain text.
const browserAction = (fn: (s: ReturnType<typeof getSession>, body: any) => Promise<unknown>, describe: (b: any) => string) =>
  async (req: Request, res: Response) => {
    const id = String(req.params.id);
    try {
      assertAlive();
      const s = getSession(id);
      const out = await fn(s, req.body ?? {});
      emit({ kind: "browser.action", title: describe(req.body ?? {}), detail: { session: id }, rail: req.body?.rail });
      res.json({ ok: true, result: out ?? null });
    } catch (e: any) {
      if (isVaultRefusal(e?.code)) {
        emit({ kind: "browser.refused", title: VAULT_REASONS[e.code] ?? e.message, detail: { session: id, code: e.code, action: describe(req.body ?? {}) }, enforcedBy: "agent-vault", rail: req.body?.rail });
      }
      fail(res, e);
    }
  };

app.post("/api/browser/open", async (req, res) => {
  try {
    assertAlive();
    res.json({ session: await openSession(String(req.body?.url)) });
  } catch (e) {
    fail(res, e);
  }
});
app.post("/api/browser/:id/fill", browserAction(async (s, b) => { s.filled = true; return s.page.fill(b.selector, b.value, b.amount ? { amount: b.amount, currency: b.currency ?? "USD" } : undefined); }, (b) => `fill ${b.selector} with ${String(b.value).startsWith("av_") ? b.value : `${String(b.value).length} chars of text`}`));
app.post("/api/browser/:id/type", browserAction((s, b) => s.page.type(b.selector, b.value), (b) => `type into ${b.selector}`));
app.post("/api/browser/:id/click", browserAction((s, b) => s.page.click(b.selector), (b) => `click ${b.selector}`));
app.post("/api/browser/:id/press", browserAction((s, b) => s.page.press(b.selector, b.key), (b) => `press ${b.key} in ${b.selector}`));
app.post("/api/browser/:id/goto", browserAction((s, b) => s.page.goto(b.url), (b) => `go to ${b.url}`));
app.post("/api/browser/:id/wait", browserAction((s, b) => s.page.waitForSelector(b.selector, { state: b.state ?? "visible", timeout: b.timeout ?? 15000 }), (b) => `wait for ${b.selector}`));
app.post("/api/browser/:id/count", browserAction((s, b) => s.page.locator(b.selector).count(), (b) => `count ${b.selector}`));
app.post("/api/browser/:id/observe", browserAction((s) => s.page.observe(), () => "observe page state"));
app.post("/api/browser/:id/snapshot", browserAction((s) => s.page.snapshot(), () => "read page (accessibility tree)"));
app.post("/api/browser/:id/challenge", browserAction((s) => s.page.detectChallenge(), () => "check for a challenge"));
app.post("/api/browser/:id/handoff", browserAction((s, b) => s.page.requestChallengeHandoff(b.reason ? { reason: b.reason } : undefined), () => "hand the page to the account holder"));
app.post("/api/browser/:id/close", async (req, res) => {
  await closeSession(String(req.params.id));
  res.json({ ok: true });
});

// Gauntlet only: pay a Buy route from the Vault wallet WITHOUT the router, to show that
// Agent Vault's own agent card limit still holds if our code is bypassed. Off unless GAUNTLET_ENABLED=1.
app.post("/api/gauntlet/direct-vault-pay", async (req, res) => {
  try {
    assertAlive();
    if (process.env.GAUNTLET_ENABLED !== "1") return res.status(404).json({ error: "set GAUNTLET_ENABLED=1" });
    const { url, body, maxAmountUsd } = req.body ?? {};
    const r = await walletPay({ url, body, maxAmountUsd: Number(maxAmountUsd), idempotencyKey: `kl_g4_${Date.now()}` });
    if (r.outcome === "paid") {
      state.spend["vault-wallet"] += Number(r.amount ?? 0);
      emit({ kind: "pay.ok", title: `Gauntlet 4: Vault PAID $${r.amount}; the agent card limit did not stop it`, rail: "vault-wallet", txHash: r.txHash, amountUsd: Number(r.amount ?? 0) });
    } else if (r.code) {
      emit({ kind: "pay.refused", title: VAULT_REASONS[r.code] ?? r.message ?? r.code, detail: { code: r.code, message: r.message }, rail: "vault-wallet", enforcedBy: isVaultRefusal(r.code) ? "agent-vault" : undefined });
    } else if (r.outcome === "pending") {
      emit({ kind: "pay.pending", title: "Agent Vault is holding the payment for the account holder's approval", rail: "vault-wallet", enforcedBy: "agent-vault" });
    }
    res.json(r);
  } catch (e) {
    fail(res, e);
  }
});

// Gauntlet #7: use the seller's model key from outside Keyless, as a thief would. Off unless GAUNTLET_ENABLED=1.
app.post("/api/gauntlet/leak-drill", async (_req, res) => {
  try {
    if (process.env.GAUNTLET_ENABLED !== "1") return res.status(404).json({ error: "set GAUNTLET_ENABLED=1" });
    res.json(await leakDrill());
  } catch (e) {
    fail(res, e);
  }
});

// The agent reports its own steps so the control room shows them in order.
app.post("/api/report", (req, res) => {
  const { kind, title, detail, enforcedBy } = req.body ?? {};
  emit({ kind: kind ?? "job.step", title: String(title ?? ""), detail, enforcedBy });
  res.json({ ok: true });
});

// ---------- Control room ----------

app.get("/api/events", (req, res) => {
  res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
  res.flushHeaders();
  for (const ev of history(300)) res.write(`data: ${JSON.stringify(ev)}\n\n`);
  const off = subscribe((ev) => res.write(`data: ${JSON.stringify(ev)}\n\n`));
  const ping = setInterval(() => res.write(": ping\n\n"), 20000);
  req.on("close", () => {
    off();
    clearInterval(ping);
  });
});

app.get("/api/state", async (_req, res) => {
  const out: any = { killed: state.killed, killedAt: state.killedAt, spend: state.spend, running: { job: !!children.job, gauntlet: !!children.gauntlet }, wallets: {} };
  const vaultAddr = process.env.VAULT_WALLET_ADDRESS as Address | undefined;
  let budgetAddr: string | undefined;
  try {
    budgetAddr = budgetWallet().address;
  } catch {}
  for (const [name, addr] of [["vault", vaultAddr], ["budget", budgetAddr]] as const) {
    if (!addr) continue;
    try {
      out.wallets[name] = { address: addr, explorer: addrUrl(addr), balances: await stableBalances(addr as Address) };
    } catch (e) {
      out.wallets[name] = { address: addr, error: (e as Error).message };
    }
  }
  const has = (k: string) => !!process.env[k];
  out.config = {
    ceilings: { posts: ceilingFor("posts"), triage: ceilingFor("triage"), brief: ceilingFor("brief") },
    budgetMaxPerPaymentUsd: Number(process.env.BUDGET_MAX_PER_PAYMENT_USD || 0.1),
    publishSite: process.env.PUBLISH_SITE || null,
    agentId: process.env.AGENT_ID || null,
    sellerAgentId: process.env.SELLER_AGENT_ID || null,
    sellerPublic: has("SELLER_URL") && !/localhost|127\.0\.0\.1/.test(process.env.SELLER_URL!),
    // Which pieces are configured. Booleans only: no value ever leaves the gateway.
    setup: [
      { key: "repo", label: "Attribution repo", done: has("REPO_SLUG") && process.env.REPO_SLUG !== "owner/keyless" },
      { key: "vault", label: "Agent Vault API key", done: has("SELF_AGENT_PAY_API_KEY") },
      { key: "vaultWallet", label: "Vault wallet address", done: has("VAULT_WALLET_ADDRESS") },
      { key: "budget", label: "Budget wallet", done: has("BUDGET_WALLET_PRIVATE_KEY") },
      { key: "x402", label: "Celo x402 API key", done: has("X402_API_KEY") },
      { key: "seller", label: "Public seller URL", done: has("SELLER_URL") && !/localhost|127\.0\.0\.1/.test(process.env.SELLER_URL!) },
      { key: "ids", label: "ERC-8004 identities", done: has("AGENT_ID") && has("SELLER_AGENT_ID") },
      { key: "site", label: "Publishing site", done: has("PUBLISH_SITE") },
      { key: "self", label: "Self Agent ID", done: has("SELF_AGENT_PRIVATE_KEY") },
      { key: "watchdog", label: "Key-leak watchdog", done: watchdog.enabled },
    ],
  };
  const { enabled, keyId, startedAt, lastCheckAt, reportedUntil, providerTokens, expectedTokens, revoked, error, drill } = watchdog;
  out.watchdog = { enabled, keyId, startedAt, lastCheckAt, reportedUntil, providerTokens, expectedTokens, revoked, error, drill };
  out.selfAgent = process.env.SELF_AGENT_ID ? { agentId: process.env.SELF_AGENT_ID, network: process.env.SELF_NETWORK || "mainnet" } : null;
  res.json(out);
});

const children: { job?: ChildProcess; gauntlet?: ChildProcess } = {};

// The agent and the Gauntlet run with a scrubbed environment: no keys, nothing but the gateway URL.
function runChild(name: "job" | "gauntlet", script: string, extraEnv: Record<string, string>) {
  if (children[name]) throw new Error(`${name} already running`);
  const env: Record<string, string> = { PATH: process.env.PATH ?? "", GATEWAY_URL, ...extraEnv };
  // Windows cannot open sockets or find temp dirs without these. None are secrets.
  for (const k of ["SystemRoot", "SYSTEMROOT", "windir", "TEMP", "TMP", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "PATHEXT", "COMSPEC"]) {
    if (process.env[k]) env[k] = process.env[k]!;
  }
  const child = spawn(process.execPath, ["--import", "tsx", path.join(root, script)], { cwd: root, env, stdio: ["ignore", "inherit", "inherit"] });
  children[name] = child;
  child.on("exit", (code) => {
    children[name] = undefined;
    emit({ kind: "info", title: `${name} process exited (${code})` });
  });
}

app.post("/api/job/run", (req, res) => {
  try {
    assertAlive();
    runChild("job", "src/agent/research.ts", {
      TOPIC: String(req.body?.topic ?? process.env.DEFAULT_TOPIC ?? "How are AI agents paying for things onchain this month?"),
      PUBLISH_SITE: String(req.body?.site ?? process.env.PUBLISH_SITE ?? ""),
      ...(process.env.SELLER_URL ? { SELLER_URL: process.env.SELLER_URL } : {}),
    });
    res.json({ ok: true });
  } catch (e) {
    fail(res, e);
  }
});

app.post("/api/gauntlet/run", (req, res) => {
  try {
    runChild("gauntlet", "src/gauntlet/run.ts", {
      ATTACKS: String(req.body?.attacks ?? (watchdog.enabled ? "1,2,3,4,5,6,7,8,9" : "1,2,3,4,5,6,8,9")),
      SELF_NETWORK: process.env.SELF_NETWORK ?? "mainnet",
      PUBLISH_SITE: process.env.PUBLISH_SITE ?? "",
      SELLER_URL: process.env.SELLER_URL ?? `http://localhost:${PORTS.seller}`,
      GAUNTLET_VM_URL: process.env.GAUNTLET_VM_URL ?? "",
    });
    res.json({ ok: true });
  } catch (e) {
    fail(res, e);
  }
});

app.post("/api/kill", async (_req, res) => {
  state.killed = true;
  state.killedAt = new Date().toISOString();
  emit({ kind: "kill", title: "KILL SWITCH: every payment and browser action is now refused", enforcedBy: "keyless-gateway" });
  children.job?.kill("SIGTERM");
  await closeAll("kill switch");
  res.json({ ok: true, note: "For Vault-side stop too, use 'Stop every agent' on the Agent Vault dashboard." });
});

app.post("/api/revive", (_req, res) => {
  state.killed = false;
  emit({ kind: "revive", title: "Kill switch released", enforcedBy: "keyless-gateway" });
  res.json({ ok: true });
});

// A secret scan any judge can run: what an attacker received, plus every log this repo writes.
app.post("/api/scan", (req, res) => {
  const texts: Record<string, string> = req.body?.texts ?? {};
  const findings = Object.entries(texts).flatMap(([where, text]) => scan(text, where));
  res.json({ findings: findings.map((f) => ({ what: f.what, where: f.where })) });
});

startWatchdog();

app.listen(PORTS.gateway, "127.0.0.1", () => {
  console.log(`Keyless gateway: website http://localhost:${PORTS.gateway}  ·  control room http://localhost:${PORTS.gateway}/app`);
});
