import '../site.css';
import './docs.css';
import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { ArchitectureDiagram } from '@/components/architecture';
import { CodeBlock } from '@/components/code-block';
import { ContractList } from '@/components/contract-list';
import { DocsNav, DocsToc, type DocGroup } from '@/components/docs-nav';
import { FAQ, FaqList } from '@/components/faq';
import { IArrowRight } from '@/components/icons';
import { CORE_CONTRACTS, REPO } from '@/components/landing-proof-data';

/** Addresses of the active testnet core (lib/chain.ts); the landing proof list keeps the v4 record. */
const CORE_BY_NAME: Record<string, string> = { ProtectionManager: TESTNET_CORE.protectionManager, ReserveVault: TESTNET_CORE.reserveVault, RepayExecutor: TESTNET_CORE.repayExecutor };
import { SiteFooter, SiteNav } from '@/components/site';
import { Kv, Notice } from '@/components/ui';
import { CCTP_DOMAIN_ARC, NETWORKS, TESTNET_CORE, TESTNET_VERSION, VISIBLE_NETWORK_IDS } from '@/lib/chain';
import { FEED_NOTE, FEED_UPDATER_NOTE, INTEGRATIONS } from '@/lib/integration-status';
import { limitCopy } from '@/lib/limit-rule';
import { PRESETS } from '@/lib/presets';
import { toNum } from '@/lib/risk';

export const metadata: Metadata = { title: 'Documentation — Hedgora', description: 'How Hedgora policies, reserves and executions work, and what is and is not built yet.' };

const GROUPS: DocGroup[] = [
  { title: 'User guide', items: [
    { id: 'getting-started', label: 'Getting started' }, { id: 'connect-wallet', label: 'Connect a wallet' }, { id: 'protect-a-loan', label: 'Protect a loan' }, { id: 'manage-reserve', label: 'Manage your reserve' },
    { id: 'health-factor', label: 'Health factor' }, { id: 'simulator', label: 'Risk simulator' }, { id: 'faq', label: 'FAQ' },
  ] },
  { title: 'Developer documentation', items: [
    { id: 'overview', label: 'Overview' }, { id: 'architecture', label: 'Architecture' }, { id: 'contracts', label: 'Smart contracts' }, { id: 'policy', label: 'Protection Manager' }, { id: 'reserve', label: 'Reserve Vault' },
    { id: 'execution', label: 'Keeper and execution' }, { id: 'risk-model', label: 'Risk model' }, { id: 'oracle', label: 'Oracle' }, { id: 'network', label: 'Networks' }, { id: 'addresses', label: 'Contract addresses' },
    { id: 'security', label: 'Security model' }, { id: 'status', label: 'Build status' }, { id: 'sources', label: 'Sources' },
  ] },
];

const Section = ({ id, title, children }: { id: string; title: string; children: ReactNode }) => (
  <section id={id}><h2><a href={`#${id}`} className="anchor">{title}</a></h2>{children}</section>
);
const Sub = ({ id, children }: { id: string; children: ReactNode }) => <h3 id={id}><a href={`#${id}`} className="anchor">{children}</a></h3>;
const App = ({ href, children }: { href: string; children: ReactNode }) => <Link prefetch={false} className="link" href={href}>{children}</Link>;
const Out = ({ href, children }: { href: string; children: ReactNode }) => <a className="link" href={href} target="_blank" rel="noreferrer">{children}&nbsp;↗</a>;
const PrevNext = ({ prev, next }: { prev?: [string, string]; next?: [string, string] }) => (
  <nav className="docs-prevnext" aria-label={next ? 'Next part' : 'Previous part'}>
    {prev ? <a href={`#${prev[0]}`}><small>Previous</small>{prev[1]}</a> : <span />}
    {next && <a href={`#${next[0]}`} className="is-next"><small>Next</small>{next[1]}</a>}
  </nav>
);
const short = (a: string) => `${a.slice(0, 8)}…${a.slice(-6)}`;
const hf = (n: bigint) => toNum(n).toFixed(2);

