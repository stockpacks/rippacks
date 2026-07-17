# PACKS — rip packs, pull real tokenized stocks

**Live:** https://rippacks.fun · **Chain:** Robinhood Chain (chainId 4663) · **Vault (verify on-chain):** [`0xAB8480c3eD8b1A2577d426d1498A4D307e38ce3b`](https://robinhoodchain.blockscout.com/address/0xAB8480c3eD8b1A2577d426d1498A4D307e38ce3b)

Open a pack, pull a **real tokenized equity** (NVDA, TSLA, AAPL, and more) that's escrowed on-chain **before** the pack is ever sold. Every pull has a guaranteed minimum win. Sell it back for USDG, or withdraw the real stock token to your own wallet. Duel a friend head-to-head — higher total pull takes every card.

This repository is public so **anyone can verify how the system works**. There is no admin mint, no honeypot, and the contract is structured so the **owner can never withdraw funds that are owed to players.**

---

## Why it isn't a rug — and you can check it yourself

Everything below is enforced by [`contracts/src/PacksVault.sol`](contracts/src/PacksVault.sol):

- **Backed 1:1.** The stock behind every possible pull is bought and escrowed in the vault before a series opens — you can only pull what provably exists.
- **The owner can only skim surplus.** `houseFloat = balance − totalClaimable − bellPool − totalHeldValue − totalPendingPaid`. `ownerWithdraw` is capped to `houseFloat`, so money owed to **claimable balances, unsold cards, and pending pulls can never be withdrawn** by the owner.
- **The Bell (progressive jackpot) is player-protected.** It grows 1% per rip on-chain. The owner can reclaim only their **own seed**, and only through a **24-hour timelock** — the players' 1%-growth on top is *never* owner-withdrawable.
- **The keeper is bounded.** The one off-chain role can only *record* draws (`fulfillPull`) up to a per-tier value cap (`maxFillValue`). It can never move user funds.
- **User escape hatch.** If the keeper ever stalls, you reclaim your exact payment on-chain via `reclaimExpired` after a delay — no trust required.
- **USDG is immutable** in the contract; no fake-token substitution is possible.

## How a rip works

1. You pay the pack price in USDG to the vault (`openPack`).
2. The keeper records the draw on-chain (`fulfillPull`) — the result (a real stock card, a cash prize, or the Bell) is an on-chain event.
3. Your card lands in your Portfolio. From there you **sell it back** (→ withdrawable USDG, value-tiered 90/92/95%) or **withdraw it as the real stock token** (2% fee → 98% in stock, self-custodied).

**Duels** are the same, head-to-head: both players stake into the vault and rip; the higher total pull wins **every** card into their Portfolio.

## Repository layout

| Path | What |
|------|------|
| `contracts/src/PacksVault.sol` | The vault contract — the whole economy & safety model |
| `contracts/` | Compile/verify scripts, deployed addresses (`deployments.json`), pool config & odds (`pools.json`) |
| `backend/` | API + keeper + on-chain reader (Node, no framework). All secrets are read from a local `.env`. |
| `frontend/` | The app (vanilla JS/CSS, served static) |

## Security & secrets

All keys and configuration live **only** in a local, gitignored `.env` — **no private keys, RPC keys, or webhooks are in this repo or its history.** The code reads any key it needs from that local environment at runtime; nothing in this repo contains a private key, RPC endpoint, or webhook.

Found a security issue? Please open an issue.

## $PACKS token

$PACKS is deflationary — a share of platform volume market-buys and burns it. The trading tax (**3% buy / 3% sell**) funds the **house vault** (customer payouts), **marketing**, and **development**. Full tokenomics and odds are documented at [rippacks.fun → Docs](https://rippacks.fun/#docs).

---

*Not financial advice. Tokenized equities and their availability depend on Robinhood Chain. Play responsibly.*
