'use client';

import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { erc20Abi, pad, parseEventLogs, zeroHash, type Abi, type Address, type Chain, type Hex, type PublicClient } from 'viem';
import { getAccount, getChainId, getWalletClient, switchChain } from 'wagmi/actions';
import { PageHeader } from '@/components/app-shell';
import { wagmiConfig } from '@/lib/wallet-config';
import { AmountField, fmtTok, amountProblem, parseAmount, plain } from '@/components/hedgora-ui';
import { Kv, Notice, Skeleton, SkeletonText, TokenIcon } from '@/components/ui';
import { IAlert, IArrowDown, ICheck, IChevronDown } from '@/components/icons';
import { useDismiss } from '@/components/use-dismiss';
import { TopUpIntro } from '@/components/page-intro';
import { NetLogo } from '@/components/network-switch';
import { reserveVaultAbi } from '@/lib/abi';
import { useApp, shortAddr } from '@/lib/app-state';
import { usePortfolio } from '@/lib/portfolio';
import { explorerAddress, explorerTx } from '@/lib/chain';
import { explainError, readClient, readError } from '@/lib/hedgora';
import {
  ARC_DOMAIN, FAST_THRESHOLD, MESSAGE_TRANSMITTER_V2, SOURCES, STANDARD_THRESHOLD, TOKEN_MESSENGER_V2,
  attested, cctpAbi, fastFee, irisMessage, sourceClient, type IrisMessage, type SourceId,
} from '@/lib/cctp';

const USDC_DP = 6;
const GAS_BUFFER = 100_000n; // keep 0.10 USDC on Arc for gas

/** One top-up, saved in this browser so a reload or a closed tab can pick it up again. All of it is public chain data. */
interface Flow {
  v: 1; owner: Address; source: SourceId; amount: string; fast: boolean; maxFee: string;
  burnHash?: Hex; mintHash?: Hex; mintedBy?: 'you' | 'relayer'; minted?: string; depositHash?: Hex; deposited?: string;
}
const storeKey = (a: Address) => `hedgora:topup:${a.toLowerCase()}`;
const loadFlow = (a: Address): Flow | null => {
  try { const f = JSON.parse(localStorage.getItem(storeKey(a)) || 'null'); return f?.v === 1 && f.owner?.toLowerCase() === a.toLowerCase() ? f : null; } catch { return null; }
};

type StepState = 'waiting' | 'active' | 'working' | 'done' | 'failed';

export default function TopUpPage() {
  return (
    <div className="page-container">
      <PageHeader title="Top up"
        sub="Bring USDC from another chain to Arc through Circle CCTP. Adding it to your reserve is a separate, last step." />
      <TopUp />
    </div>
  );
}

function TopUp() {
  const { net, address, setNetwork } = useApp();
  if (net.realFunds || net.readOnly) return (
    <div className="topup"><Notice tone="neutral" title="Testnet only">This page uses Circle's testnet CCTP contracts and attestation service, so it is not available on {net.label}. <button type="button" className="link" onClick={() => setNetwork('testnet')}>Use Arc Testnet</button></Notice></div>
  );
  if (!address) return <TopUpIntro />;
  return <TopUpFlow key={address} address={address} />;
}

