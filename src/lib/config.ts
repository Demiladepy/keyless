// Every constant and environment value in one place.
// Secrets are read only by the process that needs them (gateway or seller).
// The agent process reads nothing here except GATEWAY_URL.
import "dotenv/config";

export const CELO = {
  chainId: 42220,
  caip2: "eip155:42220" as const,
  rpc: process.env.CELO_RPC_URL || "https://forno.celo.org",
  explorer: "https://celoscan.io",
};

// Stablecoins the Celo facilitator settles with EIP-3009 (docs.celo.org/build/agents/x402).
export const TOKENS = {
  USDC: { address: "0xcebA9300f2b948710d2653dD7B07f33A8B32118C" as const, decimals: 6, eip712: { name: "USDC", version: "2" } },
  USDT: { address: "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e" as const, decimals: 6, eip712: { name: "Tether USD", version: "1" } },
};

export const ERC8004 = {
  identityRegistry: "0x8004A169FB4a3325136EB29fA0ceB6D2e539a432" as const,
  reputationRegistry: "0x8004BAa17C55a88189AE136b182e5fdA19dE9b63" as const,
};

export const FACILITATOR_URL = process.env.X402_FACILITATOR_URL || "https://api.x402.celo.org";

export const AGENT_VAULT = {
  apiUrl: process.env.SELF_AGENT_PAY_API_URL || "https://api.agentvault.io",
  proxyUrl: process.env.SELF_AGENT_PAY_PROXY_URL || "wss://proxy.agentvault.io/v1",
  // POST /v1/wallet/pay lives on the proxy's HTTP origin, not the API base.
  get proxyHttpOrigin() {
    const u = new URL(this.proxyUrl);
    u.protocol = u.protocol === "ws:" ? "http:" : "https:";
    return u.origin;
  },
};

export const BUY_GATEWAY = "https://gateway.usebuy.ai";

export function env(name: string, fallback?: string): string {
  const v = process.env[name];
  if (v && v.trim()) return v.trim();
  if (fallback !== undefined) return fallback;
  throw new Error(`Missing environment variable ${name}. See .env.example.`);
}

export function envNum(name: string, fallback: number): number {
  const v = process.env[name];
  return v && v.trim() ? Number(v) : fallback;
}

export const PORTS = {
  gateway: envNum("GATEWAY_PORT", 4020),
  seller: envNum("SELLER_PORT", 4021),
};

export const txUrl = (hash: string) => `${CELO.explorer}/tx/${hash}`;
export const addrUrl = (a: string) => `${CELO.explorer}/address/${a}`;
