# Provable Fairness — PACKS

Every pack draw on [rippacks.fun](https://rippacks.fun) is **provably fair** via on-chain
commit‑reveal. You don't have to trust us — you can recompute your own pull and confirm it
matches the card the contract minted.

## How it works

1. **Commit (before your rip exists).** For each round the keeper generates a random 32‑byte
   `serverSeed` and posts `commitSeed(round, keccak256(serverSeed))` **on‑chain**. The seed itself
   stays hidden while the round is live, so nobody — including us — can predict or reshape draws.

2. **Draw (derived, not privately rolled).** Your pull is derived deterministically:

   ```
   base   = keccak256(serverSeed, round, requestId, yourRipBlockHash)
   stream = keccak256(base, 0), keccak256(base, 1), …   → uniform floats in [0,1)
   ```

   That stream feeds the **exact published odds** (see `backend/game.mjs`). The block hash of the
   block your `openPack` landed in is unknown at commit time, which makes the draw **ungrindable** —
   we can't pick a seed to cheat a specific rip.

3. **Reveal (after the round closes).** The keeper posts `revealSeed(round, serverSeed)`. The
   contract rejects it unless `keccak256(serverSeed) == seedCommit[round]`, so the revealed seed is
   provably the one committed up front.

4. **Verify (anyone, anytime).** Recompute the draw from the revealed seed and confirm it matches
   the on‑chain `PullFilled` card. If it ever didn't, that would be provable, permanently.

## Verify a pull yourself

The verifier runs **entirely in your browser** — open any pull on the site and hit
**🛡️ Fairness Txn**, or read the code:

- [`frontend/fairverify.js`](frontend/fairverify.js) — the client‑side verifier. It reads your
  pull's **tier and block hash straight from the chain**, reads the **on‑chain `seedCommit(round)`**
  (never trusting our backend for it), recomputes the draw, and compares it to the on‑chain card.
- [`backend/fairness.mjs`](backend/fairness.mjs) — the server side: seed rounds, commit/reveal, and
  the exact derivation (`fillHash`, `seededStream`) that `fairverify.js` mirrors byte‑for‑byte.
- [`backend/game.mjs`](backend/game.mjs) — the draw engine: the published odds, value ranges, and
  `draw()`. The same numbers are served live at `https://rippacks.fun/fairness/params`.
- [`contracts/src/PacksVault.sol`](contracts/src/PacksVault.sol) — the on‑chain vault with
  `commitSeed` / `revealSeed`.

Per‑pull data (round, on‑chain commit tx, revealed seed, reveal tx, block hash) is served at
`https://rippacks.fun/fair/<requestId>`.

## What this proves (and what it doesn't)

This is the **verifiable** tier: the algorithm is public, the seed is committed on‑chain before the
round's rips exist, and every draw is reproducible — so cheating is **catchable after the fact** by
recomputation. It relies on the keeper honestly filling each request against the committed seed;
because the seed is committed on‑chain first and mixed with an unpredictable block hash, a cheated
result is provable. A stronger **enforced** tier (the contract itself checking each fill against the
seed) is possible as a future contract upgrade.

## Contract

- **PacksVault:** `0xAB8480c3eD8b1A2577d426d1498A4D307e38ce3b`
  ([Blockscout](https://robinhoodchain.blockscout.com/address/0xAB8480c3eD8b1A2577d426d1498A4D307e38ce3b))
- **Chain:** Robinhood Chain (id `4663`)
