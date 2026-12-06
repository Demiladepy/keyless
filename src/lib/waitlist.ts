// Waitlist: stores an email and a timestamp in data/waitlist.jsonl (gitignored). Nothing else, never shared.
import express, { type Router } from "express";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";

const FILE = "data/waitlist.jsonl";
const hits = new Map<string, number[]>();

export function waitlist(): Router {
  const r = express.Router();
  r.post("/", express.json({ limit: "2kb" }), (req, res) => {
    const ip = req.ip ?? "?";
    const now = Date.now();
    const recent = (hits.get(ip) ?? []).filter((t) => now - t < 3600_000);
    if (recent.length >= 5) return res.status(429).json({ error: "Too many tries. Please come back later." });
    hits.set(ip, [...recent, now]);
    const email = String(req.body?.email ?? "").trim().toLowerCase();
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return res.status(400).json({ error: "That doesn't look like an email address." });
    mkdirSync("data", { recursive: true });
    const already = existsSync(FILE) && readFileSync(FILE, "utf8").split("\n").some((l) => l.includes(`"${email}"`));
    if (!already) appendFileSync(FILE, JSON.stringify({ email, at: new Date().toISOString() }) + "\n");
    res.json({ ok: true });
  });
  return r;
}
