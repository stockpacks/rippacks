/* Server-authoritative store — the browser can no longer edit balances/inventory.
   Uses node:sqlite (built into Node 24). Swap the connection string for Postgres
   at scale; the query surface below is intentionally small and portable. */
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const db = new DatabaseSync(path.join(DIR, 'packs.db'));
db.exec('PRAGMA journal_mode = WAL');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  address    TEXT PRIMARY KEY,          -- lowercase wallet address
  balance    REAL NOT NULL DEFAULT 0,   -- USDG credited to the in-app vault
  created_at INTEGER NOT NULL,
  nonce      TEXT                        -- current SIWE login nonce
);
CREATE TABLE IF NOT EXISTS cards (
  id       TEXT PRIMARY KEY,
  address  TEXT NOT NULL,
  ticker   TEXT NOT NULL,
  company  TEXT,
  rarity   TEXT NOT NULL,
  value    REAL NOT NULL,               -- USD value at pull time
  tier     TEXT,
  status   TEXT NOT NULL DEFAULT 'held', -- held | sold | withdrawing | withdrawn
  ts       INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cards_addr ON cards(address, status);
CREATE TABLE IF NOT EXISTS txns (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  address TEXT NOT NULL,
  kind    TEXT NOT NULL,                 -- deposit | open | sell | withdraw | duel
  amount  REAL NOT NULL,                 -- +credit / -debit USDG
  meta    TEXT,                          -- json
  chain_tx TEXT,                         -- on-chain hash when settled
  ts      INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS deposits_seen (
  tx_hash TEXT PRIMARY KEY               -- USDG→treasury transfers already credited
);
CREATE TABLE IF NOT EXISTS app_stats (
  id           INTEGER PRIMARY KEY CHECK(id=1),
  packs_ripped INTEGER NOT NULL DEFAULT 0,
  stock_paid   REAL NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS suggestions (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  ip      TEXT,                          -- for the 1/hour anti-spam window
  wallet  TEXT,                          -- attached if the sender was signed in
  message TEXT NOT NULL,
  ts      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_suggest_ip ON suggestions(ip, ts);
CREATE TABLE IF NOT EXISTS duels (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  tier       TEXT NOT NULL,
  qty        INTEGER NOT NULL,
  stake      REAL NOT NULL,
  host       TEXT NOT NULL,          -- lowercase creator address
  host_tx    TEXT,
  opp        TEXT,
  opp_tx     TEXT,
  status     TEXT NOT NULL,          -- open | matched | settled | cancelled
  host_roll  TEXT,                   -- json {pulls,total}
  opp_roll   TEXT,
  winner     TEXT,
  payout     REAL,
  start_at   INTEGER,                -- ms epoch the synced reveal begins
  reveal_ms  INTEGER,
  settled    INTEGER NOT NULL DEFAULT 0,
  payout_tx  TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_duels_status ON duels(status, created_at);
`);

/* seed the site-wide hero stats once, at the launch floor — totals only ever increase from here */
db.prepare('INSERT OR IGNORE INTO app_stats(id, packs_ripped, stock_paid) VALUES(1, 104, 1318.42)').run();

/* migration: loyalty points per wallet (added after the users table shipped) */
if (!db.prepare("PRAGMA table_info(users)").all().some(c => c.name === 'points')) {
  db.exec('ALTER TABLE users ADD COLUMN points INTEGER NOT NULL DEFAULT 0');
}
/* migration: duel winnings held in-app until the winner withdraws to their wallet */
if (!db.prepare("PRAGMA table_info(users)").all().some(c => c.name === 'duel_winnings')) {
  db.exec('ALTER TABLE users ADD COLUMN duel_winnings REAL NOT NULL DEFAULT 0');
}
/* migration: the cardIds a duel awarded the winner (so they can sell exactly their winnings) */
if (!db.prepare("PRAGMA table_info(duels)").all().some(c => c.name === 'awarded_cards')) {
  db.exec('ALTER TABLE duels ADD COLUMN awarded_cards TEXT');
}
/* migration: chosen display username (unique, case-insensitive) + when it was last set (24h lock) */
if (!db.prepare("PRAGMA table_info(users)").all().some(c => c.name === 'username')) {
  db.exec('ALTER TABLE users ADD COLUMN username TEXT');
  db.exec('ALTER TABLE users ADD COLUMN username_set_at INTEGER NOT NULL DEFAULT 0');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users(username COLLATE NOCASE) WHERE username IS NOT NULL');
}

const now = () => Date.now();

export const DB = {
  raw: db,

  getUser(address) {
    const a = address.toLowerCase();
    let u = db.prepare('SELECT * FROM users WHERE address=?').get(a);
    if (!u) { db.prepare('INSERT INTO users(address,balance,created_at) VALUES(?,?,?)').run(a, 0, now()); u = db.prepare('SELECT * FROM users WHERE address=?').get(a); }
    return u;
  },
  setNonce(address, nonce) { this.getUser(address); db.prepare('UPDATE users SET nonce=? WHERE address=?').run(nonce, address.toLowerCase()); },
  getNonce(address) { const u = db.prepare('SELECT nonce FROM users WHERE address=?').get(address.toLowerCase()); return u && u.nonce; },

  balance(address) { return this.getUser(address).balance; },
  credit(address, amount, kind, meta, chainTx) {
    const a = address.toLowerCase(); this.getUser(a);
    db.prepare('UPDATE users SET balance = balance + ? WHERE address=?').run(amount, a);
    db.prepare('INSERT INTO txns(address,kind,amount,meta,chain_tx,ts) VALUES(?,?,?,?,?,?)').run(a, kind, amount, meta ? JSON.stringify(meta) : null, chainTx || null, now());
    return this.balance(a);
  },
  debit(address, amount, kind, meta) {
    const a = address.toLowerCase(); const bal = this.balance(a);
    if (bal < amount) throw new Error('insufficient balance');
    return this.credit(a, -amount, kind, meta);
  },

  addCard(address, c) {
    const id = 'c' + now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);
    db.prepare('INSERT INTO cards(id,address,ticker,company,rarity,value,tier,status,ts) VALUES(?,?,?,?,?,?,?,?,?)')
      .run(id, address.toLowerCase(), c.ticker, c.company || '', c.rarity, c.value, c.tier || '', 'held', now());
    return { id, ...c, status: 'held' };
  },
  inventory(address) { return db.prepare("SELECT * FROM cards WHERE address=? AND status='held' ORDER BY ts DESC").all(address.toLowerCase()); },
  getCard(address, id) { return db.prepare("SELECT * FROM cards WHERE id=? AND address=? AND status='held'").get(id, address.toLowerCase()); },
  setCardStatus(id, status, chainTx) { db.prepare('UPDATE cards SET status=? WHERE id=?').run(status, id); if (chainTx) db.prepare("UPDATE cards SET id=id").run(); },

  depositSeen(hash) { return !!db.prepare('SELECT 1 FROM deposits_seen WHERE tx_hash=?').get(hash); },
  markDeposit(hash) { db.prepare('INSERT OR IGNORE INTO deposits_seen(tx_hash) VALUES(?)').run(hash); },
  /* ATOMIC claim of a payment txHash — returns true ONLY for the first/only caller.
     The INSERT is synchronous + UNIQUE(tx_hash), so N concurrent verifyPayment() calls
     with the same hash can't all pass (closes the replay-race treasury drain). */
  claimDeposit(hash) { return db.prepare('INSERT OR IGNORE INTO deposits_seen(tx_hash) VALUES(?)').run(hash).changes === 1; },
  releaseDeposit(hash) { db.prepare('DELETE FROM deposits_seen WHERE tx_hash=?').run(hash); }, // free the claim if the payment turns out invalid

  /* site-wide hero stats — bumped exactly once per keeper-filled rip, never decrease */
  stats() {
    const s = db.prepare('SELECT packs_ripped, stock_paid FROM app_stats WHERE id=1').get();
    return { packsRipped: s.packs_ripped, stockPaid: Math.round(s.stock_paid * 100) / 100 };
  },
  bumpStats(packs, paid) {
    db.prepare('UPDATE app_stats SET packs_ripped = packs_ripped + ?, stock_paid = ROUND(stock_paid + ?, 2) WHERE id=1')
      .run(Math.max(0, Math.round(packs) || 0), Math.max(0, +paid || 0));
    return this.stats();
  },

  /* ── duels (persistent lobbies; survive restarts) ── */
  _duelRow(r) {
    if (!r) return null;
    return { id: r.id, tier: r.tier, qty: r.qty, stake: r.stake, host: r.host, hostTx: r.host_tx,
      opp: r.opp, oppTx: r.opp_tx, status: r.status,
      hostRoll: r.host_roll ? JSON.parse(r.host_roll) : null, oppRoll: r.opp_roll ? JSON.parse(r.opp_roll) : null,
      winner: r.winner, payout: r.payout, startAt: r.start_at, revealMs: r.reveal_ms,
      settled: !!r.settled, payoutTx: r.payout_tx, awardedCards: r.awarded_cards ? JSON.parse(r.awarded_cards) : null, createdAt: r.created_at };
  },
  duelInsert({ tier, qty, stake, host, hostTx }) {
    const r = db.prepare('INSERT INTO duels(tier,qty,stake,host,host_tx,status,created_at) VALUES(?,?,?,?,?,?,?)')
      .run(tier, qty, stake, host.toLowerCase(), hostTx || null, 'open', now());
    return Number(r.lastInsertRowid);
  },
  duelGet(id) { return this._duelRow(db.prepare('SELECT * FROM duels WHERE id=?').get(Number(id))); },
  duelOpen(cutoff = 0) { return db.prepare("SELECT * FROM duels WHERE status='open' AND created_at > ? ORDER BY created_at DESC").all(cutoff).map(r => this._duelRow(r)); },
  duelExpiredOpen(cutoff) { return db.prepare("SELECT * FROM duels WHERE status='open' AND created_at <= ?").all(cutoff).map(r => this._duelRow(r)); },
  duelMatchedUnsettled() { return db.prepare("SELECT * FROM duels WHERE status='matched' AND settled=0").all().map(r => this._duelRow(r)); },
  duelActiveCount() { return db.prepare("SELECT COUNT(*) c FROM duels WHERE status IN('open','matched')").get().c; },
  /* atomic state transitions — each returns true for exactly ONE caller (race-safe, no double refund/pay) */
  duelClaimJoin(id, opp) { return db.prepare("UPDATE duels SET opp=?, status='matched' WHERE id=? AND status='open' AND host<>?").run(opp.toLowerCase(), Number(id), opp.toLowerCase()).changes === 1; },
  duelClaimCancel(id, host) { return db.prepare("UPDATE duels SET status='cancelled' WHERE id=? AND status='open' AND host=?").run(Number(id), host.toLowerCase()).changes === 1; },
  duelClaimSettle(id) { return db.prepare("UPDATE duels SET settled=1 WHERE id=? AND status='matched' AND settled=0").run(Number(id)).changes === 1; },
  /* general field update (camelCase → column); used to record rolls/winner/payout after a claim */
  duelUpdate(id, f) {
    const col = { hostTx: 'host_tx', oppTx: 'opp_tx', hostRoll: 'host_roll', oppRoll: 'opp_roll', startAt: 'start_at', revealMs: 'reveal_ms', payoutTx: 'payout_tx', awardedCards: 'awarded_cards' };
    const sets = [], vals = [];
    for (const [k, v] of Object.entries(f)) {
      let val = v;
      if (k === 'hostRoll' || k === 'oppRoll' || k === 'awardedCards') val = v == null ? null : JSON.stringify(v);
      else if (k === 'settled') val = v ? 1 : 0;
      sets.push(`${col[k] || k}=?`); vals.push(val);
    }
    if (!sets.length) return;
    vals.push(Number(id));
    db.prepare(`UPDATE duels SET ${sets.join(',')} WHERE id=?`).run(...vals);
  },

  /* ── usernames (unique, case-insensitive; 24h change lock) ── */
  username(addr) { const u = db.prepare('SELECT username FROM users WHERE address=?').get((addr || '').toLowerCase()); return (u && u.username) || null; },
  usernameSetAt(addr) { const u = db.prepare('SELECT username_set_at FROM users WHERE address=?').get((addr || '').toLowerCase()); return (u && u.username_set_at) || 0; },
  /* who owns this name (case-insensitive), or null */
  usernameOwner(name) { const r = db.prepare('SELECT address FROM users WHERE username = ? COLLATE NOCASE').get(name); return r ? r.address : null; },
  setUsername(addr, name) {
    const a = (addr || '').toLowerCase(); this.getUser(a);
    db.prepare('UPDATE users SET username=?, username_set_at=? WHERE address=?').run(name, now(), a);
    return name;
  },

  /* suggestion box — one per IP per hour is enforced against this timestamp */
  lastSuggestionAt(ip) { const r = db.prepare('SELECT ts FROM suggestions WHERE ip=? ORDER BY ts DESC LIMIT 1').get(ip); return r ? r.ts : 0; },
  addSuggestion({ ip, wallet, message }) {
    db.prepare('INSERT INTO suggestions(ip,wallet,message,ts) VALUES(?,?,?,?)').run(ip || null, wallet ? wallet.toLowerCase() : null, message, now());
  },

  /* loyalty points (earned per rip; persisted per wallet) */
  points(address) { return this.getUser(address).points || 0; },
  addPoints(address, n) {
    const a = address.toLowerCase(); this.getUser(a);
    db.prepare('UPDATE users SET points = points + ? WHERE address=?').run(Math.round(n) || 0, a);
    return this.points(a);
  },
};
