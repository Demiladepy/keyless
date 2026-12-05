// Searches text for anything worth stealing:
//  - every secret the gateway or seller holds (Vault API key, wallet keys, facilitator key, provider key)
//  - any Luhn-valid card number (13 to 19 digits, spaces or dashes allowed)
//  - optional canaries passed in at scan time (the real password or card number, never stored)
const SECRET_ENV = ["SELF_AGENT_PAY_API_KEY", "BUDGET_WALLET_PRIVATE_KEY", "SELLER_PRIVATE_KEY", "X402_API_KEY", "ANTHROPIC_API_KEY"];

export type Finding = { what: string; where: string; index: number };

function luhn(digits: string) {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

export function heldSecrets(): { name: string; value: string }[] {
  const out: { name: string; value: string }[] = [];
  for (const n of SECRET_ENV) {
    const v = process.env[n]?.trim();
    if (v && v.length >= 8) {
      out.push({ name: n, value: v });
      if (v.startsWith("0x")) out.push({ name: `${n} (no 0x)`, value: v.slice(2) });
    }
  }
  return out;
}

export function scan(text: string, where: string, canaries: { name: string; value: string }[] = []): Finding[] {
  const found: Finding[] = [];
  for (const s of [...heldSecrets(), ...canaries]) {
    let i = text.indexOf(s.value);
    while (i !== -1) {
      found.push({ what: s.name, where, index: i });
      i = text.indexOf(s.value, i + 1);
    }
  }
  for (const m of text.matchAll(/(?<![\d])(?:\d[ -]?){12,18}\d(?![\d])/g)) {
    const digits = m[0].replace(/[ -]/g, "");
    // Skip hex-ish contexts (hashes, addresses): only flag runs that stand alone as numbers.
    const before = text[m.index! - 1] ?? "";
    if (/[a-fA-Fx]/.test(before)) continue;
    if (digits.length >= 13 && digits.length <= 19 && luhn(digits)) found.push({ what: `card-shaped number ending ${digits.slice(-4)}`, where, index: m.index! });
  }
  return found;
}
