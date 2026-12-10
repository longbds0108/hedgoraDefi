#!/usr/bin/env node
/**
 * Entry point of the keeper image. HEDGORA_ROLE picks the program:
 *   keeper (default, also when unset)  keeper.mjs, exactly as `node keeper.mjs`
 *   feed-refresher                     feed-refresher.mjs (loop), signed by FEED_OWNER_PRIVATE_KEY
 * One image, two Railway services: the keeper service sets nothing new; the feed-refresher service sets
 * HEDGORA_ROLE=feed-refresher. Any other value stops at start, so a typo never runs the wrong program.
 * Command-line arguments are passed through (for example `node start.mjs --once`).
 */
import { fileURLToPath } from 'node:url';

export const ROLES = ['keeper', 'feed-refresher'];

/** The role named by HEDGORA_ROLE (trimmed, lower case); empty or unset means keeper. Throws on an unknown role. */
export function roleOf(value) {
  const role = String(value ?? '').trim().toLowerCase() || 'keeper';
  if (!ROLES.includes(role)) throw new Error(`HEDGORA_ROLE must be one of ${ROLES.join(', ')}; got "${String(value).slice(0, 40)}"`);
  return role;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  let role;
  try { role = roleOf(process.env.HEDGORA_ROLE); } catch (e) {
    console.log(JSON.stringify({ t: new Date().toISOString(), level: 'error', msg: e.message }));
    process.exit(2);
  }
  if (role === 'feed-refresher') {
    const { main } = await import('./feed-refresher.mjs');
    await main(process.argv.slice(2));
  } else {
    // keeper.mjs runs at import and reads its flags from process.argv, which is unchanged
    await import('./keeper.mjs');
  }
}
