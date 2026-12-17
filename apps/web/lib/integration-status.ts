/**
 * Single source of truth for what is integrated where. The landing page, /docs, /markets and Settings read these
 * entries; README.md and JUDGE.md must say the same thing (update them together). Every entry names the network its
 * data comes from, so a view never labels one network's data with another network's name.
 */
/** How the testnet mock feeds are priced: one sentence, shown wherever a mock price appears. */
export const FEED_NOTE = 'Testnet feed takes only BTC prices signed by Pyth Pro and checked on chain; proof runs move it on purpose.';
/** Who updates the testnet feeds, shown next to FEED_NOTE. */
export const FEED_UPDATER_NOTE = 'A relay contract owns each feed and writes a price only after the Pyth Pro verifier on Arc accepts its signature; a separate service relays prices 24/7.';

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
    detail: 'Four lending markets deployed by Hedgora with contract v3 (2026-12-09) and used by contract v4 (2026-12-10): two take Circle testnet cirBTC, two take the mintable mcirBTC fallback. The markets and their price feeds are mocks, because Arc Testnet has no lending protocol and no live keyless BTC feed. Since 2026-12-10 each feed belongs to a PythProFeedRelay contract, which writes only BTC prices signed by Pyth Pro (USD feed: BTC/USD; EUR feed: BTC/USD divided by EUR/USD) after the Pyth Pro verifier on Arc checks the signature. A separate service relays them 24/7. Proof runs move the price on purpose.',
  },
  morpho: {
    name: 'Morpho Blue',
    network: 'Arc Mainnet',
    short: 'Arc Mainnet · read-only',
    detail: 'Hedgora’s Morpho Blue adapter (v1) is deployed on Arc Mainnet for integration testing; those contracts are paused, unaudited and single-key, and the app only reads them. Morpho Blue has no Arc Testnet deployment.',
  },
  aaveV4: {
    name: 'Aave V4',
    network: 'Arc Mainnet',
    short: 'Arc Mainnet · read-only · adapter not deployed',
    detail: 'Aave V4 is live on Arc Mainnet (Main Spoke with USDC, EURC, cirBTC and WETH; Forex Spoke with USDC and EURC), and not on Arc Testnet. Hedgora’s Aave V4 adapter is fork-tested against the Arc Main Spoke and the Ethereum Main Spoke, including a repayment through Hedgora. It is not deployed: it would act on mainnet, which is read-only in Hedgora, and the Spoke must activate it as a position manager.',
  },
  stork: {
    name: 'Stork price adapter',
    network: 'Arc Testnet',
    short: 'Built and tested · replaced by Pyth Pro',
    detail: 'Verifies a signed Stork update in the execution transaction. Not deployed: the on-chain Stork BTCUSD value on Arc Testnet is months old, and fresh signed updates need a Stork API key. Pyth Pro took its place as the testnet price source on 2026-12-10.',
  },
  cctp: {
    name: 'Circle CCTP V2',
    network: 'Arc Testnet',
    short: 'Arc Testnet · run end to end from the app',
    detail: 'The Top up page moves testnet USDC from five chains to Arc and then into the reserve. Run from the app on 2026-12-17: 5 USDC from Base Sepolia to Arc, then into the reserve.',
  },
  gatewayStableFx: {
    name: 'Gateway · StableFX',
    network: 'Arc',
    short: 'Researched · not integrated',
    detail: 'Addresses read on chain and listed; no Hedgora flow uses them.',
  },
};
