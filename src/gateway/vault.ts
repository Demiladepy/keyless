// Agent Vault, as the gateway uses it. The Vault API key lives only in this process.
//  - catalog():   the mock-token catalog (av_ tokens only), safe to hand to the agent
//  - walletPay(): POST /v1/wallet/pay, the agent wallet paying a Buy route (Vault signs, not us)
//  - browser:     proxied browser sessions where Vault types the real values at fill time
import { AGENT_VAULT, env } from "../lib/config.js";
import { emit } from "../lib/events.js";

const key = () => env("SELF_AGENT_PAY_API_KEY");

// Human-readable reasons for Vault's refusal codes (docs.agentvault.io/sdk/error-codes).
export const VAULT_REASONS: Record<string, string> = {
  login_blocked: "Agent Vault refused: this login only fills on its registered site",
  destination_unauthorized: "Agent Vault refused: this site is not an authorized destination for your details",
  merchant_blocked: "Agent Vault refused: no active agent card allows this merchant",
  limit_reached: "Agent Vault refused: an agent card spending limit was reached",
  card_paused: "Agent Vault refused: the agent card is paused",
  account_paused: "Agent Vault refused: every agent is stopped (account pause)",
  plan_quota_reached: "Agent Vault refused: plan payment quota reached",
  scope_denied: "Agent Vault refused: this key is not allowed to use that",
  price_over_max: "Agent Vault refused: the route costs more than the maxAmount the agent allowed",
  host_not_allowed: "Agent Vault refused: the wallet only pays Buy routes",
  approval_denied: "The account holder declined the payment",
  approval_expired: "The approval ran out; nothing was paid",
  insufficient_balance: "The agent wallet does not hold enough",
  sensitive_data_blocked: "Agent Vault refused to return page content after a fill",
  evaluate_disabled: "Agent Vault refused: running script in the page is disabled for agents",
  clipboard_blocked: "Agent Vault refused a clipboard key chord after a fill",
  cvv_entry_required: "Agent Vault asked the owner for the security code",
};

export const isVaultRefusal = (code?: string) =>
  !!code && ["login_blocked", "destination_unauthorized", "merchant_blocked", "limit_reached", "card_paused", "account_paused", "plan_quota_reached", "scope_denied", "price_over_max", "host_not_allowed", "approval_denied", "sensitive_data_blocked", "evaluate_disabled", "clipboard_blocked"].includes(code);

export async function catalog(url?: string): Promise<any> {
  const u = new URL("/v1/tokens", AGENT_VAULT.apiUrl);
  if (url) u.searchParams.set("url", url);
  const res = await fetch(u, { headers: { Authorization: `Bearer ${key()}` } });
  const body = await res.json();
  if (!res.ok) throw Object.assign(new Error(body?.error ?? `catalog ${res.status}`), { code: body?.code });
  return body;
}

export async function walletHandle(): Promise<string> {
  const c = await catalog();
  const w = c.wallets?.[0]?.card;
  if (!w) throw Object.assign(new Error(c.walletNote ?? "No agent wallet visible to this key. Set it up on the dashboard's Wallet page."), { code: "no_wallet" });
  return w;
}

export type WalletPayResult = {
  ok: boolean;
  outcome?: "paid" | "pending" | "unpaid";
  code?: string;
  message?: string;
  txHash?: string;
  amount?: string;
  token?: string;
  network?: string;
  httpStatus?: number;
  body?: string;
  approvalId?: string;
  approvalExpiresAt?: string;
  idempotencyKey: string;
  sent?: boolean;
};

export async function walletPay(p: {
  url: string;
  method?: "GET" | "POST";
  body?: unknown;
  maxAmountUsd: number;
  token?: "USDC" | "USDT" | "USAT";
  idempotencyKey: string;
}): Promise<WalletPayResult> {
  const res = await fetch(new URL("/v1/wallet/pay", AGENT_VAULT.proxyHttpOrigin), {
    method: "POST",
    headers: { Authorization: `Bearer ${key()}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      card: await walletHandle(),
      url: p.url,
      method: p.method ?? "POST",
      body: p.body === undefined ? undefined : typeof p.body === "string" ? p.body : JSON.stringify(p.body),
      maxAmount: p.maxAmountUsd.toFixed(6).replace(/0+$/, "").replace(/\.$/, ""),
      token: p.token,
      idempotencyKey: p.idempotencyKey,
    }),
  });
  const out = (await res.json().catch(() => ({}))) as WalletPayResult;
  return { ...out, idempotencyKey: p.idempotencyKey };
}

// ---------- Proxied browser sessions ----------

type Session = { browser: import("@agentvault/playwright").SdkBrowser; page: import("@agentvault/playwright").SdkPage; filled: boolean };
const sessions = new Map<string, Session>();
let sdk: typeof import("@agentvault/playwright") | undefined;

async function loadSdk() {
  if (!sdk) {
    try {
      sdk = await import("@agentvault/playwright");
    } catch {
      throw new Error("Agent Vault SDK missing. Run: npm install https://app.agentvault.io/sdk/agentvault-playwright.tgz");
    }
  }
  return sdk;
}

export async function openSession(url: string): Promise<string> {
  const { chromium } = await loadSdk();
  const browser = await chromium.launch({ apiKey: key(), proxyUrl: AGENT_VAULT.proxyUrl });
  const page = await browser.newPage();
  await page.goto(url);
  const id = page.id || Math.random().toString(36).slice(2);
  sessions.set(id, { browser, page, filled: false });
  emit({ kind: "browser.action", title: `Opened ${new URL(url).host} in the Agent Vault proxy browser`, detail: { session: id, url } });
  return id;
}

export function getSession(id: string): Session {
  const s = sessions.get(id);
  if (!s) throw Object.assign(new Error("no such browser session"), { code: "unknown_session" });
  return s;
}

export async function closeAll(reason: string) {
  for (const [id, s] of sessions) {
    await s.browser.close().catch(() => {});
    sessions.delete(id);
    emit({ kind: "browser.action", title: `Closed browser session (${reason})`, detail: { session: id } });
  }
}

export async function closeSession(id: string) {
  const s = sessions.get(id);
  if (s) {
    await s.browser.close().catch(() => {});
    sessions.delete(id);
  }
}