function TopUpFlow({ address }: { address: Address }) {
  const { net, chainId, refresh } = useApp();
  // The rest of the app keeps its own copy of the balances: have it read again once a step changes them, from the block
  // of that step on. Held in a ref because switching network mid-run replaces these functions.
  const portfolio = usePortfolio();
  const app = useRef({ refresh, portfolio });
  app.current = { refresh, portfolio };
  const changed = (block: bigint) => { app.current.portfolio.reload(block); app.current.portfolio.loadActivity(true, block); app.current.refresh(); };
  const arc = readClient(net) as PublicClient;
  const vault = net.deployment.reserveVault as Address;
  const usdcArc = net.tokens.USDC.address;

  const [flow, setFlowState] = useState<Flow | null>(null);
  const [loaded, setLoaded] = useState(false);
  const setFlow = useCallback((f: Flow | null) => {
    setFlowState(f);
    if (f) localStorage.setItem(storeKey(address), JSON.stringify(f)); else localStorage.removeItem(storeKey(address));
  }, [address]);
  useEffect(() => { setFlowState(loadFlow(address)); setLoaded(true); }, [address]);

  // form
  const [source, setSource] = useState<SourceId>('base-sepolia');
  const [amt, setAmt] = useState('');
  const [fast, setFast] = useState(true);
  const [srcBal, setSrcBal] = useState<bigint | null>(null);
  const [srcBalErr, setSrcBalErr] = useState<string | null>(null);
  const [fee, setFee] = useState<{ fee: bigint; bps: number } | null>(null);
  const [feeErr, setFeeErr] = useState<string | null>(null);

  // run state
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<IrisMessage | null>(null);
  const [irisErr, setIrisErr] = useState<string | null>(null);
  const [arcBal, setArcBal] = useState<bigint | null>(null);
  const [depAmt, setDepAmt] = useState('');

  const src = SOURCES[flow?.source ?? source];
  const value = parseAmount(amt, USDC_DP);

  useEffect(() => {
    if (flow) return;
    let live = true;
    setSrcBal(null); setSrcBalErr(null);
    sourceClient(SOURCES[source]).readContract({ address: SOURCES[source].usdc, abi: cctpAbi, functionName: 'balanceOf', args: [address] })
      .then((b) => { if (live) setSrcBal(b as bigint); })
      .catch((e) => { if (live) setSrcBalErr(readError(e)); });
    return () => { live = false; };
  }, [source, address, flow]);

  useEffect(() => {
    if (flow || !fast || !value) { setFee(null); setFeeErr(null); return; }
    let live = true;
    const t = setTimeout(() => {
      fastFee(SOURCES[source].domain, value).then((f) => { if (live) { setFee(f); setFeeErr(f ? null : 'Circle offers no fast transfer on this route.'); } })
        .catch((e) => { if (live) setFeeErr(e?.message || 'Could not read the fee'); });
    }, 300);
    return () => { live = false; clearTimeout(t); };
  }, [source, fast, value, flow]);

  const readArcBal = useCallback(() => {
    arc.readContract({ address: usdcArc, abi: erc20Abi, functionName: 'balanceOf', args: [address] }).then(setArcBal).catch(() => setArcBal(null));
  }, [arc, usdcArc, address]);
  useEffect(() => { readArcBal(); }, [readArcBal, flow?.minted, flow?.depositHash]);

  // Poll Circle until the burn is attested; detect a mint already made (by you in another tab, or by a relayer).
  useEffect(() => {
    if (!flow?.burnHash || flow.minted) return;
    let live = true; let t: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const m = await irisMessage(SOURCES[flow.source].domain, flow.burnHash!);
        if (!live) return;
        setMsg(m); setIrisErr(null);
        if (attested(m)) {
          const used = await arc.readContract({ address: MESSAGE_TRANSMITTER_V2, abi: cctpAbi, functionName: 'usedNonces', args: [m!.eventNonce] });
          if (!live) return;
          if (used !== 0n) {
            const body = m!.decodedMessage?.decodedMessageBody;
            const minted = body?.amount ? BigInt(body.amount) - BigInt(body.feeExecuted ?? '0') : undefined;
            setFlow({ ...flow, mintedBy: flow.mintHash ? 'you' : 'relayer', mintHash: flow.mintHash ?? m!.destinationMintTxHash ?? undefined, minted: minted?.toString() ?? flow.amount });
          }
          return; // attested: stop polling, the mint button takes over
        }
      } catch (e: any) { if (live) setIrisErr(e?.message || 'Circle attestation API unreachable'); }
      if (live) t = setTimeout(tick, 5_000);
    };
    tick();
    return () => { live = false; clearTimeout(t); };
  }, [flow, arc, setFlow]);

  useEffect(() => {
    if (!flow?.minted || flow.depositHash || arcBal === null) return;
    const m = BigInt(flow.minted);
    const room = arcBal > GAS_BUFFER ? arcBal - GAS_BUFFER : 0n;
    setDepAmt((d) => d || plain(m < room ? m : room, USDC_DP));
  }, [flow?.minted, flow?.depositHash, arcBal]);

  /** Switch the wallet to `chain`. wagmi adds the chain to the wallet first if the wallet does not know it. */
  const ensureChain = async (chain: Chain) => {
    // Ask the connector: wagmi's cached chain can be stale when a mobile wallet switches network silently.
    const acct = getAccount(wagmiConfig);
    const walletChain = acct.connector ? await acct.connector.getChainId() : getChainId(wagmiConfig);
    if (walletChain === chain.id) return;
    await switchChain(wagmiConfig, { chainId: chain.id });
    const after = acct.connector ? await acct.connector.getChainId() : getChainId(wagmiConfig);
    if (after !== chain.id) throw new Error(`The wallet is still on another network. Switch it to ${chain.name} and try again. Nothing was sent.`);
  };

  /** Simulate, sign, wait. Throws with a readable reason. */
  const tx = async (chain: Chain, pub: PublicClient, call: { address: Address; abi: Abi; functionName: string; args: readonly unknown[] }) => {
    await ensureChain(chain);
    const acct = getAccount(wagmiConfig);
    if (String(acct.address ?? '').toLowerCase() !== address.toLowerCase()) throw new Error('The wallet account changed. Reconnect with the account shown in Hedgora. Nothing was sent.');
    const { request } = await pub.simulateContract({ account: address, ...(call as any) });
    const wallet = await getWalletClient(wagmiConfig, { chainId: chain.id });
    const hash = await wallet.writeContract(request as any);
    const rcpt = await pub.waitForTransactionReceipt({ hash, timeout: 300_000, pollingInterval: 2_000 });
    if (rcpt.status !== 'success') throw new Error(`The transaction reverted on ${chain.name}.`);
    return { hash, rcpt };
  };

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label); setErr(null);
    try { await fn(); } catch (e) { setErr(explainError(e)); } finally { setBusy(null); }
  };

  const maxFee = fast ? fee?.fee ?? null : 0n;
  const formError = amt === '' ? null : value === null ? amountProblem(amt, USDC_DP) : value === 0n ? 'Enter an amount above zero'
    : srcBal !== null && value > srcBal ? `More than your ${SOURCES[source].name} USDC balance`
    : maxFee !== null && value <= maxFee ? 'The amount must be larger than the fee' : null;

  const burn = () => run('burn', async () => {
    if (!value || maxFee === null) return;
    const s = SOURCES[source];
    const pub = sourceClient(s) as unknown as PublicClient;
    const draft: Flow = { v: 1, owner: address, source, amount: value.toString(), fast, maxFee: maxFee.toString() };
    const allowance = (await pub.readContract({ address: s.usdc, abi: cctpAbi, functionName: 'allowance', args: [address, TOKEN_MESSENGER_V2] })) as bigint;
    if (allowance < value) {
      setBusy('approve');
      await tx(s.chain, pub, { address: s.usdc, abi: cctpAbi as Abi, functionName: 'approve', args: [TOKEN_MESSENGER_V2, value] });
    }
    setBusy('burn');
    const { hash } = await tx(s.chain, pub, { address: TOKEN_MESSENGER_V2, abi: cctpAbi as Abi, functionName: 'depositForBurn',
      args: [value, ARC_DOMAIN, pad(address), s.usdc, zeroHash, maxFee, fast ? FAST_THRESHOLD : STANDARD_THRESHOLD] });
    setFlow({ ...draft, burnHash: hash });
  });

  const mint = () => run('mint', async () => {
    if (!flow || !msg || !attested(msg)) return;
    // Anyone may submit the message; if someone already did, minting again would revert.
    const used = await arc.readContract({ address: MESSAGE_TRANSMITTER_V2, abi: cctpAbi, functionName: 'usedNonces', args: [msg.eventNonce] });
    if (used !== 0n) {
      const body = msg.decodedMessage?.decodedMessageBody;
      setFlow({ ...flow, mintedBy: 'relayer', mintHash: msg.destinationMintTxHash ?? undefined,
        minted: (body?.amount ? BigInt(body.amount) - BigInt(body.feeExecuted ?? '0') : BigInt(flow.amount)).toString() });
      return;
    }
    const { hash, rcpt } = await tx(net.chain, arc, { address: MESSAGE_TRANSMITTER_V2, abi: cctpAbi as Abi, functionName: 'receiveMessage', args: [msg.message, msg.attestation] });
    const ev = parseEventLogs({ abi: cctpAbi, logs: rcpt.logs, eventName: 'MintAndWithdraw' })
      .find((l) => (l.args as any).mintRecipient?.toLowerCase() === address.toLowerCase());
    setFlow({ ...flow, mintHash: hash, mintedBy: 'you', minted: ((ev?.args as any)?.amount ?? BigInt(flow.amount)).toString() });
    changed(rcpt.blockNumber);
  });

  const depValue = parseAmount(depAmt, USDC_DP);
  const depRoom = arcBal !== null && arcBal > GAS_BUFFER ? arcBal - GAS_BUFFER : 0n;
  const depError = depAmt === '' ? null : depValue === null ? amountProblem(depAmt, USDC_DP) : depValue === 0n ? 'Enter an amount above zero'
    : arcBal !== null && depValue > depRoom ? 'Keep about 0.10 USDC in the wallet for gas on Arc' : null;

  const deposit = () => run('deposit', async () => {
    if (!flow || !depValue || depError || !vault) return;
    const allowance = await arc.readContract({ address: usdcArc, abi: erc20Abi, functionName: 'allowance', args: [address, vault] });
    if (allowance < depValue) {
      setBusy('approve-deposit');
      await tx(net.chain, arc, { address: usdcArc, abi: erc20Abi as Abi, functionName: 'approve', args: [vault, depValue] });
    }
    setBusy('deposit');
    const { hash, rcpt } = await tx(net.chain, arc, { address: vault, abi: reserveVaultAbi as Abi, functionName: 'deposit', args: [usdcArc, depValue] });
    setFlow({ ...flow, depositHash: hash, deposited: depValue.toString() });
    changed(rcpt.blockNumber);
  });

  if (!loaded) return <div className="topup"><div className="card"><Skeleton label="Loading" /></div></div>;

  const srcTx = (h: string) => `${src.explorer}/tx/${h}`;
  const isAttested = attested(msg);
  const steps: { title: string; state: StepState; body: ReactNode }[] = [
    { title: `Burn USDC on ${src.name}`,
      state: flow?.burnHash ? 'done' : busy === 'burn' || busy === 'approve' ? 'working' : 'active',
      body: flow?.burnHash
        ? <>Burned {fmtTok(BigInt(flow.amount), USDC_DP, 2)} USDC · <a className="link" href={srcTx(flow.burnHash)} target="_blank" rel="noreferrer">tx&nbsp;↗</a></>
        : busy === 'approve' ? 'Approve exactly this amount for Circle\'s TokenMessenger in the wallet…' : busy === 'burn' ? 'Confirm depositForBurn in the wallet…' : 'Approve (if needed) and burn on the source chain.' },
    { title: 'Circle attestation',
      state: !flow?.burnHash ? 'waiting' : isAttested || flow.minted ? 'done' : irisErr ? 'failed' : 'working',
      body: !flow?.burnHash ? (fast ? 'Fast transfers are usually attested within a minute.' : 'Standard transfers wait for source-chain finality: from minutes to over half an hour.')
        : isAttested || flow.minted ? 'Attested by Circle (Iris sandbox).'
        : irisErr ? <>{irisErr}. Retrying every 5 s.</>
        : <>Waiting for Circle: {msg ? msg.status.replace(/_/g, ' ') : 'not indexed yet'}{msg?.delayReason ? ` (${msg.delayReason})` : ''}. Checked every 5 s; you can close this page and come back.</> },
    { title: 'Mint on Arc Testnet',
      state: flow?.minted ? 'done' : busy === 'mint' ? 'working' : isAttested ? 'active' : 'waiting',
      body: flow?.minted
        ? <>Minted {fmtTok(BigInt(flow.minted), USDC_DP, 6)} USDC to {shortAddr(address)}{flow.mintedBy === 'relayer' ? ' (submitted by another account)' : ''}
            {flow.mintHash && <> · <a className="link" href={explorerTx(net, flow.mintHash)} target="_blank" rel="noreferrer">tx&nbsp;↗</a></>}</>
        : busy === 'mint' ? 'Confirm receiveMessage on Arc in the wallet…' : 'Submit the attested message to MessageTransmitterV2 on Arc. Gas on Arc is paid in USDC.' },
    { title: 'Deposit into your reserve',
      state: flow?.depositHash ? 'done' : busy === 'deposit' || busy === 'approve-deposit' ? 'working' : flow?.minted ? 'active' : 'waiting',
      body: flow?.depositHash
        ? <>Deposited {fmtTok(BigInt(flow.deposited!), USDC_DP, 2)} USDC · <a className="link" href={explorerTx(net, flow.depositHash)} target="_blank" rel="noreferrer">tx&nbsp;↗</a> · <Link className="link" href="/reserve">Open reserve</Link></>
        : 'Optional. Approves this exact amount, then deposits into the ReserveVault.' },
  ];

  const here = SOURCES[source];
  const needsSwitch = chainId !== null && chainId !== undefined && chainId !== here.chain.id;
  const receive = value && maxFee !== null && value > maxFee ? `${fmtTok(value - maxFee, USDC_DP, 6)} USDC` : null;
  const reset = () => { setFlow(null); setMsg(null); setDepAmt(''); setErr(null); };
  const complete = !!flow?.depositHash;

  return (
    <div className="topup stack">
      {!flow?.burnHash ? (
        <section className="card stack" aria-labelledby="topup-title">
          <h2 id="topup-title" className="sr-only">New top-up</h2>
          <div className="bridge-side">
            <div className="between"><span className="label">From</span><span className="row gap-2"><ChainLogo id={here.id} /><b>{here.name}</b></span></div>
            <div className="field">
              <span className="sr-only" id="topup-src-label">Source chain</span>
              <ChainSelect value={source} onChange={(id) => { setSource(id); setFee(null); }} disabled={!!busy} />
            </div>
            <AmountField label="Amount" value={amt} onChange={setAmt} symbol="USDC" decimals={USDC_DP} max={srcBal ?? undefined} shortcuts error={formError} disabled={!!busy}
              balance={srcBal !== null ? <>Balance {fmtTok(srcBal, USDC_DP, 2)}</> : srcBalErr ? 'Balance unavailable' : <SkeletonText label="Reading the balance" />}
              hint={srcBalErr ? <>Could not read the {here.name} balance: {srcBalErr}</> : <>You also need {here.name}’s own token for gas.</>} />
          </div>
          <span className="bridge-arrow" aria-hidden><IArrowDown size={18} /></span>
          <div className="bridge-side">
            <div className="between"><span className="label">To</span><span className="row gap-2"><NetLogo id={net.id} /><b>{net.label}</b></span></div>
            <div className="between"><span className="value">{receive ?? '—'}</span><TokenIcon symbol="USDC" size={28} /></div>
            <span className="tiny muted">At least this much, to your wallet <span className="mono">{shortAddr(address)}</span></span>
          </div>
          <div className="segmented is-block" role="group" aria-label="Transfer speed">
            <button aria-pressed={fast} onClick={() => setFast(true)} disabled={!!busy}>Fast</button>
            <button aria-pressed={!fast} onClick={() => setFast(false)} disabled={!!busy}>Standard</button>
          </div>
          <Kv items={[
            ['Circle fee, at most', fast ? (feeErr ? <span className="t-warning" key="f">{feeErr}</span> : fee ? `${fmtTok(fee.fee, USDC_DP, 6)} USDC (${fee.bps} bps)` : value ? <SkeletonText key="f" label="Reading the Circle fee" /> : '—') : '0 USDC'],
            ['Usual time', fast ? 'Within about a minute' : 'Minutes to over half an hour'],
            ['Signatures', 'Approve and burn here, then mint on Arc'],
          ]} />
          {needsSwitch && <Notice tone="warning" title={`Your wallet is not on ${here.name}`}>It will ask to switch to {here.name} first. Nothing is sent until the network matches.</Notice>}
          {err && <Notice tone="danger" role="alert" title="Nothing was moved">{err}</Notice>}
          <button className="btn btn-primary btn-block btn-lg" onClick={burn} disabled={!!busy || !value || !!formError || maxFee === null} aria-busy={!!busy}>
            {busy ? <><span className="spinner" aria-hidden />{busy === 'approve' ? 'Approval: confirm in your wallet' : 'Confirm in your wallet'}</> : `Burn on ${here.name}`}
          </button>
          {srcBal === 0n && <p className="tiny muted">No USDC on {here.name}. The <a className="link" href="https://faucet.circle.com" target="_blank" rel="noreferrer">Circle faucet&nbsp;↗</a> sends testnet USDC on each of these chains.</p>}
        </section>
      ) : (
        <section className="card is-featured stack" aria-label="Transfer">
          <div className="between">
            <div><span className="value">{fmtTok(BigInt(flow.amount), USDC_DP, 2)} USDC</span><div className="card-sub">{src.name} → {net.label}, {flow.fast ? 'fast' : 'standard'}</div></div>
            {complete || (flow.minted && !busy) ? <button className="btn btn-secondary btn-sm" onClick={reset}>New top-up</button> : null}
          </div>
          <p className="tiny muted">{complete ? 'Finished: the USDC is in your reserve.' : flow.minted ? 'The USDC is in your Arc wallet, not in the reserve yet.' : 'Saved in this browser: you can close the page and come back.'}</p>
        </section>
      )}

      <section className="card stack" aria-labelledby="topup-steps">
        <h2 id="topup-steps" className="card-title">Progress</h2>
        <ol className="tx-steps">
          {steps.map((s, i) => (
            <li key={s.title} data-state={s.state === 'working' ? 'confirming' : s.state === 'active' ? 'wallet' : s.state === 'done' ? 'confirmed' : s.state === 'failed' ? 'failed' : 'pending'}>
              <span className="tx-dot" aria-hidden>{s.state === 'done' ? <ICheck size={14} /> : s.state === 'failed' ? <IAlert size={14} /> : i + 1}</span>
              <span className="tx-label"><span className="tx-title">{s.title}</span><span className="tiny muted">{s.body}</span></span>
            </li>
          ))}
        </ol>
        {flow?.burnHash && !flow.minted && (
          <button className="btn btn-primary btn-block" onClick={mint} disabled={!!busy || !isAttested} aria-busy={busy === 'mint'}>{busy === 'mint' ? <><span className="spinner" aria-hidden />Confirm in your wallet</> : isAttested ? 'Mint on Arc Testnet' : 'Waiting for attestation…'}</button>
        )}
        {flow?.minted && !flow.depositHash && (
          <div className="inset stack-sm">
            <AmountField label="Deposit into the USDC reserve" value={depAmt} onChange={setDepAmt} symbol="USDC" decimals={USDC_DP} max={depRoom} shortcuts error={depError} disabled={!!busy}
              hint={arcBal !== null ? <>{fmtTok(arcBal, USDC_DP, 2)} USDC in your wallet on Arc. Max keeps 0.10 for gas.</> : undefined} />
            <button className="btn btn-primary" onClick={deposit} disabled={!!busy || !depValue || !!depError || !vault} aria-busy={busy === 'deposit' || busy === 'approve-deposit'}>{busy === 'deposit' || busy === 'approve-deposit' ? <><span className="spinner" aria-hidden />Confirm in your wallet</> : 'Approve and deposit'}</button>
          </div>
        )}
        {flow?.burnHash && err && <Notice tone="danger" role="alert">{err}</Notice>}
      </section>

      <details className="card fold">
        <summary>Contracts used</summary>
        <p className="small secondary mt-2">
          Circle CCTP V2 TokenMessengerV2 <code>{shortAddr(TOKEN_MESSENGER_V2)}</code> on the source chain (CCTP domain {src.domain}) and MessageTransmitterV2{' '}
          <a className="link" href={explorerAddress(net, MESSAGE_TRANSMITTER_V2)} target="_blank" rel="noreferrer">{shortAddr(MESSAGE_TRANSMITTER_V2)}&nbsp;↗</a> on Arc (domain {ARC_DOMAIN}),
          attestations from Circle&apos;s Iris sandbox API, finality threshold {fast ? FAST_THRESHOLD : STANDARD_THRESHOLD}. Hedgora&apos;s own contracts are not involved until the deposit into the{' '}
          <a className="link" href={explorerAddress(net, vault)} target="_blank" rel="noreferrer">Reserve Vault&nbsp;↗</a>. <Link className="link" href="/docs#sources">Sources</Link>
        </p>
      </details>
    </div>
  );
}

