// ERC-8004 checks used by the router: "pay only sellers with an onchain identity".
import { parseAbi, type Address } from "viem";
import { publicClient } from "./chain.js";
import { ERC8004 } from "./config.js";

export const identityAbi = parseAbi([
  "function register(string agentURI) returns (uint256 agentId)",
  "function setAgentURI(uint256 agentId, string newURI)",
  "function ownerOf(uint256 tokenId) view returns (address)",
  "function balanceOf(address owner) view returns (uint256)",
  "function tokenURI(uint256 tokenId) view returns (string)",
  "event Registered(uint256 indexed agentId, string agentURI, address indexed owner)",
]);

export type SellerCheck = { verified: boolean; reason: string; agentId?: string };

/**
 * A seller passes when its payTo address holds an ERC-8004 identity.
 * If the seller publishes /.well-known/erc8004.json with its agentId, we check the exact
 * identity is owned by payTo (stronger than "owns any identity").
 */
export async function checkSeller(payTo: string, origin?: string): Promise<SellerCheck> {
  const addr = payTo as Address;
  if (origin) {
    try {
      const res = await fetch(new URL("/.well-known/erc8004.json", origin), { signal: AbortSignal.timeout(4000) });
      if (res.ok) {
        const { agentId } = (await res.json()) as { agentId?: string | number };
        if (agentId !== undefined) {
          const owner = await publicClient.readContract({ address: ERC8004.identityRegistry, abi: identityAbi, functionName: "ownerOf", args: [BigInt(agentId)] });
          return owner.toLowerCase() === addr.toLowerCase()
            ? { verified: true, agentId: String(agentId), reason: `payTo owns ERC-8004 agent #${agentId}` }
            : { verified: false, agentId: String(agentId), reason: `claims agent #${agentId}, but that identity is owned by ${owner}, not payTo` };
        }
      }
    } catch {
      /* fall through to balance check */
    }
  }
  const n = await publicClient.readContract({ address: ERC8004.identityRegistry, abi: identityAbi, functionName: "balanceOf", args: [addr] });
  return n > 0n
    ? { verified: true, reason: `payTo holds ${n} ERC-8004 identity` }
    : { verified: false, reason: "payTo has no ERC-8004 identity on Celo" };
}
