// Register an ERC-8004 identity on Celo mainnet, from the key that should own it.
//   npm run register -- agent    (owner = budget wallet: the agent's onchain identity)
//   npm run register -- seller   (owner = seller payout wallet: lets the router verify our seller)
// The transaction carries our ERC-8021 attribution tag. The registration file is stored on-chain
// as a data: URI, so nothing has to be hosted.
import { parseEventLogs, type Hex } from "viem";
import { publicClient, taggedWallet, checkTag } from "../lib/chain.js";
import { ERC8004, env, txUrl } from "../lib/config.js";
import { identityAbi } from "../lib/erc8004.js";

const which = (process.argv[2] || "agent") as "agent" | "seller";
const key = (which === "agent" ? env("BUDGET_WALLET_PRIVATE_KEY") : env("SELLER_PRIVATE_KEY")) as Hex;
const repo = env("REPO_SLUG");

const files = {
  agent: {
    name: "Keyless research agent",
    description: "Does research jobs for a named user and pays per request for data and compute over x402 on Celo, through Agent Vault and a budget-only wallet. Never holds a card number, password or key.",
    services: [{ name: "web", endpoint: `https://github.com/${repo}` }],
  },
  seller: {
    name: "Keyless compute seller",
    description: "Cited research briefs and triage, sold per request over x402, settled by Celo's facilitator.",
    services: [
      { name: "web", endpoint: process.env.SELLER_URL || `https://github.com/${repo}` },
      ...(process.env.SELLER_URL ? [{ name: "x402", endpoint: `${process.env.SELLER_URL}/v1/brief` }] : []),
    ],
  },
};

const toUri = (o: object) => `data:application/json;base64,${Buffer.from(JSON.stringify(o)).toString("base64")}`;

async function main() {
  const wallet = taggedWallet(key);
  const owner = wallet.account.address;
  const base = { type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1", ...files[which], x402Support: true, active: true, supportedTrust: ["reputation"] };
  const feeCurrency = process.env.PAY_GAS_IN_USDC === "1" ? ("0x2F25deB3848C207fc8E0c34035B3Ba7fC157602B" as const) : undefined;

  console.log(`Registering the ${which} identity from ${owner}`);
  const { request } = await publicClient.simulateContract({ account: wallet.account, address: ERC8004.identityRegistry, abi: identityAbi, functionName: "register", args: [toUri(base)] });
  const hash = await wallet.writeContract({ ...request, ...(feeCurrency ? { feeCurrency } : {}) } as any);
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  const [ev] = parseEventLogs({ abi: identityAbi, eventName: "Registered", logs: receipt.logs });
  const agentId = ev.args.agentId;
  console.log(`agentId ${agentId}  tx ${txUrl(hash)}`);

  // Point the file at its own on-chain entry, so callers can check the two agree.
  const full = { ...base, registrations: [{ agentId: Number(agentId), agentRegistry: `eip155:42220:${ERC8004.identityRegistry}` }] };
  const hash2 = await wallet.writeContract({ address: ERC8004.identityRegistry, abi: identityAbi, functionName: "setAgentURI", args: [agentId, toUri(full)], ...(feeCurrency ? { feeCurrency } : {}) } as any);
  await publicClient.waitForTransactionReceipt({ hash: hash2 });
  console.log(`setAgentURI tx ${txUrl(hash2)}`);

  for (const h of [hash, hash2]) {
    const t = await checkTag(h);
    console.log(`attribution tag on ${h.slice(0, 10)}…: ${t.ok ? "OK" : "MISSING"} ${JSON.stringify(t.decoded?.codes ?? [])}`);
  }
  console.log(`\nAdd to .env: ${which === "agent" ? "AGENT_ID" : "SELLER_AGENT_ID"}=${agentId}`);
  console.log(`8004scan: https://www.8004scan.io/agents/celo/${agentId}`);
}

main().catch((e) => {
  console.error(e.shortMessage ?? e.message);
  process.exit(1);
});