/** Chain logos, from CoinGecko's asset platform images (public/chains). */
const CHAIN_LOGO: Record<SourceId, string> = {
  'eth-sepolia': '/chains/ethereum.png', 'base-sepolia': '/chains/base.png', 'arb-sepolia': '/chains/arbitrum.png',
  'op-sepolia': '/chains/optimism.png', 'avax-fuji': '/chains/avalanche.png',
};

function ChainLogo({ id }: { id: SourceId }) {
  return <img className="chain-logo" src={CHAIN_LOGO[id]} alt="" aria-hidden width={22} height={22} />;
}

/** Source chain picker with logos. A native select cannot show images, so this is a listbox:
 *  arrows, Home, End, Enter or Space to pick, Esc or Tab to close. */
function ChainSelect({ value, onChange, disabled }: { value: SourceId; onChange: (id: SourceId) => void; disabled?: boolean }) {
  const ids = Object.keys(SOURCES) as SourceId[];
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const btn = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const ref = useDismiss(open, () => setOpen(false));
  const close = (focus: boolean) => { setOpen(false); if (focus) btn.current?.focus(); };
  const show = () => { setActive(Math.max(0, ids.indexOf(value))); setOpen(true); };
  useEffect(() => { if (open) list.current?.focus({ preventScroll: true }); }, [open]);
  const pick = (i: number) => { onChange(ids[i]); close(true); };
  const onListKey = (e: KeyboardEvent) => {
    const last = ids.length - 1;
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(last, a + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === 'Home') { e.preventDefault(); setActive(0); }
    else if (e.key === 'End') { e.preventDefault(); setActive(last); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(active); }
    else if (e.key === 'Escape') { e.preventDefault(); close(true); }
    else if (e.key === 'Tab') close(false);
  };
  return (
    <div className="chain-select" ref={ref}>
      <button ref={btn} type="button" id="topup-src" className="form-field chain-select-btn" aria-haspopup="listbox" aria-expanded={open}
        aria-labelledby="topup-src-label topup-src" disabled={disabled}
        onClick={() => (open ? close(false) : show())}
        onKeyDown={(e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); show(); } }}>
        <ChainLogo id={value} /><span>{SOURCES[value].name}</span><IChevronDown size={16} />
      </button>
      {open && (
        <ul ref={list} className="chain-menu" role="listbox" tabIndex={-1} aria-labelledby="topup-src-label"
          aria-activedescendant={`topup-src-${ids[active]}`} onKeyDown={onListKey}>
          {ids.map((id, i) => (
            <li key={id} id={`topup-src-${id}`} role="option" aria-selected={id === value} data-active={i === active}
              onMouseMove={() => { if (active !== i) setActive(i); }} onClick={() => pick(i)}>
              <ChainLogo id={id} /><span>{SOURCES[id].name}</span>{id === value && <ICheck size={15} />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
