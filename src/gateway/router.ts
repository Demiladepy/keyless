// The router: for each thing the job needs, get a quote from every source, normalise to
// cost per result, refuse anything over the per-result ceiling or from an unverified seller,
// pay the cheapest eligible source on its rail, and log why.
import { selfAgent } from "../lib/selfAgent.js";
import { randomUUID } from "node:crypto";
import { emit } from "../lib/events.js";
import { quote, type Offer } from "../lib/x402quote.js";
import { checkSeller } from "../lib/erc8004.js";
import { txUrl } from "../lib/config.js";
import { SOURCES, adHocSource, ceilingFor, type Capability, type Source } from "./sources.js";
import { walletPay, VAULT_REASONS, isVaultRefusal } from "./vault.js";
import { approve, payAndFetch } from "./budgetWallet.js";
import { state, assertAlive } from "./state.js";

export class Refused extends Error {
  constructor(message: string, public enforcedBy: string, public code?: string, public detail?: unknown) {
    super(message);
  }
}

type Assessed = { source: Source; offer?: Offer; costPerResult?: number; eligible: boolean; reason: string };

const onCelo = (o: Offer) => o.network === "eip155:42220" || o.network === "celo";

async function assess(source: Source, req: any): Promise<Assessed> {
  const body = source.toBody(req);
  const bytes = Buffer.byteLength(JSON.stringify(body));
  if (source.maxBodyBytes && bytes > source.maxBodyBytes) {
    return { source, eligible: false, reason: `request is ${bytes} bytes; this source takes at most ${source.maxBodyBytes}` };
  }
  let q;
  try {
    q = await quote(source.url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  } catch (e) {
    return { source, eligible: false, reason: `no quote: ${(e as Error).message}` };
  }
  const offers = q.offers.filter(onCelo).sort((a, b) => a.amountUsd - b.amountUsd);
  if (!offers.length) return { source, eligible: false, reason: q.error ?? "no Celo offer in the 402" };
  const offer = offers[0];
  const costPerResult = offer.amountUsd / source.resultsPerCall;
  emit({ kind: "pay.quote", title: `${source.label}: $${offer.amountUsd} per call, $${costPerResult.toFixed(5)} per result`, detail: { source: source.id, payTo: offer.payTo, asset: offer.tokenSymbol, url: source.url }, rail: source.rail });

  const ceiling = ceilingFor(source.capability);
  if (costPerResult > ceiling) {
    return { source, offer, costPerResult, eligible: false, reason: `$${costPerResult.toFixed(5)} per result is over the $${ceiling} ceiling for ${source.capability}` };
  }
  if (offer.needsSelfProof && !selfAgent()) return { source, offer, costPerResult, eligible: false, reason: "asks for a Self proof; this agent has no Self Agent ID yet" };

  if (source.marketplace === "buy") {
    return { source, offer, costPerResult, eligible: true, reason: "Buy route: paid by the Agent Vault wallet under its agent card limits and seller approval" };
  }
  const check = await checkSeller(offer.payTo, new URL(source.url).origin);
  if (!check.verified) return { source, offer, costPerResult, eligible: false, reason: `unverified seller: ${check.reason}` };
  return { source, offer, costPerResult, eligible: true, reason: check.reason };
}

export async function acquire(capability: Capability, req: any, opts: { suggestedSellers?: string[]; onlySuggested?: boolean; purpose?: string } = {}) {
  assertAlive();
  const candidates = [...(opts.onlySuggested ? [] : SOURCES.filter((s) => s.capability === capability)), ...(opts.suggestedSellers ?? []).map((u) => adHocSource(capability, u))];
  const assessed = await Promise.all(candidates.map((s) => assess(s, req)));
  assertAlive();

  for (const a of assessed.filter((a) => !a.eligible && a.offer)) {
    emit({ kind: "pay.refused", title: `Router refused ${a.source.label}`, detail: { reason: a.reason, source: a.source.id, payTo: a.offer?.payTo, url: a.source.url }, enforcedBy: "keyless-router", rail: a.source.rail, amountUsd: a.offer?.amountUsd });
  }
  const pick = assessed.filter((a) => a.eligible).sort((a, b) => a.costPerResult! - b.costPerResult!)[0];
  emit({
    kind: "pay.route",
    title: pick ? `Route ${capability} → ${pick.source.label}` : `No eligible source for ${capability}`,
    detail: { purpose: opts.purpose, table: assessed.map((a) => ({ source: a.source.label, rail: a.source.rail, perCall: a.offer?.amountUsd, perResult: a.costPerResult, eligible: a.eligible, reason: a.reason })) },
    enforcedBy: "keyless-router",
  });
  if (!pick) throw new Refused(`No eligible source for ${capability}`, "keyless-router", "no_eligible_source", assessed.map((a) => a.reason));

  const { source, offer } = pick as Required<Assessed>;
  const body = source.toBody(req);
  return source.rail === "vault-wallet" ? payVault(source, offer, body, req) : payBudget(source, offer, body, req);
}

async function payVault(source: Source, offer: Offer, body: unknown, req: any) {
  const idempotencyKey = `kl_${randomUUID().replace(/-/g, "").slice(0, 24)}`;
  const waitUntil = Date.now() + Number(process.env.APPROVAL_WAIT_SECONDS || 180) * 1000;
  let r = await walletPay({ url: source.url, body, maxAmountUsd: offer.amountUsd, idempotencyKey });
  while (r.outcome === "pending" || r.code === "payment_in_progress") {
    emit({ kind: "pay.pending", title: `Waiting for the account holder to approve ${source.label} ($${offer.amountUsd}) in Agent Vault`, rail: "vault-wallet", enforcedBy: "agent-vault", detail: { approvalId: r.approvalId } });
    if (Date.now() > waitUntil) throw new Refused("Approval not given in time; nothing was paid", "agent-vault", "approval_wait_timeout");
    await new Promise((s) => setTimeout(s, 5000));
    assertAlive();
    r = await walletPay({ url: source.url, body, maxAmountUsd: offer.amountUsd, idempotencyKey });
  }
  if (r.outcome !== "paid") {
    const reason = (r.code && VAULT_REASONS[r.code]) || r.message || r.code || "payment not made";
    emit({ kind: "pay.refused", title: reason, detail: { code: r.code, message: r.message, source: source.id, sent: r.sent }, rail: "vault-wallet", enforcedBy: isVaultRefusal(r.code) ? "agent-vault" : undefined });
    throw new Refused(reason, "agent-vault", r.code, r);
  }
  const amountUsd = Number(r.amount ?? offer.amountUsd);
  state.spend["vault-wallet"] += amountUsd;
  emit({ kind: "pay.ok", title: `Paid ${source.label} $${amountUsd} from the Agent Vault wallet`, rail: "vault-wallet", txHash: r.txHash, amountUsd, detail: { explorer: r.txHash ? txUrl(r.txHash) : undefined, token: r.token, idempotencyKey } });
  let parsed: any = r.body;
  try {
    parsed = JSON.parse(r.body ?? "");
  } catch {}
  return { result: source.fromBody(parsed, req), payment: { source: source.id, rail: source.rail, amountUsd, txHash: r.txHash } };
}

async function payBudget(source: Source, offer: Offer, body: unknown, req: any) {
  approve(source.url, offer.payTo, offer.amountAtomic);
  const { res, settlement } = await payAndFetch(source.url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) {
    const text = await res.text();
    emit({ kind: "pay.refused", title: `${source.label} answered ${res.status}`, detail: { body: text.slice(0, 400) }, rail: "budget-wallet" });
    throw new Refused(`${source.label} answered ${res.status}`, "seller", String(res.status));
  }
  state.spend["budget-wallet"] += offer.amountUsd;
  emit({ kind: "pay.ok", title: `Paid ${source.label} $${offer.amountUsd} from the budget wallet (x402, settled by the seller's facilitator)`, rail: "budget-wallet", txHash: settlement?.transaction, amountUsd: offer.amountUsd, detail: { explorer: settlement?.transaction ? txUrl(settlement.transaction) : undefined, payTo: offer.payTo } });
  return { result: source.fromBody(await res.json(), req), payment: { source: source.id, rail: source.rail, amountUsd: offer.amountUsd, txHash: settlement?.transaction } };
}
