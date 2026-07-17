/* Sign-In-With-Ethereum. A user proves they own a wallet by signing a nonce.
   No passwords. The signed session token is what gates every money endpoint. */
import crypto from 'node:crypto';
import { verifyMessage } from 'ethers';
import { DB } from './db.mjs';

/* SECRET must be a real, private value. The shipped .env placeholder is PUBLIC (it's in the repo),
   so treat it — and any unset/too-short value — as "no secret" and fall back to a random per-restart
   key. That makes the placeholder unforgeable (nobody can derive our HMAC key), at the cost of
   sessions dropping on restart. Set JWT_SECRET=`openssl rand -hex 32` in prod to keep sessions. */
const PLACEHOLDER = 'packs-prod-change-me-to-a-long-random-string';
let SECRET = process.env.JWT_SECRET;
if (!SECRET || SECRET === PLACEHOLDER || SECRET.length < 24) {
  console.warn('⚠  JWT_SECRET is unset/placeholder/too-short — using a RANDOM per-restart secret (sessions drop on restart). Set JWT_SECRET to `openssl rand -hex 32` for production.');
  SECRET = crypto.randomBytes(32).toString('hex');
}
const SESSION_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

export function issueNonce(address) {
  const nonce = crypto.randomBytes(16).toString('hex');
  DB.setNonce(address, nonce);
  return nonce;
}

export function loginMessage(address, nonce) {
  return `Sign in to PACKS.\n\nWallet: ${address}\nNonce: ${nonce}\n\nThis only proves you own this wallet. It costs no gas and moves no funds.`;
}

/* verify the signature, then mint a session token */
export function verifyLogin(address, signature) {
  const nonce = DB.getNonce(address);
  if (!nonce) throw new Error('no pending nonce — request one first');
  const recovered = verifyMessage(loginMessage(address, nonce), signature);
  if (recovered.toLowerCase() !== address.toLowerCase()) throw new Error('signature does not match address');
  DB.setNonce(address, crypto.randomBytes(16).toString('hex')); // burn the nonce
  return signToken(address.toLowerCase());
}

/* tiny stateless HMAC token: base64(payload).hmac */
function signToken(address) {
  const payload = Buffer.from(JSON.stringify({ a: address, e: Date.now() + SESSION_MS })).toString('base64url');
  const sig = crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}
export function verifyToken(token) {
  if (!token || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  const expect = crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
  // length-guard BEFORE timingSafeEqual — mismatched lengths throw (→ 500); a bad token must be a clean 401
  const sigBuf = Buffer.from(sig || '', 'utf8'), expBuf = Buffer.from(expect, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  try {
    const { a, e } = JSON.parse(Buffer.from(payload, 'base64url').toString());
    if (Date.now() > e) return null;
    return a;
  } catch { return null; }
}
