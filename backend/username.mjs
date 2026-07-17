/* Username validation: 3–15 chars, letters/numbers/underscore only, plus a blacklist for
   hard slurs (normalized to resist leetspeak / repeats / separators) and reserved /
   impersonation names. Kept intentionally strict for a public leaderboard-style handle. */

// exact-match reserved (the whole username can't BE one of these)
const RESERVED_EXACT = ['packs', 'rippacks', 'bell', 'vault', 'treasury', 'team', 'staff', 'owner', 'system', 'root', 'mod', 'null', 'undefined', 'robinhood', 'vlad'];
// impersonation terms the username can't CONTAIN
const RESERVED_SUBSTR = ['packsdev', 'packsofficial', 'packsteam', 'official', 'administrator', 'admin', 'moderator', 'support'];
// severe slurs — blocked as substrings after normalization
const SLURS = ['nigger', 'nigga', 'nigga', 'faggot', 'chink', 'spic', 'kike', 'coon', 'wetback', 'tranny', 'beaner', 'retard'];

/* fold common evasion: leetspeak → letters, drop non-letters, collapse 3+ repeats. `1` is ambiguous
   (i OR l), so we return BOTH readings — check reserved words against each (catches vau1t AND adm1n). */
function normVariants(s) {
  const base = String(s).toLowerCase()
    .replace(/@/g, 'a').replace(/\$/g, 's').replace(/0/g, 'o')
    .replace(/3/g, 'e').replace(/4/g, 'a').replace(/5/g, 's').replace(/7/g, 't');
  const fold = x => x.replace(/[^a-z]/g, '').replace(/(.)\1{2,}/g, '$1$1');
  return [...new Set([fold(base.replace(/1/g, 'i')), fold(base.replace(/1/g, 'l'))])];
}
const normalize = s => normVariants(s)[0];   // primary reading (1→i), for RESERVED_SUBSTR word-folding

export function validateUsername(raw) {
  const name = String(raw == null ? '' : raw).trim();
  if (name.length < 3) return { ok: false, reason: 'Username must be at least 3 characters.' };
  if (name.length > 15) return { ok: false, reason: 'Username must be 15 characters or fewer.' };
  if (!/^[A-Za-z0-9_]+$/.test(name)) return { ok: false, reason: 'Only letters, numbers and underscores.' };
  const low = name.toLowerCase(), norms = normVariants(name);
  // check EVERY leet reading, or R0binhood / 0wner / vau1t slip past the brand + slur blacklists
  if (RESERVED_EXACT.includes(low) || norms.some(n => RESERVED_EXACT.includes(n))) return { ok: false, reason: 'That username is reserved.' };
  for (const w of RESERVED_SUBSTR) { const nw = normalize(w); if (norms.some(n => n.includes(nw))) return { ok: false, reason: 'That username is reserved.' }; }
  if (norms.some(n => n.includes('robinhood'))) return { ok: false, reason: 'That username is reserved.' };   // no Robinhood impersonation
  for (const w of SLURS) if (norms.some(n => n.includes(w))) return { ok: false, reason: 'That username isn’t allowed.' };
  return { ok: true, name };
}
