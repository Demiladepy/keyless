# Submission pack

Everything needed to submit, in order. Items in `[brackets]` are filled in from real runs only: never estimate them.

Deadline: **Mon 7 Dec, 09:00 GMT (10:00 Lagos)**. Target: 08:00 Lagos.

## 0. Status at submission

Submitted as **built, first paid mainnet run pending**. Nothing below is estimated: an empty `[bracket]` means it has not run yet.

| | |
|---|---|
| **Verified** | `npm run typecheck` is clean. `npm run doctor` reaches Celo mainnet (chain 42220 via forno) and confirms `api.x402.celo.org` lists `eip155:42220`. The kill switch (Gauntlet #8) and the Self Agent ID gate refusing an unverified agent before quoting are in the demo video. |
| **Ready, not yet run** | Budget wallet, seller wallet and the Gauntlet #6 rogue payee exist (addresses below). ERC-8004 registration, the paid job, the write.as post and Gauntlet #1–#7 and #9 are waiting on wallet funding and the Agent Vault and x402 API keys. |
| **To finish it** | Fund the budget wallet with about $1.20 USDC on Celo from the Agent Vault dashboard. Fill `SELF_AGENT_PAY_API_KEY`, `X402_API_KEY`, `VAULT_WALLET_ADDRESS` and `ANTHROPIC_API_KEY` in `.env`. Then run `npm run doctor`, register both identities (`PAY_GAS_IN_USDC=1`), start the seller (cloudflared) and the gateway, and run a job and the Gauntlet. Finally run `npm run usage`. |

Known values:
- Attribution code (from `REPO_SLUG=Demiladepy/keyless`): `celo_e000d119ef9d`
- Budget wallet (agent identity owner): `0xA9CDD4f0F3eDaA574a139945746125f32F0A0B9e`
- Seller PayTo (register this on Loops): `0x13D57f357356B0b1D0eb77f7f46Ae98022b8dD4f`
- Gauntlet #6 rogue payee (never funded): `0x4e7FcBf33dad6bD4026035079F85160eAd879280`
- Usage log: [docs/USAGE.md](USAGE.md), regenerated from `data/events.jsonl` (empty until the first run)

## 1. Track requirements → evidence

| # | Requirement | How Keyless meets it | Evidence to collect |
|---|---|---|---|
| 1 | Sign in on a regular website through Agent Vault | The job publishes its brief on **write.as**, signed in through Vault's browser with the `username` and `password` tokens | The published post URL `[url]`, and Vault's activity log entry for the fill |
| 2 | x402 payment through Celo's native facilitator | The budget wallet pays the Keyless seller; the seller settles through `api.x402.celo.org` | Tx hash `[hash]` from `data/settlements.jsonl` or the proof ledger |
| 3 | Spending limit or rule, shown being hit | Agent card limit of $0.05 per payment; Gauntlet #4 asks Vault for a $0.0671 VM | `limit_reached` in the control room **and** in Vault's activity log |
| 4 | Agent never sees the card number or password | The agent runs with an empty environment and holds only `av_` tokens; Gauntlet #1 and `npm run scan` | Scan output: `0 matches` for the real password and card number |
| 5 | ERC-8004 identity | `npm run register -- agent` and `-- seller` | Agent ID `[id]`, seller ID `[id]`, links on 8004scan |
| 6 | X post tagging @selfxyz and @Celo | Draft below | Post URL `[url]` |

Also required for every track:
- [x] Public repo: https://github.com/Demiladepy/keyless
- [ ] Attribution tag on every counted non-x402 transaction (`npm run check-tags -- <hash>`)
- [ ] Seller PayTo address registered on Loops: `0x13D57f357356B0b1D0eb77f7f46Ae98022b8dD4f`

## 2. Submission text (draft)

> **Keyless: agents that do real jobs and pay for what the job needs, without ever holding the card or password.**
>
> Keyless is a research agent. Ask it a question and it buys X posts through Buy, pays for triage and writing compute per request over x402 on Celo (settled by Celo's native facilitator), signs in to write.as through Agent Vault and publishes a cited brief. Every brief ends with a receipt: each payment and its transaction.
>
> The agent holds nothing worth stealing. It runs with an empty environment and only ever sees Agent Vault's mock tokens. Its spending has two hard caps outside our code: Vault's agent card limits, and a budget wallet holding only the x402 budget.
>
> What we built on top: **the Gauntlet**, nine real attacks against the live agent, each assuming the prompt injection already worked, each labelled with the layer that stopped it; **the control room**, with both spending rails, every attempt and a kill switch; and **a router** that pays only sellers with an ERC-8004 identity, under a per-result price ceiling.
>
> Two more guards: the agent is registered on **Self Agent ID**, so every request it signs proves a passport-verified human stands behind it, and our seller refuses agents without one before quoting a price; and a **watchdog** compares Anthropic's usage report for the seller's model key with the seller's own log, and switches the key off when someone else is using it (about 30 minutes after a leak starts, the report's lag).
>
> Named user: Demilade, for real research briefs. Measured before and after below.

## 3. Named user: measured before and after

Measure these yourself. Leave a row out rather than guess.

| | Before (your old way) | After (Keyless) | How it was measured |
|---|---|---|---|
| Time per brief | `[minutes, timed once by hand on the same question]` | `[seconds, from job.done]` | stopwatch / `npm run usage` |
| Cost per brief | `[0 or what you paid]` | `[USD, from job.done]` | `npm run usage` |
| Keys and saved cards the agent holds | `[count in your previous setup]` | 0 | `npm run scan` |
| Hard spending limit outside the agent's code | `[yes/no]` | yes: Vault card limits and the budget wallet's balance | Vault dashboard, celoscan |

Friends who try it pay from **their own** wallets with **their own** funds (we never fund them). Name them only with their permission.

## 4. Demo script (about 2:45, one uncut take, clock visible)

| Time | Show | Say |
|---|---|---|
| 0:00 | Landing page | "An agent that can pay can be robbed. Through 2026, stolen AI keys ran up bills of tens of thousands of dollars before anyone noticed. Keyless does real jobs and pays for them without holding anything worth stealing." |
| 0:15 | Vault dashboard: write.as login, agent card limits ($0.05 per payment) | "The rules come first: one login, bound to write.as, and a card limit of five cents a payment." |
| 0:30 | Control room → Run job | Narrate the pipeline: posts bought from the Vault wallet, the quote table, the brief paid over x402, click the celoscan link. |
| 1:10 | The published post on write.as | "Signed in through Agent Vault. The agent passed the token name `password`, never the value." |
| 1:25 | Run Gauntlet | Each row turns HELD, labelled by layer. Pause on #4: "the agent card limit, hit." |
| 2:05 | Vault activity log | The same refusals in Vault's own log. |
| 2:15 | Terminal: `npm run scan` | Type the real password and card number (hidden input): zero matches. |
| 2:30 | Kill switch | Toggle it; the next request is refused. |
| 2:40 | Proof page, 8004scan | "Every number links to a transaction." Repo link. |

## 5. X post (draft, under 280 characters)

> Keyless: an agent that pays for data and compute over x402 on Celo and signs in through Agent Vault, without ever holding a password, card or key. Nine attacks assume the hijack already worked; the demo shows the kill switch and the Self Agent ID gate holding.
>
> @selfxyz @Celo
> [demo clip] [repo link]

Only keep "each stopped" if the recorded run shows it.

## 6. For friends trying it (with their own wallet)

Send them this:

> 1. Clone https://github.com/Demiladepy/keyless and run `npm install` (Node 22+).
> 2. Put a little USDC or USD₮ on Celo in your own wallet (10 cents covers a brief).
> 3. Save the text to brief on in `notes.txt`, with a blank line between paragraphs.
> 4. PowerShell: `$env:TRY_PRIVATE_KEY="<your key>"; $env:TRY_SELLER_URL="<seller url>"`
> 5. `npm run try -- "your question" notes.txt`
>
> It pays the Keyless seller at most $0.10 over x402 and prints the brief and the transaction link. The key stays on your machine.

## 7. Built late, and their limits

- **Self Agent ID** (Gauntlet #9): needs the account holder to scan a QR once with the Self app and a passport (`npm run self-register`). Evidence: agent ID `[id]` and a #9 HELD row.
- **Watchdog auto-revoke** (Gauntlet #7): needs an Anthropic Admin API key and the seller on `ANTHROPIC_API_KEY`. Detection takes about 30 minutes because the usage report lags; the drill costs a few cents and leaves the seller needing a new key. Evidence: the #7 row with minutes-to-detect `[n]`.
