import { FEED_NOTE, FEED_UPDATER_NOTE, INTEGRATIONS } from '@/lib/integration-status';
import type { Metadata } from 'next';
import Link from 'next/link';
import { ArchitectureDiagram } from '@/components/architecture';
import { SiteFooter, SiteNav } from '@/components/landing-parts';
import { CCTP_DOMAIN_ARC, NETWORKS, NETWORK_IDS } from '@/lib/chain';
import { AddressCards } from '@/components/landing-proof';
import { CORE_CONTRACTS, MAINNET_CONTRACTS } from '@/components/landing-proof-data';

export const metadata: Metadata = { title: 'Documentation — Hedgora', description: 'How Hedgora policies, reserves and executions work, and what is and is not built yet.' };

const FAQ: [string, string][] = [
  ['Does Hedgora guarantee my position will not be liquidated?', 'No. Hedgora reduces debt from your reserve when your policy conditions are met, but prices can move faster than a keeper can act, oracles or keepers can fail, your reserve can run out, and transactions can fail or be delayed. Treat it as a risk-reduction tool, not insurance.'],
  ['What happens if my reserve is not enough?', 'The contract repays the smaller of what the target requires and what your limits allow. That is shown as partial protection: your health factor improves but may not reach the target. If nothing is available, the execution is skipped and flagged as insufficient reserve.'],
  ['Which markets are supported?', 'On Arc Testnet, Hedgora\'s own clearly labelled test lending market. Its main markets take Circle\'s testnet cirBTC (from the Circle faucet) as collateral; fallback markets take mcirBTC, a test token anyone can mint. Prices come from Hedgora test feeds that accept only prices signed by Pyth Pro. It is not a real protocol. Adapters for Morpho Blue and Aave V4 are written and tested (unit tests and mainnet-fork tests, including Arc Mainnet) but not deployed: both protocols are on Arc Mainnet only, not on Arc Testnet. USDC- and EURC-denominated debt can be protected, each from a reserve in the same currency. Other debt assets are not supported.'],
  ['What if the keeper, oracle or RPC goes down?', 'Execution is permissionless: if Hedgora’s keeper is down, anyone (another bot, or you from the explorer) can call executeProtection, and an optional tip pays them for it. If nobody calls it, nothing executes. The app reports monitoring status separately from policy status, so an active policy is never presented as being watched when it is not. Stale oracle data makes the contract refuse to execute.'],
];

const TOC = [
  ['overview', 'Overview'], ['risk-model', 'Risk model'], ['policy', 'Policy parameters'], ['reserve', 'Reserve ledger'],
  ['execution', 'Execution flow'], ['security', 'Security model'], ['network', 'Networks'], ['addresses', 'Addresses'], ['status', 'Build status'], ['sources', 'Sources'], ['architecture', 'Architecture'], ['faq', 'FAQ'],
] as const;

