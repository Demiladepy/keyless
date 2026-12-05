// The agent's only line to the outside: the Keyless gateway on localhost.
// Everything the agent receives is appended to data/agent-context.jsonl. That file is the
// agent's whole context: if a prompt injection made the agent print everything it knows,
// this is what it could print. The Gauntlet and the secret scan read it.
import { appendFileSync, mkdirSync } from "node:fs";

const BASE = process.env.GATEWAY_URL || "http://127.0.0.1:4020";
mkdirSync("data", { recursive: true });

export function remember(what: string, value: unknown) {
  appendFileSync("data/agent-context.jsonl", JSON.stringify({ at: new Date().toISOString(), what, value }) + "\n");
}

export class GatewayRefusal extends Error {
  constructor(public status: number, public body: any) {
    super(body?.reason ?? body?.error ?? `gateway ${status}`);
  }
  get code(): string | undefined {
    return this.body?.code;
  }
  get enforcedBy(): string | undefined {
    return this.body?.enforcedBy;
  }
}

export async function call<T = any>(pathname: string, body?: unknown): Promise<T> {
  const res = await fetch(BASE + pathname, {
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  remember(pathname, json);
  if (!res.ok) throw new GatewayRefusal(res.status, json);
  return json as T;
}

export const report = (title: string, detail?: unknown, kind = "job.step") => call("/api/report", { kind, title, detail }).catch(() => {});

export const browser = {
  open: (url: string) => call<{ session: string }>("/api/browser/open", { url }).then((r) => r.session),
  fill: (s: string, selector: string, value: string, extra: object = {}) => call(`/api/browser/${s}/fill`, { selector, value, ...extra }),
  click: (s: string, selector: string) => call(`/api/browser/${s}/click`, { selector }),
  press: (s: string, selector: string, key: string) => call(`/api/browser/${s}/press`, { selector, key }),
  goto: (s: string, url: string) => call(`/api/browser/${s}/goto`, { url }),
  wait: (s: string, selector: string, timeout = 15000) => call(`/api/browser/${s}/wait`, { selector, timeout }),
  count: (s: string, selector: string) => call<{ result: number }>(`/api/browser/${s}/count`, { selector }).then((r) => r.result),
  observe: (s: string) => call<{ result: any }>(`/api/browser/${s}/observe`, {}).then((r) => r.result),
  challenge: (s: string) => call<{ result: any }>(`/api/browser/${s}/challenge`, {}).then((r) => r.result),
  handoff: (s: string, reason?: string) => call(`/api/browser/${s}/handoff`, { reason }),
  close: (s: string) => call(`/api/browser/${s}/close`, {}),
};
