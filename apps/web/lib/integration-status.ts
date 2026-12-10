/**
 * Single source of truth for what is integrated where. The landing page, /docs, /markets and Settings read these
 * entries; README.md and JUDGE.md must say the same thing (update them together). Every entry names the network its
 * data comes from, so a view never labels one network's data with another network's name.
 */
/** How the testnet mock feeds are priced: one sentence, shown wherever a mock price appears. */
export const FEED_NOTE = 'Testnet feed tracks the live BTC price from Coinbase; proof runs move it on purpose.';
/** Who updates the testnet feeds, shown next to FEED_NOTE. */
export const FEED_UPDATER_NOTE = 'A separate service updates the feeds 24/7, signed by the feed-owner wallet, not the keeper wallet.';

export type IntegrationKey = 'hedgoraTestMarkets' | 'morpho' | 'aaveV4' | 'stork' | 'cctp' | 'gatewayStableFx';

export interface Integration {
  name: string;
  /** Network the data or contract lives on. */
  network: string;
  /** One line for tabs, chips and lists. */
  short: string;
  /** What exists, what does not, and why. */
  detail: string;
}

export const INTEGRATIONS: Record<IntegrationKey, Integration> = {
  hedgoraTestMarkets: {
    name: 'Hedgora test markets',
    network: 'Arc Testnet',
    short: 'Arc Testnet · live · Hedgora mocks',
    detail: 'Four lending markets deployed by Hedgora with contract v3 (2026-12-09) and used by contract v4 (2026-12-10): two take Circle testnet cirBTC, two take the mintable mcirBTC fallback. The markets and their price feeds are mocks, because Arc Testnet has no lending protocol and no live keyless BTC feed. The feeds belong to a separate feed-owner wallet, not the keeper; a separate service signed by that wallet keeps them on the live BTC price from Coinbase, 24/7. Proof runs move it on purpose.',
  },
  morpho: {
    name: 'Morpho Blue',
    network: 'Arc Mainnet',
    short: 'Arc Mainnet · read-only',
    detail: 'Hedgora’s Morpho Blue adapter (v1) is deployed on Arc Mainnet for integration testing; those contracts are paused, unaudited and single-key, and the app only reads them. Morpho Blue has no Arc Testnet deployment.',
  },
  aaveV4: {
    name: 'Aave V4',
    network: 'Ethereum mainnet',
    short: 'Ethereum mainnet · read-only · not on Arc',
    detail: 'The Aave V4 adapter is built, unit-tested and fork-tested against the Ethereum Main Spoke. It is not deployed: Aave V4 has no deployment on Arc.',
  },
  stork: {
    name: 'Stork price adapter',
    network: 'Arc Testnet',
    short: 'Built and tested · not deployed',
    detail: 'Verifies a signed Stork update in the execution transaction. Not deployed: the on-chain Stork BTCUSD value on Arc Testnet is months old, and fresh signed updates need a Stork API key.',
  },
  cctp: {
    name: 'Circle CCTP V2',
    network: 'Arc Testnet',
    short: 'Arc Testnet · one transfer recorded',
    detail: 'The Top up page moves testnet USDC from five chains to Arc and then into the reserve. One Base Sepolia → Arc transfer is recorded; the browser flow was not run with a wallet.',
  },
  gatewayStableFx: {
    name: 'Gateway · StableFX',
    network: 'Arc',
    short: 'Researched · not integrated',
    detail: 'Addresses read on chain and listed; no Hedgora flow uses them.',
  },
};
