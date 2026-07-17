/* End-to-end smoke test: sign in with a throwaway wallet, faucet, open packs, sell. */
import { ethers } from 'ethers';
const API = 'http://127.0.0.1:8787';
const post = (p, body, token) => fetch(API + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body || {}) }).then(r => r.json());
const get = (p, token) => fetch(API + p, { headers: token ? { Authorization: 'Bearer ' + token } : {} }).then(r => r.json());

const w = ethers.Wallet.createRandom();
console.log('test wallet', w.address);

const { message } = await post('/auth/nonce', { address: w.address });
const sig = await w.signMessage(message);
const { token } = await post('/auth/verify', { address: w.address, signature: sig });
console.log('signed in, token len', token.length);

await post('/dev/faucet', { amount: 5000 }, token);
let me = await get('/me', token);
console.log('balance after faucet', me.balance);

const tally = {};
for (let i = 0; i < 20; i++) {
  const r = await post('/pack/open', { tier: 'degen' }, token);
  const key = r.result.rarity;
  tally[key] = (tally[key] || 0) + 1;
}
me = await get('/me', token);
console.log('after 20 degen opens ($50 each):');
console.log('  rarities', tally);
console.log('  balance', me.balance.toFixed(2), '| inventory', me.inventory.length, 'cards worth', me.invValue.toFixed(2));

// sell the first card back at 90%
if (me.inventory.length) {
  const sold = await post('/card/sell', { id: me.inventory[0].id }, token);
  console.log('sold one card:', sold.got, '→ balance', sold.balance.toFixed(2));
}

// try withdraw (settlement disabled → should be pending)
if (me.inventory.length > 1) {
  const wd = await post('/card/withdraw', { id: me.inventory[1].id }, token);
  console.log('withdraw:', wd.status, '—', wd.reason || wd.txHash);
}

// verify anti-cheat: a request with no token is rejected
const noauth = await post('/pack/open', { tier: 'gigachad' });
console.log('unauth open blocked:', noauth.error);
