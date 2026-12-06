// Self Agent ID: a real, passport-verified human stands behind each agent (docs.self.xyz/docs/agent-id).
//
// Buyer side: the gateway signs every request to a seller with SELF_AGENT_PRIVATE_KEY, the key bound to
//   Demilade's passport proof in Self's onchain registry. Each attempt is signed fresh, because the
//   x402 retry is a second request and the verifier refuses replays.
// Seller side: with SELF_AGENT_GATE=1 the seller serves only verified, human-backed agents, refuses
//   everything else BEFORE any payment is asked for, and gives each human one shared daily quota.
import type { Request, Response, NextFunction, RequestHandler } from "express";
import { SelfAgent, SelfAgentVerifier, type NetworkName } from "@selfxyz/agent-sdk";

export const SELF_NETWORK = (process.env.SELF_NETWORK || "mainnet") as NetworkName;

let agent: SelfAgent | undefined;
export function selfAgent(): SelfAgent | undefined {
  const pk = process.env.SELF_AGENT_PRIVATE_KEY?.trim();
  if (!pk) return undefined;
  agent ??= new SelfAgent({ privateKey: pk, network: SELF_NETWORK });
  return agent;
}

/** A fetch that adds Self Agent ID signature headers when this machine has an agent key, plain fetch otherwise. */
export function selfSignedFetch(): typeof fetch {
  const a = selfAgent();
  if (!a) return fetch;
  return (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const req = input instanceof Request ? input : undefined;
    const url = req ? req.url : String(input);
    const method = (init.method ?? req?.method ?? "GET").toUpperCase();
    let body = init.body ?? (req && method !== "GET" && method !== "HEAD" ? await req.clone().text() : undefined);
    if (body != null && typeof body !== "string") body = await new Response(body as BodyInit).text();
    const auth = await a.signRequest(method, url, (body as string | undefined) ?? undefined);
    const headers = new Headers(init.headers ?? req?.headers);
    for (const [k, v] of Object.entries(auth)) headers.set(k, v);
    return fetch(url, { ...init, method, headers, body: body as string | undefined });
  }) as typeof fetch;
}

/** Seller middleware: verified human-backed agents only, one shared daily quota per human. */
export function selfGate(): RequestHandler[] {
  if (process.env.SELF_AGENT_GATE !== "1") return [];
  const perHuman = Number(process.env.SELF_QUOTA_PER_HUMAN_PER_DAY || 50);
  const verifier = SelfAgentVerifier.create().network(SELF_NETWORK).sybilLimit(0).build();
  const used = new Map<string, { day: string; n: number }>();
  const quota = (req: Request, res: Response, next: NextFunction) => {
    const human = String((req as any).agent?.nullifier ?? "");
    const day = new Date().toISOString().slice(0, 10);
    const u = used.get(human);
    const n = u?.day === day ? u.n : 0;
    if (n >= perHuman) return res.status(429).json({ error: `This human's agents have used today's quota (${perHuman}); nothing was charged`, code: "self_quota_reached" });
    used.set(human, { day, n: n + 1 });
    next();
  };
  // Refuse before the 402: an unverified agent is never asked to pay.
  const auth = verifier.auth() as unknown as RequestHandler;
  const labelled: RequestHandler = (req, res, next) => {
    const json = res.json.bind(res);
    res.json = (b: any) => json(res.statusCode >= 400 ? { ...b, code: b?.code ?? "self_agent_unverified", enforcedBy: "self-agent-id" } : b);
    auth(req, res, (err?: unknown) => {
      res.json = json;
      next(err as any);
    });
  };
  return [labelled, quota];
}
