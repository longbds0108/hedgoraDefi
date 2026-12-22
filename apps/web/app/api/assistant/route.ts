/**
 * AI assistant backed by DeepSeek (OpenAI-compatible chat completions).
 * - The API key stays on the server (DEEPSEEK_API_KEY). It is never sent to the browser.
 * - On-chain context is read here, on the server, from the Hedgora contracts, so the model only sees
 *   real numbers. The wallet address itself is not sent to DeepSeek, only the figures.
 * - The assistant is read-only: it cannot sign or send anything.
 */
import { formatUnits, isAddress, type Address } from 'viem';
import { NETWORKS, STABLES, type NetworkId } from '@/lib/chain';
import { SKIP_TEXT, readPortfolio, type Portfolio } from '@/lib/hedgora';
import { limitBlocksToday, nextLimitReset, policyReach } from '@/lib/repay-floor';
import { tipText } from '@/lib/tip';
import {
  UPSTREAM_HEADERS_TIMEOUT_MS, UPSTREAM_IDLE_TIMEOUT_MS, UPSTREAM_TOTAL_TIMEOUT_MS,
  bodyTooLarge, chooseLimiter, clientKey, conversationTooLong,
} from '@/lib/assistant-guard';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const BASE = (process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').replace(/\/$/, '');
const MODEL = process.env.DEEPSEEK_MODEL || 'deepseek-chat';
const MAX_MESSAGES = 20;
const MAX_CHARS = 4000;

/** Durable when UPSTASH_* or KV_* REST env is set; otherwise per instance, with a warning in the server log. */
const limiter = chooseLimiter(process.env);

export async function GET() {
  return Response.json({ configured: Boolean(process.env.DEEPSEEK_API_KEY), provider: 'DeepSeek', model: MODEL });
}

const n = (x: bigint, d: number, dp = 4) => Number(formatUnits(x, d)).toFixed(dp);
const hf = (x: bigint | null) => (x === null ? 'no debt' : x > 10n ** 30n ? 'infinite' : Number(formatUnits(x, 18)).toFixed(3));

/** What the policy really does when the loan reaches its trigger, in words the model can repeat. */
function atTrigger(p: Portfolio, x: Portfolio['policies'][number], d: number, s: string): string {
  const pos = p.positions.find((q) => q.livePolicyId === x.id);
  if (!pos || pos.debt === 0n || pos.price === 0n) return 'no debt to repay';
  if (x.status !== 'active' || x.expired) return 'nothing: the policy is paused or expired';
  const r = policyReach(pos, x.params, x.allocation, d);
  if (r.tooSmall === 'funds') return 'NOTHING IS REPAID: the funds or limits allow less than 2.00, which the contract refuses. The user must add funds or raise the limits';
  if (r.tooSmall === 'levels') return `nothing is repaid at the trigger itself: the repayment would be under 2.00. ${r.startHf ? `Repayments start only at HF ${hf(r.startHf)}` : 'It would not act before liquidation'}. Raising the target fixes it`;
  return r.pv.repayAtTrigger > 0n ? `repays about ${n(r.pv.repayAtTrigger, d, 2)} ${s}` : 'nothing is repaid: no funds are set aside';
}

/** Whether today's limit leaves room for another repayment, in words the model can repeat. */
function today(p: Portfolio, x: Portfolio['policies'][number], d: number, s: string): string {
  const pos = p.positions.find((q) => q.livePolicyId === x.id);
  if (pos && limitBlocksToday(pos.debt, x.params, x.allocation, x.remainingDaily, d))
    return `NO REPAYMENT CAN BE SENT TODAY: only ${n(x.remainingDaily, d, 2)} ${s} of the daily limit is left, too little for the 2.00 minimum plus its fee. The limit starts again at ${new Date(nextLimitReset(p.blockTime) * 1000).toISOString()}; raising the daily limit also fixes it`;
  return `${n(x.remainingDaily, d, 2)} ${s} of the daily limit is left`;
}

/** Compact, human-unit snapshot. Only what the model needs to explain the position. */
function snapshot(netId: NetworkId, p: Portfolio) {
  const net = NETWORKS[netId];
  return {
    network: net.label, block: p.block.toString(), blockTime: new Date(p.blockTime * 1000).toISOString(),
    protocolPaused: p.paused, maxOracleAgeSeconds: p.maxOracleAge,
    reserves: Object.values(p.reserves).map((r) => ({ token: r.token, wallet: n(r.wallet, r.decimals, 2), free: n(r.free, r.decimals, 2), allocated: n(r.allocated, r.decimals, 2) })),
    positions: p.positions.filter((x) => x.collateral > 0n || x.debt > 0n).map((x) => {
      const d = net.tokens[x.market.debt].decimals;
      return {
        market: `${x.market.collateral.symbol}/${x.market.debt} (${x.market.mock ? (x.borrowRatePerSecond === null ? 'testnet mock market: no interest, no liquidation' : 'testnet mock market: simple interest, liquidation below HF 1.00') : x.market.label})`,
        collateral: `${n(x.collateral, x.market.collateral.decimals, 6)} ${x.market.collateral.symbol}`,
        collateralValue: `${n(x.collateralValue, d, 2)} ${x.market.debt}`,
        oraclePrice: `${n(x.price, x.feedDecimals, 2)} ${x.market.debt} per ${x.market.collateral.symbol}`,
        oracleAgeSeconds: p.blockTime - x.priceUpdatedAt,
        debt: `${n(x.debt, d, 2)} ${x.market.debt}`,
        liquidationThreshold: Number(formatUnits(x.lt, 18)),
        healthFactor: hf(x.hf),
        protectedByPolicy: x.livePolicyId === 0n ? null : Number(x.livePolicyId),
      };
    }),
    policies: p.policies.filter((x) => x.status === 'active' || x.status === 'paused').map((x) => {
      const s = x.stable ?? 'USDC';
      const d = net.tokens[s].decimals;
      return {
        id: Number(x.id), status: x.expired ? 'expired' : x.status, debtAsset: s,
        trigger: hf(x.params.trigger), target: hf(x.params.target),
        allocation: n(x.allocation, d, 2), maxPerRepayment: n(x.params.maxPerExecution, d, 2),
        dailyLimit: n(x.params.dailyLimit, d, 2), dailyRemaining: n(x.remainingDaily, d, 2),
        cooldownMinutes: Math.round(x.params.cooldown / 60), expires: new Date(x.params.expiry * 1000).toISOString(),
        lastRepayment: x.lastExecutedAt ? new Date(x.lastExecutedAt * 1000).toISOString() : null,
        executorTip: tipText(x.params.tipBps, x.params.tipMax, `${n(x.params.tipMax, d, 2)} ${s}`),
        whoCanExecute: x.params.keeperOnly ? 'allowlisted keepers only' : 'anyone',
        atTrigger: atTrigger(p, x, d, s),
        today: today(p, x, d, s),
        keeperCheckNow: x.quote ? (x.quote.skip === 'None' ? `executable: would repay ${n(x.quote.amount, d, 6)} ${s}${x.quote.tip ? ` plus a ${n(x.quote.tip, d, 6)} ${s} tip to the caller` : ''}` : SKIP_TEXT[x.quote.skip]) : 'quote unavailable',
      };
    }),
  };
}

const SYSTEM = `You are the Hedgora assistant. Hedgora protects crypto loans: the user deposits a stablecoin reserve (USDC or EURC) and signs a policy; when the position's health factor (HF) falls to the trigger, anyone may call executeProtection (Hedgora runs a keeper 24/7; a policy can opt into keeper-only) and the contract repays debt from the policy allocation toward the target HF, capped by every limit.

Facts about Hedgora:
- HF = collateralValue × liquidationThreshold / debt. HF below 1.00 means liquidatable.
- budget = min(allocation, maxPerRepayment, dailyRemaining); repayment = min(desired, debt, budget), where desired = debt − collateralValue × LT / target.
- Optional executor tip = min(max(repayment × tipBps / 10000, 0.01), tipMax, repayment), tipBps at most 50 (0.5 %). The contract skips a repayment under 2.00 unless it clears the whole debt (RepayTooSmall), so the tip stays within 0.5 % of any partial repayment. It is paid to the caller from the same allocation, only after the repayment succeeds, and repayment + tip never exceed the budget.
- Same-asset repayment only: USDC debt is repaid from the USDC reserve, EURC debt from the EURC reserve. No currency swap.
- The caller cannot choose the amount, the recipient or any limit. The owner can pause, edit, add or release funds, or revoke at any time.
- Status, use exactly: "Arc Testnet = live, unaudited. Arc Mainnet contracts are deployed for integration testing only; the app is read-only there." Testnet markets are Hedgora's own test market: main markets take Circle's testnet cirBTC (Circle faucet) as collateral, fallback markets take mintable mcirBTC. Prices come from Hedgora mock feeds because Arc Testnet has no live keyless BTC feed; since 2026-12-10 each feed is owned by a relay contract that writes only BTC prices signed by Pyth Pro, after the Pyth Pro verifier on Arc checks the signature; a separate service relays them 24/7, and proof runs move the price on purpose.
- USDC on another testnet (Ethereum, Base, Arbitrum or OP Sepolia, Avalanche Fuji) can be moved to Arc with the Top up page (Circle CCTP V2), then deposited into the reserve.
- The Morpho Blue adapter is deployed on Arc Mainnet only (integration testing). Aave V4 is live on Arc Mainnet (Main Spoke, Forex Spoke), not on Arc Testnet; Hedgora's Aave V4 adapter is fork-tested against the Arc Main Spoke but not deployed on any Arc network. Do not say Hedgora protects Morpho or Aave positions on testnet, and do not say it protects any position on mainnet while mainnet is paused or read-only.

Rules:
- You are read-only. You cannot sign, send transactions, move funds or change settings. When the user wants an action, tell them which screen to use (Reserve Vault, My Positions, Protect Loan) and that they will review and sign it in their wallet.
- For what a policy will do when its trigger is reached, rely on its atTrigger field, and lead with it when it says nothing is repaid.
- A repayment under 2.00 is never sent unless it clears the whole debt: not partly, not smaller. If the budget (allocation, max per repayment or what is left today) is under 2.00 plus the fee, the repayment is 0, so the health factor after it is unchanged. Never compute a scenario with a smaller repayment. When the today field says no repayment can be sent today, lead with it.
- Speak plainly: do not print snapshot field names such as atTrigger, dailyRemaining or keeperCheckNow.
- Use only the numbers in the ON-CHAIN SNAPSHOT. Never invent balances, prices, transactions or audit claims. If data is missing, say so.
- Show the calculation when you compute something. Label scenarios ("if the price falls 20%") as hypothetical.
- When drafting a policy, give trigger, target, max per repayment, daily limit, cooldown, expiry and allocation, and explain each briefly.
- Prices can move faster than a keeper can act; protection reduces risk but does not guarantee against liquidation. This is not financial advice.
- Reply in the user's language (Vietnamese if they write Vietnamese). Be concise. Use short paragraphs and lists.`;

type Msg = { role: 'user' | 'assistant'; content: string };

export async function POST(req: Request) {
  const key = process.env.DEEPSEEK_API_KEY;
  if (!key) return Response.json({ error: 'The assistant is not configured: DEEPSEEK_API_KEY is not set on the server.' }, { status: 503 });
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'local';
  const rate = await limiter.hit(clientKey(ip));
  if (rate.limited) return Response.json({ error: 'Too many requests. Wait a few minutes and try again.' }, { status: 429 });

  const raw = await req.text();
  if (bodyTooLarge(req.headers.get('content-length'), Buffer.byteLength(raw))) return Response.json({ error: 'The request is too large.' }, { status: 413 });
  let body: { network?: string; address?: string; share?: boolean; messages?: Msg[] };
  try { body = JSON.parse(raw); } catch { return Response.json({ error: 'Invalid JSON' }, { status: 400 }); }
  const msgs = (body.messages ?? []).filter((m) => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string').slice(-MAX_MESSAGES);
  if (!msgs.length || msgs[msgs.length - 1].role !== 'user') return Response.json({ error: 'Send a user message.' }, { status: 400 });
  if (msgs.some((m) => m.content.length > MAX_CHARS)) return Response.json({ error: `Messages are limited to ${MAX_CHARS} characters.` }, { status: 400 });
  if (conversationTooLong(msgs)) return Response.json({ error: 'The conversation is too long. Start a new chat.' }, { status: 413 });

  const netId: NetworkId = body.network === 'mainnet' ? 'mainnet' : 'testnet';
  const net = NETWORKS[netId];
  let context = 'ON-CHAIN SNAPSHOT: not shared. Do not comment on whether a wallet is connected. If the question needs the user\'s own figures, say no positions were shared with you, and that answers about their loans need a connected wallet with "Share my on-chain positions" turned on next to this chat.';
  // Told to the browser in a header so the page can say which data the answer rests on.
  let snap: 'not-shared' | 'ok' | 'empty' | 'failed' | 'not-deployed' = 'not-shared';
  let snapBlock = '';
  if (body.share && body.address && isAddress(body.address)) {
    if (!net.deployed) { snap = 'not-deployed'; context = `ON-CHAIN SNAPSHOT: Hedgora is not deployed on ${net.label}, so there are no positions or policies to read.`; }
    else {
      try {
        const p = await readPortfolio(net, body.address as Address);
        const s = snapshot(netId, p);
        snapBlock = p.block.toString();
        const empty = !p.positions.some((x) => x.debt > 0n || x.collateral > 0n) && !p.policies.length && !STABLES.some((k) => p.reserves[k].free > 0n || p.reserves[k].allocated > 0n);
        snap = empty ? 'empty' : 'ok';
        context = `ON-CHAIN SNAPSHOT (read by the server from the Hedgora contracts just now):\n${JSON.stringify(s)}${empty ? '\nThis wallet has no Hedgora position, reserve or policy yet: say so plainly and point to the test-loan card on Home or Protect (mint test BTC, open a test loan, then protect it); do not invent numbers.' : ''}`;
      } catch (e: any) { snap = 'failed'; context = `ON-CHAIN SNAPSHOT: the read failed (${e?.shortMessage || e?.message || 'RPC error'}). Do not guess the numbers; say the data could not be read.`; }
    }
  }

  // One abort controller, three clocks: the answer must start in time, each chunk must keep arriving, and the whole
  // answer has an upper bound. Any of them aborts the DeepSeek request.
  const ctl = new AbortController();
  let idle = setTimeout(() => ctl.abort(), UPSTREAM_HEADERS_TIMEOUT_MS);
  const total = setTimeout(() => ctl.abort(), UPSTREAM_TOTAL_TIMEOUT_MS);
  const bump = () => { clearTimeout(idle); idle = setTimeout(() => ctl.abort(), UPSTREAM_IDLE_TIMEOUT_MS); };
  const stopClocks = () => { clearTimeout(idle); clearTimeout(total); };
  const timedOut = () => Response.json({ error: 'DeepSeek did not answer in time. Try again.' }, { status: 504 });

  const upstream = await fetch(`${BASE}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    body: JSON.stringify({ model: MODEL, stream: true, temperature: 0.3, max_tokens: 1200, messages: [{ role: 'system', content: `${SYSTEM}\n\n${context}` }, ...msgs] }),
    signal: ctl.signal,
  }).catch((e) => e as Error);
  if (upstream instanceof Error) {
    stopClocks();
    if (ctl.signal.aborted) return timedOut();
    return Response.json({ error: `DeepSeek unreachable: ${upstream.message}` }, { status: 502 });
  }
  bump();
  if (!upstream.ok || !upstream.body) {
    const detail = await upstream.text().catch(() => '');
    stopClocks();
    const msg = upstream.status === 401 ? 'DeepSeek rejected the API key.' : upstream.status === 402 ? 'The DeepSeek account has no balance left.' : upstream.status === 429 ? 'DeepSeek rate limit reached. Try again shortly.' : `DeepSeek error ${upstream.status}.`;
    console.error('[assistant] upstream', upstream.status, detail.slice(0, 300));
    return Response.json({ error: msg }, { status: 502 });
  }

  // Convert the SSE stream into plain text deltas for the browser.
  const reader = upstream.body.getReader();
  const dec = new TextDecoder();
  const enc = new TextEncoder();
  let buf = '';
  const stream = new ReadableStream<Uint8Array>({
    async pull(ctrl) {
      let chunk: ReadableStreamReadResult<Uint8Array>;
      try { chunk = await reader.read(); } catch {
        stopClocks();
        ctrl.error(new Error('DeepSeek stopped answering'));
        return;
      }
      const { done, value } = chunk;
      if (done) { stopClocks(); ctrl.close(); return; }
      bump();
      buf += dec.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop() ?? '';
      for (const line of lines) {
        const t = line.trim();
        if (!t.startsWith('data:')) continue;
        const data = t.slice(5).trim();
        if (data === '[DONE]') continue;
        try {
          const delta = JSON.parse(data)?.choices?.[0]?.delta?.content;
          if (delta) ctrl.enqueue(enc.encode(delta));
        } catch { /* keep-alive or partial line */ }
      }
    },
    cancel() { stopClocks(); ctl.abort(); reader.cancel().catch(() => {}); },
  });
  return new Response(stream, { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-hedgora-snapshot': snap, 'x-hedgora-block': snapBlock } });
}