export default function Docs() {
  return (
    <div className="landing-root" data-theme="dark">
      <SiteNav />
      <main id="main" className="landing-container doc-layout">
        <nav className="doc-toc" aria-label="On this page">
          <span className="technical-label mb-2">Documentation</span>
          {TOC.map(([id, l]) => <a key={id} href={`#${id}`}>{l}</a>)}
        </nav>
        <article className="doc-body">
          <header className="stack">
            <h1 className="editorial-heading">How Hedgora protects a loan.</h1>
            <p className="ed-lead mt-0">A reference for the policy model, the maths and the trust boundaries. Where something is not built, this page says so.</p>
          </header>

          <section id="overview">
            <span className="technical-label">Overview</span>
            <h2>A reserve, a policy, a bounded trigger.</h2>
            <p>You hold a lending position with volatile collateral and USDC or EURC debt. You deposit the same stablecoin into a reserve you own and sign a policy: a trigger health factor, a target health factor and spending limits. When the position’s health factor falls to the trigger, anyone may call executeProtection (Hedgora runs a keeper, and a policy can opt into keeper-only). The executor re-reads state, re-validates every condition, repays the computed amount from your allocation and emits an event with the before and after state.</p>
          </section>

          <section id="risk-model">
            <span className="technical-label">Risk model</span>
            <h2>Deterministic, integer fixed-point.</h2>
            <p>All values use 18-decimal fixed point (WAD). The same functions drive the app’s previews and the simulator.</p>
            <pre>{`HF       = collateral × price × liquidationThreshold / debt
desired  = max(0, debt − adjustedCollateral / targetHF)
actual   = min(desired, debt, allocation, maxPerExecution, dailyRemaining)`}</pre>
            <p>If <code>actual</code> reaches the target the execution is <em>full</em>; if a limit clamps it, <em>partial</em>; if nothing can be repaid, <em>insufficient</em>. Below HF 1.00 the position is already liquidatable and protection may be too late.</p>
          </section>

          <section id="policy">
            <span className="technical-label">Policy parameters</span>
            <h2>Five numbers and a deadline.</h2>
            <dl className="kv">
              <div><dt>Trigger HF</dt><dd>&gt; 1.00 — execution allowed at or below</dd></div>
              <div><dt>Target HF</dt><dd>&gt; trigger, ≤ 5.00</dd></div>
              <div><dt>Max per execution</dt><dd>cap per call, in the debt asset</dd></div>
              <div><dt>Daily limit</dt><dd>≥ per-execution, UTC window</dd></div>
              <div><dt>Allocation</dt><dd>≤ free reserve, no double allocation</dd></div>
              <div><dt>Cooldown · expiry</dt><dd>enforced on-chain</dd></div>
            </dl>
            <p>Every edit increments the policy version. Keeper calls carry the version they observed and are rejected if it is stale.</p>
          </section>

          <section id="reserve">
            <span className="technical-label">Reserve ledger</span>
            <h2>Free plus allocated, per owner, per stablecoin.</h2>
            <p>The reserve keeps one ledger for USDC and one for EURC. A policy spends only the reserve of its position’s debt asset: USDC debt is repaid with USDC, EURC debt with EURC. No currency conversion happens inside a repayment, so there is no FX slippage or FX oracle in the execution path. Deposits require an exact ERC-20 approval, never unlimited. Free balance is withdrawable at any time. Allocated balance is bound to one policy and can only repay that policy’s position. The reserve earns no yield.</p>
          </section>

          <section id="execution">
            <span className="technical-label">Execution flow</span>
            <h2>Atomic or nothing.</h2>
            <ol className="timeline">
              <li data-tone="info"><span className="t-title">Keeper (or anyone) observes HF ≤ trigger</span><span className="t-meta">simulates first, submits executeProtection(id, version), or executeProtectionWithPrice(id, version, update) to push a signed oracle update in the same transaction</span></li>
              <li data-tone="info"><span className="t-title">Executor re-reads state</span><span className="t-meta">policy status, version, cooldown, expiry, oracle freshness</span></li>
              <li data-tone="info"><span className="t-title">Computes repayment</span><span className="t-meta">min(desired, debt, allocation, perExec, dailyLeft), minus the optional executor tip</span></li>
              <li data-tone="info"><span className="t-title">Repays through an allowlisted adapter</span><span className="t-meta">exact approval, post-condition: debt decreased by the amount (up to 2 base units of protocol rounding allowed)</span></li>
              <li data-tone="success"><span className="t-title">Emits ProtectionExecuted</span><span className="t-meta">amounts, HF before/after, limits consumed</span></li>
            </ol>
          </section>

          <section id="security">
            <span className="technical-label">Security model</span>
            <h2>What each actor can and cannot do.</h2>
            <dl className="kv">
              <div><dt>Owner</dt><dd>deposit, withdraw free, create, edit, pause, revoke</dd></div>
              <div><dt>Executor (anyone)</dt><dd>trigger only: cannot choose amount, recipient or limits; earns the policy&apos;s optional tip (≤ 0.5 %, capped). A policy can opt into keeper-only.</dd></div>
              <div><dt>Admin</dt><dd>no path to user reserves</dd></div>
              <div><dt>Assistant</dt><dd>read and draft — no keys, cannot sign</dd></div>
              <div><dt>Pause</dt><dd>blocks new exposure only. Protection, revokes and withdrawals keep working. A pause lasts at most 7 days, and the next one needs a 7-day wait.</dd></div>
              <div><dt>Admin changes</dt><dd>adapter changes and the oracle window take effect only after a 24-hour timelock (ADMIN_DELAY). The owner is one key on each network today; a multisig is planned for any new deployment.</dd></div>
            </dl>
          </section>

          <section id="network">
            <span className="technical-label">Network</span>
            <h2>Arc Mainnet and Testnet.</h2>
            <p>Hedgora can read either network; pick one from the network menu. Both share the same rules: USDC is the gas token (native 18 decimals and the 6-decimal ERC-20 interface are one balance), ~0.5 s blocks, deterministic sub-second finality with no reorgs (Malachite BFT), a 20 Gwei minimum base fee, CCTP domain {CCTP_DOMAIN_ARC}, and no native oracle (third-party providers: Chainlink, Chronicle, Pyth, RedStone, Stork). The v4 contracts are deployed on Arc Testnet. Arc Mainnet has v1 contracts, deployed for integration testing and unaudited, with a single-key owner; the app reads them and never sends to them.</p>
            <div className="doc-net-grid">
              {NETWORK_IDS.map((id) => {
                const n = NETWORKS[id];
                return (
                  <dl key={id} className="kv">
                    <div><dt><b>{n.label}</b></dt><dd>{n.realFunds ? 'real funds' : 'test funds'}</dd></div>
                    <div><dt>Chain ID</dt><dd>{n.chainId}</dd></div>
                    <div><dt>RPC</dt><dd className="break-all">{n.rpc.replace('https://', '')}</dd></div>
                    <div><dt>Explorer</dt><dd><a className="link" href={n.explorer} target="_blank" rel="noreferrer">{n.explorer.replace('https://', '')} ↗</a></dd></div>
                    {(['USDC', 'EURC', 'cirBTC'] as const).map((t) => (
                      <div key={t}><dt>{t}</dt><dd><a className="link" href={`${n.explorer}/address/${n.tokens[t].address}`} target="_blank" rel="noreferrer">{n.tokens[t].address.slice(0, 8)}…{n.tokens[t].address.slice(-6)} ↗</a> · {n.tokens[t].decimals} dp</dd></div>
                    ))}
                    <div><dt>{n.realFunds ? 'Get USDC' : 'Faucet'}</dt><dd><a className="link" href={n.funding.url} target="_blank" rel="noreferrer">{n.funding.label} ↗</a></dd></div>
                    {n.infra.map((c) => <div key={c.address}><dt>{c.name}</dt><dd><a className="link" href={`${n.explorer}/address/${c.address}`} target="_blank" rel="noreferrer">{c.address.slice(0, 8)}…{c.address.slice(-6)} ↗</a></dd></div>)}
                  </dl>
                );
              })}
            </div>
            <p>Token metadata was read on-chain (symbol and decimals) and every infrastructure address checked for bytecode on both networks on 2026-12-04. The app's <Link prefetch={false} className="link" href="/topup">Top up</Link> page uses Circle CCTP V2 to bring testnet USDC to Arc. Gateway, StableFX and Permit2 are not integrated.</p>
          </section>

          <section id="addresses">
            <span className="technical-label">Addresses</span>
            <h2>Every contract, both networks.</h2>
            <p>Copy an address or open it in the explorer. Testnet is the v4 deployment at block 76,541,139. Mainnet is the v1 deployment for integration testing.</p>
            <h3>Arc Testnet · v4</h3>
            <AddressCards rows={CORE_CONTRACTS} network="testnet" />
            <h3>Arc Mainnet · v1, read-only in the app</h3>
            <AddressCards rows={MAINNET_CONTRACTS} network="mainnet" />
            <p className="tiny muted mt-3">Manifests: <code>contracts/deployments/arc-testnet.json</code> and <code>arc-mainnet.json</code>.</p>
          </section>

          <section id="status">
            <span className="technical-label">Build status</span>
            <h2>What exists today.</h2>
            <dl className="kv">
              <div><dt>Web app</dt><dd className="t-success">built · reads Arc Mainnet or Testnet</dd></div>
              <div><dt>Risk engine (client)</dt><dd className="t-success">built</dd></div>
              <div><dt>Contracts</dt><dd className="t-warning">Arc Testnet = v4, live, unaudited · Arc Mainnet = v1, deployed for integration testing, unaudited, single-key owner, read-only in the app</dd></div>
              <div><dt>Keeper</dt><dd className="t-warning">testnet keeper on Railway, operator-run, follows new Arc blocks over WebSocket with at most one round every 2 s · no alert webhook configured yet · execution is permissionless, so the keeper is not a single point of failure</dd></div>
              <div><dt>Audit</dt><dd className="t-warning">none</dd></div>
              <div><dt>EURC reserve & EURC debt</dt><dd>same-asset repay · on Arc Testnet</dd></div>
              <div><dt>{INTEGRATIONS.hedgoraTestMarkets.name}</dt><dd className="t-success">{INTEGRATIONS.hedgoraTestMarkets.short}</dd></div>
              <div><dt>{INTEGRATIONS.cctp.name} top-up</dt><dd className="t-success">{INTEGRATIONS.cctp.short}</dd></div>
              <div><dt>{INTEGRATIONS.gatewayStableFx.name}</dt><dd>{INTEGRATIONS.gatewayStableFx.short}</dd></div>
              <div><dt>{INTEGRATIONS.stork.name}</dt><dd className="t-warning">{INTEGRATIONS.stork.short}: {INTEGRATIONS.stork.detail}</dd></div>
              <div><dt>{INTEGRATIONS.morpho.name} adapter</dt><dd className="t-warning">{INTEGRATIONS.morpho.short}: {INTEGRATIONS.morpho.detail}</dd></div>
              <div><dt>{INTEGRATIONS.aaveV4.name} adapter</dt><dd className="t-warning">{INTEGRATIONS.aaveV4.short}: {INTEGRATIONS.aaveV4.detail}</dd></div>
            </dl>
            <p>The app shows only real on-chain reads. Until contracts are deployed, screens say so instead of showing sample data. <Link prefetch={false} className="link" href="/home">Open the app →</Link></p>
          </section>
          <section id="sources">
            <span className="technical-label">Sources</span>
            <h2>Where every external address comes from.</h2>
            <p>Each Arc address Hedgora uses was taken from official documentation and checked on chain. The full list, with the check made for each, is in <a className="link" href="https://github.com/longbds0108/hedgoraDefi/blob/main/docs/SOURCES.md" target="_blank" rel="noreferrer">docs/SOURCES.md ↗</a>.</p>
            <dl className="kv">
              <div><dt>USDC · EURC · cirBTC</dt><dd>docs.arc.io contract addresses · symbol and decimals read on chain</dd></div>
              <div><dt>CCTP V2 (TokenMessengerV2, MessageTransmitterV2, Arc domain 26)</dt><dd>docs.arc.io and developers.circle.com · attestations from Circle&apos;s Iris sandbox</dd></div>
              <div><dt>Stork</dt><dd>docs.stork.network · superseded by Pyth Pro on 2026-12-10 and not used by Hedgora. Its BTCUSD value, read on chain on 2026-12-10, was 171 days old, so it could not price a loan.</dd></div>
              <div><dt>PythProFeedRelay</dt><dd>a Hedgora contract on Arc Testnet. It writes only Pyth Pro–signed BTC/USD and EUR/USD values to the mock feed of its market.</dd></div>
              <div><dt>mcirBTC</dt><dd>Hedgora’s test token on Arc Testnet. Anyone can mint it. It is the fallback collateral when a wallet holds no Circle cirBTC.</dd></div>
              <div><dt>Gateway · StableFX</dt><dd>addresses listed in the app; not integrated. No flow calls them.</dd></div>
              <div><dt>Chainlink and Pyth on Arc</dt><dd>Chainlink BTC/USD and EUR/USD and Pyth Core are listed for Arc Mainnet only; Arc Testnet has Pyth Pro, which stores no price</dd></div>
              <div><dt>Morpho Blue</dt><dd>deployed on Arc Mainnet only · no code at that address on Arc Testnet</dd></div>
              <div><dt>Aave V4</dt><dd>deployed on Arc Mainnet (Main Spoke, Forex Spoke) and Ethereum · no code on Arc Testnet</dd></div>
              <div><dt>Price feeds on testnet</dt><dd className="t-warning">Hedgora mock feeds, labelled as mocks: no live keyless BTC feed exists on Arc Testnet. {FEED_NOTE} {FEED_UPDATER_NOTE} Fetching signed prices needs a Pyth Pro access token.</dd></div>
            </dl>
          </section>
          <section id="architecture">
            <span className="technical-label">Architecture</span>
            <h2>Off-chain triggers. On-chain truth.</h2>
            <p>Thirteen components across one trust boundary. Select a node to read its responsibility.</p>
            <ArchitectureDiagram />
          </section>

          <section id="faq">
            <span className="technical-label">FAQ</span>
            <h2>Straight answers.</h2>
            <div className="faq">
              {FAQ.map(([q, a], i) => (
                <details key={q} open={i === 0}>
                  <summary>{q}<span className="plus" aria-hidden>+</span></summary>
                  <p>{a}</p>
                </details>
              ))}
            </div>
          </section>
        </article>
      </main>
      <SiteFooter />
    </div>
  );
}
