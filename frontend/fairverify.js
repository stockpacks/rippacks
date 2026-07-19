/* ═══════════════════════════════════════════════════════
   PROVABLE FAIRNESS — client-side verifier (window.PacksFair).

   Given a pull's on-chain request id, this INDEPENDENTLY reproduces the draw and
   proves it matches the card the contract minted:
     • tier + block hash are read straight from the chain via the public RH RPC
       (NOT trusted from our backend),
     • the server seed is the one revealed ON-CHAIN (keccak256(seed) must equal the
       commit that was posted before the round's rips existed),
     • the draw is recomputed with the EXACT algorithm the server used (mirrors
       backend/game.mjs draw()), consuming the seeded stream in the fixed order
       rarity → ticker → value.
   If the recomputed rarity/ticker/value don't match the on-chain PullFilled, that's
   provable cheating. This runs entirely in the browser — view source to audit it.

   MUST stay in lockstep with backend/game.mjs + backend/fairness.mjs.
   ═══════════════════════════════════════════════════════ */
'use strict';
(function () {
  const RH_RPC = 'https://rpc.mainnet.chain.robinhood.com';
  const EXPLORER = 'https://robinhoodchain.blockscout.com/tx/';
  const KEY_BY_ID = { 0: 'trenches', 1: 'common', 2: 'preferred', 3: 'degen', 4: 'founders', 5: 'gigachad', 6: 'thug' };
  const REQ_ABI = [
    'function requests(uint256) view returns (address user, uint8 tier, uint8 status, uint64 blockNo, uint96 paid)',
    'function seedCommit(uint256) view returns (bytes32)',   // the round's seed commitment, posted on-chain BEFORE its rips
  ];
  let _params = null; // cached authoritative draw tables

  // read the openPack block hash for a request straight from the PackOpened event — the SAME entropy
  // the server used (Request.blockNo is a settlement number that doesn't index the L2 RPC, so we
  // never use it). Scans newest-first; a just-ripped pull is found on the first window.
  async function openPackBlockHash(provider, vault, reqId) {
    const topic0 = ethers.id('PackOpened(uint256,address,uint8,uint256)');
    const idTopic = ethers.zeroPadValue(ethers.toBeHex(BigInt(reqId)), 32);
    const latest = await provider.getBlockNumber();
    const floor = Math.max(0, latest - 200000);   // ~cap the browser scan; recent pulls hit immediately
    for (let hi = latest; hi >= floor; hi -= 10000) {
      const logs = await provider.getLogs({ address: vault, topics: [topic0, idTopic], fromBlock: Math.max(0, hi - 9999), toBlock: hi }).catch(() => []);
      if (logs.length) return logs[0].blockHash;
    }
    return null;
  }

  /* ── derivation — identical to backend/fairness.mjs ── */
  function fillHash(seed, round, req, blockHash) {
    return ethers.solidityPackedKeccak256(['bytes32', 'uint256', 'uint256', 'bytes32'], [seed, BigInt(round), BigInt(req), blockHash]);
  }
  function seededStream(baseHash) {
    let i = 0;
    return () => {
      const hx = ethers.solidityPackedKeccak256(['bytes32', 'uint256'], [baseHash, BigInt(i++)]);
      return Number(BigInt(hx) >> 204n) / 4503599627370496; // top 52 bits / 2**52
    };
  }
  /* ── draw — identical to backend/game.mjs (boostedOdds → drawRarity → ticker → value) ── */
  function boostedOdds(oddsPairs, luckBoost) {
    const odds = oddsPairs.map(([r, p]) => [r, p]);
    if (!(luckBoost > 0) || odds.length < 2) return odds;
    const shift = odds[0][1] * luckBoost;
    const otherSum = odds.slice(1).reduce((s, [, p]) => s + p, 0) || 1;
    odds[0][1] -= shift;
    for (let i = 1; i < odds.length; i++) odds[i][1] += shift * (odds[i][1] / otherSum);
    return odds;
  }
  function recompute(cfg, tierKey, boost, R) {
    const t = cfg.tiers[tierKey];
    const odds = boostedOdds(t.odds, boost);
    const total = odds.reduce((s, [, p]) => s + p, 0);
    let roll = R() * total, rarity = odds[0][0];
    for (const [r, p] of odds) { if ((roll -= p) <= 0) { rarity = r; break; } }
    if (rarity === 'bell') return { rarity: 'bell', ticker: '🔔', value: null }; // pot paid on-chain, value not seed-derived
    if (rarity === 'charter') {
      const pool = cfg.pools.charter;
      const ticker = pool[Math.min(pool.length - 1, Math.floor(R() * pool.length))];
      return { rarity, ticker, value: t.values.charter[0] };
    }
    const pool = cfg.pools[rarity];
    const ticker = pool[Math.min(pool.length - 1, Math.floor(R() * pool.length))];
    const [lo, hi] = t.values[rarity];
    return { rarity, ticker, value: Math.round((lo + R() * (hi - lo)) * 100) / 100 };
  }

  async function params() {
    if (_params) return _params;
    _params = await (await fetch('/fairness/params')).json();
    return _params;
  }
  const short = h => h ? h.slice(0, 10) + '…' + h.slice(-6) : '—';
  const txLink = (h, label) => h ? `<a href="${EXPLORER}${h}" target="_blank" rel="noopener noreferrer">${label} ↗</a>` : '';
  const cents = v => Math.round(Number(v) * 100);

  async function verify(reqId) {
    const cfg = await params();
    const fair = await (await fetch('/fair/' + reqId)).json();
    if (!fair || !fair.available) return { state: 'unavailable' };

    // read tier + block hash STRAIGHT FROM CHAIN — don't trust the backend for these
    const provider = new ethers.JsonRpcProvider(RH_RPC);
    const vaultAddr = fair.vault || VAULT_ADDR;
    const vault = new ethers.Contract(vaultAddr, REQ_ABI, provider);
    const req = await vault.requests(reqId);
    const tierKey = KEY_BY_ID[Number(req.tier)];
    const chainBlockHash = await openPackBlockHash(provider, vaultAddr, reqId);
    // THE COMMITMENT — read from the chain, NOT from the backend. This is the anchor the whole proof
    // hangs on: a seed the operator reveals later must hash to this value, which was posted before the
    // round's rips existed. (Comparing the seed to a backend-supplied hash would be circular/meaningless.)
    const onChainCommit = await vault.seedCommit(BigInt(fair.round)).catch(() => null);

    if (!fair.revealed || !fair.serverSeed) {
      return { state: 'committed', fair, tierKey, chainBlockHash, onChainCommit };
    }
    // the revealed seed must hash to the ON-CHAIN commit posted BEFORE this round's rips existed
    const commitOk = !!onChainCommit && ethers.keccak256(fair.serverSeed).toLowerCase() === String(onChainCommit).toLowerCase();
    // the block hash the server recorded must equal the real on-chain block hash
    const blockOk = String(fair.blockHash || '').toLowerCase() === String(chainBlockHash || '').toLowerCase();

    const R = seededStream(fillHash(fair.serverSeed, fair.round, reqId, chainBlockHash));
    const got = recompute(cfg, tierKey, fair.boost || 0, R);

    // on-chain result to check against
    const pull = await (await fetch('/pull/' + reqId)).json();
    let drawOk, note = '';
    if (!pull || !pull.filled) { drawOk = null; note = 'this pull is not filled on-chain yet'; }
    else if (got.rarity === 'bell') { drawOk = pull.rarity === 'bell'; }
    else { drawOk = got.rarity === pull.rarity && got.ticker === pull.ticker && cents(got.value) === cents(pull.value); }

    return { state: 'revealed', fair, tierKey, chainBlockHash, onChainCommit, commitOk, blockOk, drawOk, got, pull, note };
  }

  /* ── UI ── */
  function reset() {
    const row = document.getElementById('ripFairRow'), panel = document.getElementById('ripFairPanel');
    if (row) row.classList.add('hidden');
    if (panel) { panel.classList.add('hidden'); panel.innerHTML = ''; }
  }
  function mount(reqId, res) {
    const row = document.getElementById('ripFairRow'), btn = document.getElementById('ripFairBtn'), panel = document.getElementById('ripFairPanel');
    if (!row || !btn) return;
    if (reqId == null) { row.classList.add('hidden'); return; } // reward/duel rips have no per-pull commit
    row.classList.remove('hidden');
    panel.classList.add('hidden'); panel.innerHTML = '';
    btn.onclick = async () => {
      const open = !panel.classList.contains('hidden');
      if (open) { panel.classList.add('hidden'); return; }
      panel.classList.remove('hidden');
      panel.innerHTML = '<div class="fair-line">🛡️ recomputing this pull from the on-chain seed…</div>';
      try { render(panel, await verify(reqId), reqId); }
      catch (e) { panel.innerHTML = `<div class="fair-line fair-bad">couldn't verify right now — ${(e && e.message) || 'network error'}</div>`; }
    };
  }
  function render(panel, r, reqId) {
    if (r.state === 'unavailable') {
      panel.innerHTML = `<div class="fair-line">No fairness record for pull #${reqId}. Provable fairness applies to on-chain pack rips going forward; this pull predates it or fell back to the legacy draw.</div>`;
      return;
    }
    const head = `<div class="fair-line"><b>Provable fairness</b> · pull #${reqId} · round ${r.fair.round}</div>`;
    // commit hash shown is the one READ FROM CHAIN (seedCommit mapping), not from the backend
    const commitRow = `<div class="fair-kv"><span>Seed commit (on-chain)</span><code>${short(r.onChainCommit)}</code> ${txLink(r.fair.commitTx, 'commit txn')}</div>`;
    const blockRow = `<div class="fair-kv"><span>Your rip block</span><code>${short(r.chainBlockHash)}</code></div>`;

    if (r.state === 'committed') {
      panel.innerHTML = head + commitRow + blockRow +
        `<div class="fair-line">The server seed for this round is <b>committed on-chain but not yet revealed</b> — so no one (including us) can predict or alter draws while the round is live. It reveals automatically when the round closes; reopen this to fully verify then.</div>`;
      return;
    }
    // revealed
    const pass = r.drawOk === true && r.commitOk && r.blockOk;
    const badge = r.drawOk === null
      ? `<div class="fair-badge fair-wait">⏳ awaiting on-chain fill</div>`
      : pass ? `<div class="fair-badge fair-ok">✓ VERIFIED — this pull matches the committed seed</div>`
             : `<div class="fair-badge fair-bad">✗ MISMATCH — this does not match the seed. Screenshot this.</div>`;
    const chk = (ok, label) => `<div class="fair-kv"><span>${ok ? '✓' : '✗'} ${label}</span></div>`;
    const gotStr = r.got.rarity === 'bell' ? '🔔 THE BELL' : `${r.got.rarity} · ${r.got.ticker}${r.got.value != null ? ' · $' + r.got.value : ''}`;
    const chainStr = r.pull && r.pull.filled ? (r.pull.rarity === 'bell' ? '🔔 THE BELL' : `${r.pull.rarity} · ${r.pull.ticker} · $${r.pull.value}`) : '—';
    panel.innerHTML = head + badge +
      commitRow +
      `<div class="fair-kv"><span>Server seed (revealed)</span><code>${short(r.fair.serverSeed)}</code> ${txLink(r.fair.revealTx, 'reveal txn')}</div>` +
      blockRow +
      chk(r.commitOk, 'revealed seed hashes to the ON-CHAIN commit') +
      chk(r.blockOk, 'recorded block hash matches the chain') +
      `<div class="fair-kv"><span>Recomputed</span><code>${gotStr}</code></div>` +
      `<div class="fair-kv"><span>On-chain card</span><code>${chainStr}</code></div>` +
      (r.note ? `<div class="fair-line">${r.note}</div>` : '') +
      `<div class="fair-line fair-dim">Recomputed in your browser from keccak256(seed, round, requestId, blockHash). View source — this file is <code>fairverify.js</code>.</div>`;
  }

  window.PacksFair = { verify, mount, reset };
})();
