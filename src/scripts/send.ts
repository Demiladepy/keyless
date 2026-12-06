// npm run send -- <to> <amount> [USDC|USDT|CELO] [--from budget|seller]
// Moves funds between your own wallets on Celo, so you only bridge once (into the budget wallet).
// <to> is an address, or one of: vault (VAULT_WALLET_ADDRESS), seller (SELLER_PAYTO), budget.
// Every transfer carries the project's ERC-8021 attribution tag. PAY_GAS_IN_USDC=1 pays gas in USDC (no CELO needed).
import "dotenv/config";
import { erc20Abi, formatEther, parseEther, parseUnits, isAddress, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { taggedWallet, publicClient, stableBalances, checkTag } from "../lib/chain.js";
import { TOKENS, txUrl } from "../lib/config.js";

const args = process.argv.slice(2);
const fromIdx = args.indexOf("--from");
const from = fromIdx >= 0 ? args.splice(fromIdx, 2)[1] : "budget";
const [toArg, amountArg, tokenArg = "USDC"] = args;
const token = tokenArg.toUpperCase();
if (!toArg || !amountArg || !["USDC", "USDT", "CELO"].includes(token)) {
  console.log("usage: npm run send -- <vault|seller|budget|0x...> <amount> [USDC|USDT|CELO] [--from budget|seller]");
  process.exit(1);
}

const keyVar = from === "seller" ? "SELLER_PRIVATE_KEY" : "BUDGET_WALLET_PRIVATE_KEY";
const pk = process.env[keyVar] as Hex | undefined;
if (!pk) {
  console.log(`${keyVar} is not set. Create it first: npm run new-wallet -- ${from}`);
  process.exit(1);
}
const named: Record<string, string | undefined> = {
  vault: process.env.VAULT_WALLET_ADDRESS,
  seller: process.env.SELLER_PAYTO,
  budget: process.env.BUDGET_WALLET_PRIVATE_KEY ? privateKeyToAccount(process.env.BUDGET_WALLET_PRIVATE_KEY as Hex).address : undefined,
};
const to = (named[toArg] ?? toArg) as Address;
if (!isAddress(to)) {
  console.log(`"${toArg}" is not an address, and no ${toArg === "vault" ? "VAULT_WALLET_ADDRESS" : toArg === "seller" ? "SELLER_PAYTO" : "wallet"} is set in .env.`);
  process.exit(1);
}

const wallet = taggedWallet(pk);
const me = wallet.account.address;
const feeCurrency = process.env.PAY_GAS_IN_USDC === "1" ? ("0x2F25deB3848C207fc8E0c34035B3Ba7fC157602B" as const) : undefined;
const before = await stableBalances(me);
const celoBal = await publicClient.getBalance({ address: me });
console.log(`From ${from} wallet ${me}: USDC ${before.USDC}  USDT ${before.USDT}  CELO ${formatEther(celoBal)}`);
if (!feeCurrency && celoBal === 0n) {
  console.log("This wallet has no CELO for gas. Either send it a little CELO (the hackathon faucet works) or rerun with PAY_GAS_IN_USDC=1.");
  process.exit(1);
}

let hash: Hex;
if (token === "CELO") {
  hash = await wallet.sendTransaction({ to, value: parseEther(amountArg), ...(feeCurrency ? { feeCurrency } : {}) } as any);
} else {
  const t = TOKENS[token as "USDC" | "USDT"];
  hash = await wallet.writeContract({ address: t.address, abi: erc20Abi, functionName: "transfer", args: [to, parseUnits(amountArg, t.decimals)], ...(feeCurrency ? { feeCurrency } : {}) } as any);
}
console.log(`Sent ${amountArg} ${token} to ${to}\n  ${txUrl(hash)}`);
const receipt = await publicClient.waitForTransactionReceipt({ hash });
console.log(`  ${receipt.status === "success" ? "confirmed" : "FAILED"} in block ${receipt.blockNumber}`);
const tag = await checkTag(hash).catch(() => ({ ok: false }));
console.log(`  attribution tag: ${tag.ok ? "present" : "NOT FOUND"}`);
