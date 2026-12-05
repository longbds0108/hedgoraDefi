'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { createWalletClient, custom, erc20Abi, pad, parseEventLogs, zeroHash, type Abi, type Address, type Chain, type Hex, type PublicClient } from 'viem';
import { PageHeader } from '@/components/app-shell';
import { AmountField, fmtTok, parseAmount, plain } from '@/components/hedgora-ui';
import { Kv, Notice } from '@/components/ui';
import { ICheck, IAlert } from '@/components/icons';
import { reserveVaultAbi } from '@/lib/abi';
import { useApp, shortAddr } from '@/lib/app-state';
import { explorerAddress, explorerTx } from '@/lib/chain';
import { explainError, readClient } from '@/lib/hedgora';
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
      <PageHeader title="Top up from another testnet"
        sub="Move testnet USDC to Arc with Circle CCTP V2: burn it on the source chain, wait for Circle's attestation, mint it on Arc, then deposit it into your reserve." />
      <TopUp />
    </div>
  );
}

function TopUp() {
  const { net, address, hasProvider, connect, connecting, walletError } = useApp();
  if (net.realFunds) return (
    <Notice tone="neutral" title="Testnet only">This page uses Circle's testnet CCTP contracts and attestation service. Switch Hedgora to Arc Testnet in Settings.</Notice>
  );
  if (!address) return (
    <div className="card stack">
      <p className="muted">Connect the wallet that holds testnet USDC on the source chain. The same address receives the USDC on Arc.</p>
      <div><button className="btn btn-primary" onClick={connect} disabled={connecting || !hasProvider}>{connecting ? 'Connecting…' : 'Connect wallet'}</button></div>
      {!hasProvider && <p className="tiny muted">No browser wallet detected.</p>}
      {walletError && <p className="tiny t-danger">{walletError}</p>}
    </div>
  );
  return <TopUpFlow key={address} address={address} />;
}

