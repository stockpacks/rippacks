# PACKS backend

Server-authoritative economy. Balances and inventory live in the DB here, **not** in the
browser — a hacked client can request an open, it can't fabricate a CHARTER or edit its balance.

## Stack
- **Node 24** (`node:http`, `node:sqlite` built in — no external DB to install)
- **ethers v6** — wallet-signature auth + on-chain settlement
- SQLite file: `backend/packs.db` (WAL). Swap for Postgres at scale; the query surface is small.

## Run (local)
```bash
cd backend
npm install
cp .env.example .env        # fill JWT_SECRET at minimum
DEV_FAUCET=1 npm start      # http://127.0.0.1:8787  (faucet on = local testing only)
node test-flow.mjs          # end-to-end smoke test
```
Frontend runs separately on `:8080` (`node serve.mjs` from the project root) and calls this API.

## Endpoints
| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/auth/nonce` | – | get a nonce + message to sign |
| POST | `/auth/verify` | – | submit signature → session token |
| GET  | `/me` | ✓ | balance + inventory |
| POST | `/pack/open` | ✓ | debit, roll server-side, add card |
| POST | `/card/sell` | ✓ | sell back (90%, or 91% with `instant:true`) |
| POST | `/card/withdraw` | ✓ | swap USDG→stock, deliver to wallet |
| GET  | `/config` | – | treasury, USDG, chain id, per-tier EV |

Auth = `Authorization: Bearer <token>` from `/auth/verify`.

## Settlement (the money layer)
`chain.mjs` handles both directions:
- **Deposits in** — `scanDeposits(fromBlock,toBlock)` watches USDG `Transfer → treasury` and credits the sender.
- **Withdrawals out** — `withdrawStock(user, ticker, usd)` swaps USDG→stock via the Uniswap **v4 Universal Router**
  and forwards the stock to the user's wallet.

All on-chain writes are **gated behind `LIVE_SETTLEMENT=1`**. Until then, withdrawals return
`{status:'pending'}` and no real funds move. Turn it on only after the checklist below is done.

## Go-live checklist (what still needs real values)
1. **Working RPC** — the public RH-chain RPC 403s non-browser clients. Get a keyed/self-hosted RPC → `RPC_URL`.
2. **Treasury key** — a dedicated hot wallet, funded with USDG (payouts) + ETH (gas) → `SIGNER_KEY`.
3. **Universal Router** — confirm the v4-capable router address on RH chain → `UNIVERSAL_ROUTER`.
4. **Stock pools** — discover the USDG/stock v4 pools (token, fee, tickSpacing, hooks) → `STOCK_TOKENS`.
5. Flip `LIVE_SETTLEMENT=1`, test one small withdrawal, then open to users.
