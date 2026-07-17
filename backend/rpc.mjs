/* Shared RPC provider with automatic failover.
   Primary: QuickNode (paid, dedicated). Fallback: Alchemy (RPC_URL, free tier).
   If the primary stalls, ethers FallbackProvider transparently uses the next one. */
import { ethers } from 'ethers';

const NET = { chainId: 4663, name: 'rh' };
const urls = () => [process.env.QUICKNODE_RPC, process.env.RPC_URL].filter(Boolean);

let _provider = null;
export function getProvider() {
  if (_provider) return _provider;                 // reuse ONE provider (connection pooling; no per-call setup)
  const u = urls();
  if (u.length === 0) throw new Error('no RPC_URL configured');
  _provider = u.length === 1
    ? new ethers.JsonRpcProvider(u[0], NET)
    // priority = order; quorum 1 = first good answer wins; stall → next backend
    : new ethers.FallbackProvider(
        u.map((url, i) => ({ provider: new ethers.JsonRpcProvider(url, NET), priority: i + 1, stallTimeout: 1500, weight: 1 })),
        NET, { quorum: 1 }
      );
  return _provider;
}
