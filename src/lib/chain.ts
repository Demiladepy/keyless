// Celo clients. Every wallet client is built with the attribution tag attached,
// so no transaction we send can go out untagged (ERC-8021, @celo/attribution-tags).
import { createPublicClient, createWalletClient, http, erc20Abi, formatUnits, type Hex, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { celo } from "viem/chains";
import { withAttribution, codeFromRepo, verifyTx } from "@celo/attribution-tags";
import { CELO, TOKENS } from "./config.js";

export const publicClient = createPublicClient({ chain: celo, transport: http(CELO.rpc) });

/**
 * The attribution code(s) for this project.
 * The hackathon platform derives the credited code from the GitHub repo slug, so REPO_SLUG is required.
 * ATTRIBUTION_CODE may hold the code the platform showed you; we assert the two agree.
 */
export function attributionCodes(): string[] {
  const slug = process.env.REPO_SLUG;
  if (!slug) throw new Error("Set REPO_SLUG=owner/repo (the public GitHub repo you registered on Loops).");
  const derived = codeFromRepo(slug);
  const given = process.env.ATTRIBUTION_CODE?.trim();
  if (given && given !== derived) {
    throw new Error(`ATTRIBUTION_CODE ${given} does not match codeFromRepo("${slug}") = ${derived}. Fix one of them before sending anything.`);
  }
  return [derived];
}

export function taggedWallet(privateKey: Hex) {
  const account = privateKeyToAccount(privateKey);
  return createWalletClient({ account, chain: celo, transport: http(CELO.rpc) }).extend(withAttribution(attributionCodes()));
}

export async function checkTag(hash: Hex) {
  const decoded = await verifyTx({ client: publicClient as never, hash });
  const want = attributionCodes();
  return { decoded, ok: !!decoded && want.every((c) => decoded.codes.includes(c)) };
}

export async function stableBalances(owner: Address) {
  const out: Record<string, number> = {};
  for (const [sym, t] of Object.entries(TOKENS)) {
    const raw = await publicClient.readContract({ address: t.address, abi: erc20Abi, functionName: "balanceOf", args: [owner] });
    out[sym] = Number(formatUnits(raw, t.decimals));
  }
  return out;
}

export { CELO };