export default function Docs() {
  return (
    <div className="site">
      <SiteNav docs />
      <main id="main" className="site-container is-wide docs">
        <DocsNav groups={GROUPS} />
        <article className="docs-body">
          <header className="docs-head">
            <h1>Hedgora documentation</h1>
            <p>How to protect a loan, and how the contracts, the keeper and the price feeds work. Where something is not built, this page says so.</p>
          </header>

          <Section id="getting-started" title="Getting started">
            <p>Hedgora watches a loan you already have. You choose when it should act and how much it may spend, and you set USDC or EURC aside. If the loan becomes risky, part of the debt is repaid from that reserve.</p>
            <ol className="docs-steps">
              <li><b>Connect a wallet</b> on Arc Testnet.</li>
              <li><b>Get test tokens</b> from the <Out href={NETWORKS.testnet.funding.url}>{NETWORKS.testnet.funding.label}</Out>. USDC also pays for gas on Arc.</li>
              <li><b>Open a test loan</b> from the <App href="/home">dashboard</App> if you have none.</li>
              <li><b>Set the protection</b> on <App href="/protect">Protect Loan</App> and sign.</li>
            </ol>
            <Link prefetch={false} href="/home" className="btn btn-primary">Open the app<IArrowRight size={17} /></Link>
          </Section>

          <Section id="connect-wallet" title="Connect a wallet">
            <p>Choose <b>Connect wallet</b> at the top right of the app. Connecting shares your public address only. It signs nothing and moves nothing.</p>
            <Sub id="network-choice">Choose the network</Sub>
            <p>The network menu decides what Hedgora reads. On Arc Testnet you can sign transactions. Arc Mainnet is read-only in the app. Your wallet has its own network; before each transaction the app asks the wallet to switch if they differ.</p>
          </Section>

          <Section id="protect-a-loan" title="Protect a loan">
            <p><App href="/protect">Protect Loan</App> has four steps: choose a loan, set the protection, set money aside, then review and sign.</p>
            <Sub id="presets">Presets</Sub>
            <div className="data-table-wrapper"><table className="data-table"><thead><tr><th>Preset</th><th className="r">Acts at health factor</th><th className="r">Repays toward</th></tr></thead>
              <tbody>{Object.values(PRESETS).map((p) => <tr key={p.key}><td>{p.name}</td><td className="r">{hf(p.trigger)}</td><td className="r">{hf(p.target)}</td></tr>)}</tbody></table></div>
            <p>Every number can be changed under Advanced settings: the two health factors, the amount per repayment, the amount per day, the waiting time and the end date.</p>
            <Sub id="signing">What you sign</Sub>
            <p>An approval for the exact amount you set aside, then the protection itself. Some wallets can do both in one step. After that, repayments inside your limits need no new signature.</p>
            <Sub id="stop">Pause, change or stop</Sub>
            <p>Use <App href="/protect">Protect Loan</App> or <App href="/positions">Positions</App> to pause, edit or stop. Stopping returns the unused funds to your free reserve.</p>
            <Notice tone="warning" title="Protection is not insurance">A price can fall faster than a repayment can land, and a reserve can run out. Check the preview before you sign.</Notice>
          </Section>

          <Section id="manage-reserve" title="Manage your reserve">
            <p>Your <App href="/reserve">reserve</App> has two parts for each stablecoin. The <b>free</b> part can be withdrawn at any time. The <b>protecting loans</b> part is set aside for one loan and can only repay that loan or return to you.</p>
            <p>The reserve earns no yield. To bring USDC from another testnet, use <App href="/topup">Top up</App>, which runs on Circle CCTP.</p>
          </Section>

          <Section id="health-factor" title="Health factor">
            <p>The health factor compares what your collateral is worth, after the market’s safety margin, with what you owe. Higher is safer. At 1.00 the loan can be liquidated.</p>
            <CodeBlock title="Health factor">{`health factor = collateral × price × liquidation threshold / debt`}</CodeBlock>
            <Kv items={[['Above your trigger', 'Safe. Nothing happens.'], ['At or below your trigger', 'Hedgora may repay part of the debt.'], ['Below 1.00', 'The loan can be liquidated. Protection may be too late.']]} />
          </Section>

          <Section id="simulator" title="Risk simulator">
            <p>The <App href="/simulator">simulator</App> moves the BTC price and shows the health factor, the repayment and the reserve left, with and without protection. Simple mode uses a price slider. Advanced mode takes your own collateral, debt, limits and reserve.</p>
            <p>It uses the same formula as the app, changes nothing on chain and needs no wallet. It shows one price move at a time and is not a forecast.</p>
          </Section>

          <Section id="faq" title="FAQ"><FaqList items={FAQ} /></Section>
          <PrevNext next={['overview', 'Developer documentation']} />

          <Section id="overview" title="Overview">
            <p>A position has volatile collateral and USDC or EURC debt. Its owner deposits the same stablecoin into a reserve and signs a policy: a trigger health factor, a target health factor and spending limits. When the health factor falls to the trigger, anyone may call <code>executeProtection</code>. Hedgora runs a keeper, and a policy can opt into keeper-only.</p>
            <p>The contracts re-read state, re-validate every condition, repay the computed amount from the policy’s allocation and emit an event with the state before and after.</p>
          </Section>

          <Section id="architecture" title="Architecture">
            <p>Thirteen components across one trust boundary. Select one to read what it does.</p>
            <ArchitectureDiagram />
          </Section>

          <Section id="contracts" title="Smart contracts">
            <p>Three core contracts, not upgradeable, plus one adapter per lending market.</p>
            <Kv items={[['ProtectionManager', 'Policies, limits, versions, execution checks, admin timelock'], ['ReserveVault', 'One ledger per owner and stablecoin: free and allocated'], ['RepayExecutor', 'Performs one repayment and checks the result on the market'], ['Lending adapter', 'Reads one market and repays exactly the designated position. Allowlisted.']]} />
            <p>Source: <Out href={`${REPO}/tree/main/contracts/src`}>contracts/src</Out></p>
          </Section>

          <Section id="policy" title="Protection Manager">
            <p>A policy holds the parameters below. Every edit increments its version. A caller passes the version it read, and the call is refused if the policy has changed since.</p>
            <Kv items={[
              ['Trigger', 'above 1.00. Execution is allowed at or below it.'], ['Target', 'above the trigger, at most 10.00'], ['Max per execution', 'cap per call, in the debt asset'],
              ['Daily limit', `at least the per-execution cap, counted over ${limitCopy().window}`], ['Allocation', 'at most the free reserve. Never allocated twice.'], ['Cooldown and expiry', 'enforced on chain'],
              ['Tip', 'optional. At most 0.5 % of the repayment and at most the policy’s own cap.'], ['Keeper-only', 'optional. Off by default, so anyone may execute.'],
            ]} />
            <Sub id="policy-struct">Parameters</Sub>
            <CodeBlock title="ProtectionManager.Params">{`struct Params {
  address adapter;
  bytes32 positionId;
  uint256 trigger;         // 18 decimals, above 1e18
  uint256 target;          // 18 decimals, above trigger
  uint256 maxPerExecution; // debt-token units
  uint256 dailyLimit;      // debt-token units, counted over ${limitCopy().window}
  uint32  cooldown;        // seconds between executions
  uint64  expiry;          // unix timestamp
  uint16  tipBps;          // at most 50 (0 = no tip)
  uint256 tipMax;          // debt-token units
  bool    keeperOnly;
}`}</CodeBlock>
            <Sub id="policy-calls">Owner calls</Sub>
            <CodeBlock title="Owner functions">{`function createPolicy(Params p, uint256 allocationAmount) external returns (uint256 id)
function createPolicyWithDeposit(Params p, uint256 depositAmount) external returns (uint256 id)
function updatePolicy(uint256 id, Params p) external
function topUpPolicy(uint256 id, uint256 amount) external
function pausePolicy(uint256 id) external
function resumePolicy(uint256 id) external
function revokePolicy(uint256 id) external`}</CodeBlock>
          </Section>

          <Section id="reserve" title="Reserve Vault">
            <p>The vault keeps one ledger for USDC and one for EURC. A policy spends only the reserve of its position’s debt asset: USDC debt is repaid with USDC, EURC debt with EURC. No currency conversion happens inside a repayment, so there is no exchange slippage or exchange-rate oracle in the execution path.</p>
            <p>Deposits use an exact ERC-20 approval, never an unlimited one. The free balance can be withdrawn at any time. The allocated balance is bound to one policy and can only repay that policy’s position.</p>
            <CodeBlock title="Owner functions">{`function deposit(address token, uint256 amount) external
function withdraw(address token, uint256 amount) external // free balance only`}</CodeBlock>
          </Section>

          <Section id="execution" title="Keeper and execution">
            <p>An execution is atomic: it completes as a whole or reverts as a whole.</p>
            <ol className="docs-steps">
              <li><b>The keeper, or anyone, sees a health factor at or below the trigger.</b> It simulates first, then calls the contract with the policy version it read.</li>
              <li><b>The contract re-reads state.</b> Policy status, version, cooldown, expiry and oracle freshness.</li>
              <li><b>It computes the repayment.</b> The smallest of the amount needed, the debt, the allocation and the limits, minus the optional tip.</li>
              <li><b>It repays through an allowlisted adapter.</b> Exact approval, then a check that the debt fell by the amount (2 base units of protocol rounding allowed).</li>
              <li><b>It emits <code>ProtectionExecuted</code>.</b> Amounts and the health factor and debt before and after.</li>
            </ol>
            <CodeBlock title="Execution functions">{`function quote(uint256 id) external view returns (Quote)
function executeProtection(uint256 id, uint32 expectedVersion) external returns (uint256 amount)

// refreshes the price with a signed update in the same transaction
function executeProtectionWithPrice(uint256 id, uint32 expectedVersion, bytes priceUpdate) external payable returns (uint256 amount)`}</CodeBlock>
            <Sub id="run-keeper">Run your own keeper</Sub>
            <p>The keeper is a small Node service. It follows new Arc blocks over WebSocket, with at most one round every 2 seconds, and logs JSON lines.</p>
            <CodeBlock title="Shell">{`cd keeper
npm install
npm run dry    # read-only report, no key needed
npm run once   # one round, then exit
npm start      # follow Arc blocks`}</CodeBlock>
            <p>Settings are in the <Out href={`${REPO}/blob/main/keeper/README.md`}>keeper README</Out>.</p>
          </Section>

          <Section id="risk-model" title="Risk model">
            <p>All values are 18-decimal fixed-point integers. The same functions drive the app’s previews and the simulator.</p>
            <CodeBlock title="Repayment">{`HF      = collateral × price × liquidationThreshold / debt
desired = max(0, debt − adjustedCollateral / targetHF)
actual  = min(desired, debt, allocation, maxPerExecution, dailyRemaining)`}</CodeBlock>
            <Kv items={[['Full', 'the repayment reaches the target'], ['Partial', 'a limit stops it before the target'], ['Insufficient', 'nothing can be repaid']]} />
            <p>The contract also refuses a repayment under 2 units of the debt asset unless it clears the loan.</p>
          </Section>

          <Section id="oracle" title="Oracle">
            <p>Hedgora prices a loan with the same source as its lending market. A price that is zero, badly scaled or older than the allowed window is refused, so nothing executes on it.</p>
            <Sub id="testnet-feeds">Arc Testnet feeds</Sub>
            <p>{FEED_NOTE} {FEED_UPDATER_NOTE}</p>
            <Notice tone="info" title="Why not a live feed?">Arc Testnet has no live BTC price feed that works without a key, so the markets there read Hedgora’s labelled mock feeds.</Notice>
          </Section>

          <Section id="network" title="Networks">
            <p>USDC is the gas token on Arc: native 18 decimals and the 6-decimal ERC-20 interface are one balance. Blocks take about 0.5 s with deterministic finality and no reorgs (Malachite BFT). The minimum base fee is 20 Gwei, the CCTP domain is {CCTP_DOMAIN_ARC}, and there is no native oracle.</p>
            <div className="docs-nets">
              {VISIBLE_NETWORK_IDS.map((id) => {
                const n = NETWORKS[id];
                const link = (a: string) => <Out href={`${n.explorer}/address/${a}`}><code>{short(a)}</code></Out>;
                return (
                  <div key={id}><Sub id={`net-${id}`}>{n.label}</Sub>
                    <Kv items={[
                      ['Funds', n.realFunds ? 'real funds' : 'test funds'], ['Chain ID', n.chainId], ['RPC', <code key="r" className="wrap-anywhere">{n.rpc.replace('https://', '')}</code>], ['Explorer', <Out key="e" href={n.explorer}>{n.explorer.replace('https://', '')}</Out>],
                      ...(['USDC', 'EURC', 'cirBTC'] as const).map((t): [ReactNode, ReactNode] => [`${t}, ${n.tokens[t].decimals} decimals`, link(n.tokens[t].address)]),
                      [n.realFunds ? 'Get USDC' : 'Faucet', <Out key="f" href={n.funding.url}>{n.funding.label}</Out>],
                      ...n.infra.map((c): [ReactNode, ReactNode] => [c.name, link(c.address)]),
                    ]} /></div>
                );
              })}
            </div>
            <p>Token metadata was read on chain and every infrastructure address checked for bytecode on both networks on 2026-12-04. Gateway, StableFX and Permit2 are not integrated.</p>
          </Section>

          <Section id="addresses" title="Contract addresses">
            <Sub id="addresses-testnet">Arc Testnet, v{TESTNET_VERSION}</Sub>
            {TESTNET_CORE.deployBlock !== null && <p>Deployed at block {TESTNET_CORE.deployBlock.toLocaleString('en-US')}.</p>}
            <ContractList rows={CORE_CONTRACTS.map((c) => ({ ...c, address: CORE_BY_NAME[c.name] || c.address }))} network="testnet" />
            <p className="small muted">Manifest: <Out href={`${REPO}/blob/main/contracts/deployments/${TESTNET_VERSION === 4 ? 'arc-testnet.json' : `arc-testnet-v${TESTNET_VERSION}.json`}`}>{TESTNET_VERSION === 4 ? 'arc-testnet.json' : `arc-testnet-v${TESTNET_VERSION}.json`}</Out></p>
          </Section>

          <Section id="security" title="Security model">
            <Notice tone="warning" title="Unaudited">The contracts have not had an independent audit. The owner is one key on each network today; a multisig is planned for any new deployment.</Notice>
            <Sub id="actors">What each actor can do</Sub>
            <Kv items={[
              ['Policy owner', 'deposit, withdraw the free part, create, edit, pause, revoke'], ['Executor (anyone)', 'trigger only. Cannot choose the amount, the recipient or the limits.'],
              ['Admin', 'pause new exposure, allowlist keepers, queue adapter and oracle-window changes. No path to user reserves.'], ['AI assistant', 'read and draft. No keys, cannot sign.'],
            ]} />
            <Sub id="admin-limits">Limits on the admin</Sub>
            <ul className="list-check">
              <li>A pause blocks new exposure only. Executions, revokes and withdrawals keep working. It lasts at most 7 days, and the next one needs a 7-day wait.</li>
              <li>Adapter changes and the oracle window take effect only after a 24-hour timelock (<code>ADMIN_DELAY</code>).</li>
            </ul>
            <p>More detail: <Out href={`${REPO}/blob/main/docs/THREAT_MODEL.md`}>threat model</Out> and <Out href={`${REPO}/blob/main/docs/ADMIN_AND_TRUST.md`}>admin and trust</Out></p>
          </Section>

          <Section id="status" title="Build status">
            <Kv items={[
              ['Web app', 'Built. Reads Arc Testnet.'], ['Contracts', `Arc Testnet: v${TESTNET_VERSION}, live, unaudited.`],
              ['Keeper', 'One hosted testnet keeper, run by Hedgora. No alert webhook yet. Execution is permissionless, so it is not a single point of failure.'], ['Audit', 'None'], ['EURC reserve and debt', 'Same-asset repayment, on Arc Testnet'],
            ]} />
            <Sub id="integrations">Integrations</Sub>
            <div className="docs-integrations">{Object.values(INTEGRATIONS).map((i) => <details key={i.name} className="fold inset"><summary><span><b>{i.name}</b><span className="small muted block">{i.short}</span></span></summary><p>{i.detail}</p></details>)}</div>
            <p>The app shows only real on-chain reads. When something cannot be read, the screen says so.</p>
          </Section>

          <Section id="sources" title="Sources">
            <p>Each Arc address Hedgora uses was taken from official documentation and checked on chain. The full list, with the check made for each, is in <Out href={`${REPO}/blob/main/docs/SOURCES.md`}>docs/SOURCES.md</Out></p>
            <dl className="docs-defs">
              <div><dt>USDC, EURC, cirBTC</dt><dd>docs.arc.io contract addresses. Symbol and decimals read on chain.</dd></div>
              <div><dt>CCTP V2 (TokenMessengerV2, MessageTransmitterV2, Arc domain 26)</dt><dd>docs.arc.io and developers.circle.com. Attestations come from Circle’s Iris sandbox.</dd></div>
              <div><dt>PythProFeedRelay</dt><dd>A Hedgora contract on Arc Testnet. It writes only BTC/USD and EUR/USD values signed by Pyth Pro to the mock feed of its market. Fetching signed prices needs a Pyth Pro access token.</dd></div>
              <div><dt>mcirBTC</dt><dd>Hedgora’s test token on Arc Testnet. Anyone can mint it. Use it when a wallet holds too little Circle cirBTC for a test loan.</dd></div>
              <div><dt>Chainlink and Pyth on Arc</dt><dd>Chainlink BTC/USD and EUR/USD and Pyth Core are listed for Arc Mainnet only. Arc Testnet has Pyth Pro, which stores no price.</dd></div>
              <div><dt>Stork</dt><dd>docs.stork.network. Superseded by Pyth Pro on 2026-12-10 and not used by Hedgora. Its BTCUSD value, read on chain that day, was 171 days old, so it could not price a loan.</dd></div>
              <div><dt>Morpho Blue</dt><dd>Deployed on Arc Mainnet only. No code at that address on Arc Testnet.</dd></div>
              <div><dt>Aave V4</dt><dd>Deployed on Arc Mainnet (Main Spoke, Forex Spoke) and Ethereum. No code on Arc Testnet.</dd></div>
              <div><dt>Gateway and StableFX</dt><dd>Addresses listed in the app. No flow calls them.</dd></div>
            </dl>
          </Section>
          <PrevNext prev={['getting-started', 'User guide']} />
        </article>
        <DocsToc groups={GROUPS} />
      </main>
      <SiteFooter />
    </div>
  );
}
