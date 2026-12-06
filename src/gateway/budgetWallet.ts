// The budget wallet: pays x402 sellers that are not on Buy (our own seller, and any other
// verified seller), through whatever facilitator the seller uses (ours: api.x402.celo.org).
//
// Two limits sit outside the agent:
//  1. The wallet only ever holds the x402 budget, so its balance is a hard cap, onchain.
//  2. The payment hook below refuses any payment the router did not approve for that exact
//     payTo and amount, so a compromised caller cannot pay around the router.
import { wrapFetchWithPayment, x402Client, decodePaymentResponseHeader } from "@x402/fetch";
import { ExactEvmScheme } from "@x402/evm/exact/client";
import { privateKeyToAccount } from "viem/accounts";
import type { Hex } from "viem";
import { CELO, TOKENS, env, envNum } from "../lib/config.js";
import { selfSignedFetch } from "../lib/selfAgent.js";

type Approval = { payTo: string; maxAtomic: bigint; expires: number };
const approvals = new Map<string, Approval>(); // key: resource URL

export function approve(url: string, payTo: string, maxAtomic: bigint) {
  approvals.set(url, { payTo: payTo.toLowerCase(), maxAtomic, expires: Date.now() + 120_000 });
}

let cached: { fetchPaid: typeof fetch; address: string } | undefined;

export function budgetWallet() {
  if (cached) return cached;
  const account = privateKeyToAccount(env("BUDGET_WALLET_PRIVATE_KEY") as Hex);
  const perPaymentUsd = envNum("BUDGET_MAX_PER_PAYMENT_USD", 0.1);
  const client = new x402Client()
    .register(CELO.caip2, new ExactEvmScheme(account))
    .setSpendControls({
      maxAmountPerPayment: `$${perPaymentUsd}`,
      allowedAssets: [
        { network: CELO.caip2, asset: TOKENS.USDC.address, maxAmountPerPayment: String(Math.round(perPaymentUsd * 1e6)) },
        { network: CELO.caip2, asset: TOKENS.USDT.address, maxAmountPerPayment: String(Math.round(perPaymentUsd * 1e6)) },
      ],
    })
    .onBeforePaymentCreation(async ({ paymentRequired, selectedRequirements: r }) => {
      const url = paymentRequired.resource?.url ?? "";
      const a = [...approvals.entries()].find(([u]) => url === u || url.endsWith(new URL(u).pathname))?.[1];
      if (!a || a.expires < Date.now()) return { abort: true, reason: "no router approval for this payment" };
      if (r.payTo.toLowerCase() !== a.payTo) return { abort: true, reason: `payTo ${r.payTo} differs from the approved seller` };
      if (BigInt(r.amount) > a.maxAtomic) return { abort: true, reason: `amount ${r.amount} is above the approved ${a.maxAtomic}` };
    });
  cached = { fetchPaid: wrapFetchWithPayment(selfSignedFetch(), client) as typeof fetch, address: account.address };
  return cached;
}

export async function payAndFetch(url: string, init: RequestInit) {
  const { fetchPaid } = budgetWallet();
  const res = await fetchPaid(url, init);
  const header = res.headers.get("payment-response") ?? res.headers.get("x-payment-response");
  const settlement = header ? (decodePaymentResponseHeader(header) as { success?: boolean; transaction?: string; payer?: string }) : undefined;
  approvals.delete(url);
  return { res, settlement };
}