function TopUpFlow({ address }: { address: Address }) {
  const { net } = useApp();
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
      .catch((e) => { if (live) setSrcBalErr(e?.shortMessage || e?.message || 'RPC error'); });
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

  /** Switch the wallet to `chain`, adding it if the wallet does not know it. */
  const ensureChain = async (chain: Chain, rpc: string) => {
    const eth = window.ethereum!;
    const hex = `0x${chain.id.toString(16)}`;
    const cur = parseInt((await eth.request({ method: 'eth_chainId' })) as string, 16);
    if (cur === chain.id) return;
    try { await eth.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: hex }] }); }
    catch (e: any) {
      if (e?.code !== 4902) throw e;
      await eth.request({ method: 'wallet_addEthereumChain', params: [{ chainId: hex, chainName: chain.name, nativeCurrency: chain.nativeCurrency,
        rpcUrls: [rpc], blockExplorerUrls: chain.blockExplorers ? [chain.blockExplorers.default.url] : [] }] });
    }
    const now = parseInt((await eth.request({ method: 'eth_chainId' })) as string, 16);
    if (now !== chain.id) throw new Error(`The wallet is still on another network. Switch it to ${chain.name} and try again. Nothing was sent.`);
  };

  /** Simulate, sign, wait. Throws with a readable reason. */
  const tx = async (chain: Chain, rpc: string, pub: PublicClient, call: { address: Address; abi: Abi; functionName: string; args: readonly unknown[] }) => {
    const eth = window.ethereum!;
    await ensureChain(chain, rpc);
    const accts = (await eth.request({ method: 'eth_accounts' })) as string[];
    if (String(accts[0] ?? '').toLowerCase() !== address.toLowerCase()) throw new Error('The wallet account changed. Reconnect with the account shown in Hedgora. Nothing was sent.');
    const { request } = await pub.simulateContract({ account: address, ...(call as any) });
    const wallet = createWalletClient({ account: address, chain, transport: custom(eth) });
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
  const formError = amt === '' ? null : value === null ? 'Enter a valid amount' : value === 0n ? 'Enter an amount above zero'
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
      await tx(s.chain, s.rpc, pub, { address: s.usdc, abi: cctpAbi as Abi, functionName: 'approve', args: [TOKEN_MESSENGER_V2, value] });
    }
    setBusy('burn');
    const { hash } = await tx(s.chain, s.rpc, pub, { address: TOKEN_MESSENGER_V2, abi: cctpAbi as Abi, functionName: 'depositForBurn',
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
    const { hash, rcpt } = await tx(net.chain, net.rpc, arc, { address: MESSAGE_TRANSMITTER_V2, abi: cctpAbi as Abi, functionName: 'receiveMessage', args: [msg.message, msg.attestation] });
    const ev = parseEventLogs({ abi: cctpAbi, logs: rcpt.logs, eventName: 'MintAndWithdraw' })
      .find((l) => (l.args as any).mintRecipient?.toLowerCase() === address.toLowerCase());
    setFlow({ ...flow, mintHash: hash, mintedBy: 'you', minted: ((ev?.args as any)?.amount ?? BigInt(flow.amount)).toString() });
  });

  const depValue = parseAmount(depAmt, USDC_DP);
  const depRoom = arcBal !== null && arcBal > GAS_BUFFER ? arcBal - GAS_BUFFER : 0n;
  const depError = depAmt === '' ? null : depValue === null ? 'Enter a valid amount' : depValue === 0n ? 'Enter an amount above zero'
    : arcBal !== null && depValue > depRoom ? 'Keep about 0.10 USDC in the wallet for gas on Arc' : null;

  const deposit = () => run('deposit', async () => {
    if (!flow || !depValue || depError || !vault) return;
    const allowance = await arc.readContract({ address: usdcArc, abi: erc20Abi, functionName: 'allowance', args: [address, vault] });
    if (allowance < depValue) {
      setBusy('approve-deposit');
      await tx(net.chain, net.rpc, arc, { address: usdcArc, abi: erc20Abi as Abi, functionName: 'approve', args: [vault, depValue] });
    }
    setBusy('deposit');
    const { hash } = await tx(net.chain, net.rpc, arc, { address: vault, abi: reserveVaultAbi as Abi, functionName: 'deposit', args: [usdcArc, depValue] });
    setFlow({ ...flow, depositHash: hash, deposited: depValue.toString() });
  });

  if (!loaded) return <div className="card" aria-busy="true"><div className="skeleton-loader" /></div>;

  const srcTx = (h: string) => `${src.explorer}/tx/${h}`;
  const isAttested = attested(msg);
  const steps: { title: string; state: StepState; body: ReactNode }[] = [
    { title: `Burn USDC on ${src.name}`,
      state: flow?.burnHash ? 'done' : busy === 'burn' || busy === 'approve' ? 'working' : 'active',
      body: flow?.burnHash
        ? <>Burned {fmtTok(BigInt(flow.amount), USDC_DP, 2)} USDC · <a className="link" href={srcTx(flow.burnHash)} target="_blank" rel="noreferrer">tx ↗</a></>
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
            {flow.mintHash && <> · <a className="link" href={explorerTx(net, flow.mintHash)} target="_blank" rel="noreferrer">tx ↗</a></>}</>
        : busy === 'mint' ? 'Confirm receiveMessage on Arc in the wallet…' : 'Submit the attested message to MessageTransmitterV2 on Arc. Gas on Arc is paid in USDC.' },
    { title: 'Deposit into your reserve',
      state: flow?.depositHash ? 'done' : busy === 'deposit' || busy === 'approve-deposit' ? 'working' : flow?.minted ? 'active' : 'waiting',
      body: flow?.depositHash
        ? <>Deposited {fmtTok(BigInt(flow.deposited!), USDC_DP, 2)} USDC · <a className="link" href={explorerTx(net, flow.depositHash)} target="_blank" rel="noreferrer">tx ↗</a> · <Link className="link" href="/reserve">Open reserve</Link></>
        : 'Optional. Approves this exact amount, then deposits into the ReserveVault.' },
  ];

  return (
    <div className="stack">
      {!flow?.burnHash && (
        <div className="card stack">
          <div className="card-header" style={{ marginBottom: 0 }}><div><div className="card-title">New top-up</div><div className="card-sub">Recipient on Arc: your connected address {shortAddr(address)}</div></div></div>
          <div className="field">
            <label className="field-label" htmlFor="topup-src">Source chain</label>
            <select id="topup-src" className="form-field" value={source} onChange={(e) => { setSource(e.target.value as SourceId); setAmt(''); }} disabled={!!busy}>
              {Object.values(SOURCES).map((s) => <option key={s.id} value={s.id}>{s.name} (CCTP domain {s.domain})</option>)}
            </select>
          </div>
          <AmountField label="Amount" value={amt} onChange={setAmt} symbol="USDC" decimals={USDC_DP} max={srcBal ?? undefined} error={formError} disabled={!!busy}
            hint={srcBalErr ? <>Could not read the {SOURCES[source].name} balance: {srcBalErr}</> : srcBal !== null ? <>{fmtTok(srcBal, USDC_DP, 2)} USDC on {SOURCES[source].name}. You also need its native token for gas.</> : 'Reading balance…'} />
          <div className="segmented" role="group" aria-label="Transfer speed">
            <button aria-pressed={fast} onClick={() => setFast(true)} disabled={!!busy}>Fast</button>
            <button aria-pressed={!fast} onClick={() => setFast(false)} disabled={!!busy}>Standard</button>
          </div>
          <Kv items={[
            ['Circle fee (max)', fast ? (feeErr ? <span className="t-warning" key="f">{feeErr}</span> : fee ? `${fmtTok(fee.fee, USDC_DP, 6)} USDC (${fee.bps} bps)` : value ? 'Reading…' : '—') : '0 USDC'],
            ['You receive on Arc (at least)', value && maxFee !== null && value > maxFee ? `${fmtTok(value - maxFee, USDC_DP, 6)} USDC` : '—'],
            ['Finality threshold', fast ? `${FAST_THRESHOLD} (fast, soft finality)` : `${STANDARD_THRESHOLD} (standard, hard finality)`],
          ]} />
          <button className="btn btn-primary" onClick={burn} disabled={!!busy || !value || !!formError || maxFee === null}>
            {busy ? 'Working…' : `Burn on ${SOURCES[source].name}`}
          </button>
          {srcBal === 0n && <p className="tiny muted">No USDC on {SOURCES[source].name}. The <a className="link" href="https://faucet.circle.com" target="_blank" rel="noreferrer">Circle faucet ↗</a> sends testnet USDC on each of these chains.</p>}
        </div>
      )}

      {flow?.burnHash && (
        <div className="card stack">
          <div className="between">
            <div><div className="card-title">{fmtTok(BigInt(flow.amount), USDC_DP, 2)} USDC from {src.name}</div>
              <div className="card-sub">{flow.fast ? 'Fast' : 'Standard'} transfer · saved in this browser</div></div>
            {(flow.depositHash || flow.minted) && !busy && <button className="btn btn-secondary btn-sm" onClick={() => { setFlow(null); setMsg(null); setDepAmt(''); setErr(null); }}>New top-up</button>}
          </div>
        </div>
      )}

      <div className="card stack">
        <div className="card-title">Steps</div>
        <ol className="tx-steps">
          {steps.map((s, i) => (
            <li key={s.title} data-state={s.state === 'working' ? 'mining' : s.state === 'active' ? 'waiting' : s.state}>
              <span className="tx-dot" aria-hidden>{s.state === 'done' ? <ICheck size={12} /> : s.state === 'failed' ? <IAlert size={12} /> : i + 1}</span>
              <span className="tx-label"><strong>{s.title}</strong><span className="tiny muted">{s.body}</span></span>
            </li>
          ))}
        </ol>
        {flow?.burnHash && !flow.minted && (
          <button className="btn btn-primary" onClick={mint} disabled={!!busy || !isAttested}>{busy === 'mint' ? 'Working…' : isAttested ? 'Mint on Arc Testnet' : 'Waiting for attestation…'}</button>
        )}
        {flow?.minted && !flow.depositHash && (
          <div className="stack-sm">
            <AmountField label="Deposit into the USDC reserve" value={depAmt} onChange={setDepAmt} symbol="USDC" decimals={USDC_DP} max={depRoom} error={depError} disabled={!!busy}
              hint={arcBal !== null ? <>{fmtTok(arcBal, USDC_DP, 2)} USDC in your wallet on Arc. Max keeps 0.10 for gas.</> : undefined} />
            <button className="btn btn-primary" onClick={deposit} disabled={!!busy || !depValue || !!depError || !vault}>{busy === 'deposit' || busy === 'approve-deposit' ? 'Working…' : 'Approve and deposit'}</button>
          </div>
        )}
        {err && <Notice tone="danger" role="alert">{err}</Notice>}
      </div>

      <Notice tone="neutral" title="Contracts used">
        Circle CCTP V2 TokenMessengerV2 <code>{shortAddr(TOKEN_MESSENGER_V2)}</code> on the source chain and MessageTransmitterV2{' '}
        <a className="link" href={explorerAddress(net, MESSAGE_TRANSMITTER_V2)} target="_blank" rel="noreferrer">{shortAddr(MESSAGE_TRANSMITTER_V2)} ↗</a> on Arc (domain {ARC_DOMAIN}),
        attestations from Circle's Iris sandbox API. Hedgora's own contracts are not involved until the deposit into the{' '}
        <a className="link" href={explorerAddress(net, vault)} target="_blank" rel="noreferrer">Reserve Vault ↗</a>. Addresses and sources: <Link className="link" href="/docs#sources">docs</Link>.
      </Notice>
    </div>
  );
}
