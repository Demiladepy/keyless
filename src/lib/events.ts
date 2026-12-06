// The control room's single source of truth: an append-only event log.
// Every step, payment, refusal and Gauntlet result is one JSON line in data/events.jsonl,
// and is pushed live to the control room over server-sent events.
import { appendFileSync, mkdirSync, readFileSync, existsSync } from "node:fs";
import { EventEmitter } from "node:events";

export type EnforcedBy = "agent-vault" | "onchain-balance" | "keyless-router" | "keyless-gateway" | "seller" | "self-agent-id" | "watchdog";

export type KeylessEvent = {
  id: number;
  at: string; // ISO time
  kind:
    | "job.step"
    | "job.done"
    | "pay.quote"
    | "pay.route"
    | "pay.ok"
    | "pay.pending"
    | "pay.refused"
    | "browser.action"
    | "browser.refused"
    | "gauntlet.start"
    | "gauntlet.result"
    | "kill"
    | "revive"
    | "watchdog"
    | "info"
    | "error";
  title: string;
  detail?: Record<string, unknown>;
  rail?: "vault-wallet" | "budget-wallet" | "vault-card" | "vault-login";
  enforcedBy?: EnforcedBy;
  txHash?: string;
  amountUsd?: number;
};

const FILE = "data/events.jsonl";
const bus = new EventEmitter();
bus.setMaxListeners(100);
let nextId = 1;

mkdirSync("data", { recursive: true });
if (existsSync(FILE)) {
  const lines = readFileSync(FILE, "utf8").trim().split("\n").filter(Boolean);
  nextId = lines.length + 1;
}

export function emit(e: Omit<KeylessEvent, "id" | "at">): KeylessEvent {
  const ev: KeylessEvent = { id: nextId++, at: new Date().toISOString(), ...e };
  appendFileSync(FILE, JSON.stringify(ev) + "\n");
  bus.emit("event", ev);
  const tag = ev.enforcedBy ? ` [${ev.enforcedBy}]` : "";
  console.log(`${ev.at.slice(11, 19)} ${ev.kind.padEnd(16)} ${ev.title}${tag}${ev.txHash ? " " + ev.txHash : ""}`);
  return ev;
}

export function history(limit = 500): KeylessEvent[] {
  if (!existsSync(FILE)) return [];
  const lines = readFileSync(FILE, "utf8").trim().split("\n").filter(Boolean);
  return lines.slice(-limit).map((l) => JSON.parse(l));
}

export function subscribe(fn: (e: KeylessEvent) => void): () => void {
  bus.on("event", fn);
  return () => bus.off("event", fn);
}
