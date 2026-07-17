/* Load backend/.env before any other module reads process.env.
   Imported FIRST in server.mjs so chain.mjs et al. see SIGNER_KEY,
   VAULT_ADDRESS, RPC URLs, etc. — whether or not the process was started with
   `node --env-file=.env`. Existing environment variables win, so double-loading
   (e.g. --env-file AND this) is harmless. */
try {
  if (typeof process.loadEnvFile === 'function') process.loadEnvFile(new URL('./.env', import.meta.url));
} catch (e) {
  // no .env next to this file — rely on --env-file or the real environment
}
