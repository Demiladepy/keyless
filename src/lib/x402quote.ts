// Read an x402 price without paying: send the request, stop at the 402, decode the offers.
// Handles v2 (PAYMENT-REQUIRED header, base64 JSON) and v1 (JSON body with accepts[]).
import { TOKENS } from "./config.js";
import { selfSignedFetch } from "./selfAgent.js";

export type Offer = {
  x402Version: number;
  scheme: string;
  network: string;
  asset: string;
  amountAtomic: bigint;
  amountUsd: number;
  payTo: string;
  tokenSymbol?: string;
  needsSelfProof: boolean;
};

export type Quote = { url: string; status: number; offers: Offer[]; raw: unknown; error?: string };

const decimalsFor = (asset: string) => {
  const hit = Object.entries(TOKENS).find(([, t]) => t.address.toLowerCase() === asset.toLowerCase());
  return hit ? { sym: hit[0], decimals: hit[1].decimals } : { sym: undefined, decimals: 6 };
};

export function decodePaymentRequired(header: string): any {
  return JSON.parse(Buffer.from(header, "base64").toString("utf8"));
}

export function offersFrom(body: any): Offer[] {
  const version = Number(body?.x402Version ?? 1);
  const accepts: any[] = Array.isArray(body?.accepts) ? body.accepts : [];
  const selfFlag = JSON.stringify(body?.extensions ?? {}).toLowerCase().includes("self");
  return accepts.map((a) => {
    const atomic = BigInt(a.amount ?? a.maxAmountRequired ?? "0");
    const { sym, decimals } = decimalsFor(a.asset ?? "");
    return {
      x402Version: version,
      scheme: a.scheme,
      network: a.network,
      asset: a.asset,
      amountAtomic: atomic,
      amountUsd: Number(atomic) / 10 ** decimals,
      payTo: a.payTo,
      tokenSymbol: sym,
      needsSelfProof: selfFlag,
    };
  });
}

export async function quote(url: string, init: RequestInit = {}): Promise<Quote> {
  const res = await selfSignedFetch()(url, init);
  if (res.status !== 402) {
    return { url, status: res.status, offers: [], raw: null, error: `expected 402, got ${res.status}` };
  }
  const header = res.headers.get("payment-required");
  let body: any = null;
  try {
    body = header ? decodePaymentRequired(header) : await res.json();
  } catch (e) {
    return { url, status: 402, offers: [], raw: null, error: `could not read 402: ${(e as Error).message}` };
  }
  return { url, status: 402, offers: offersFrom(body), raw: body };
}
