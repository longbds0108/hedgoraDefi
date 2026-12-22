'use client';

/** Shows which price sources a loan's protection uses, how old the price is, and a warning when it is stale or the two sources disagree. */
import { useEffect, useState } from 'react';
import type { Address } from 'viem';
import { mockFeedAbi, protectionManagerAbi } from '@/lib/abi';
import { useApp } from '@/lib/app-state';
import { readClient, type PositionLive } from '@/lib/hedgora';
import { usePortfolio } from '@/lib/portfolio';
import { TESTNET_VERSION } from '@/lib/chain';
import { showsTwoSourceNote } from '@/lib/limit-rule';
import { minutes, sourceName, sourceNotice, sourcesOf, spreadBps } from '@/lib/price-source';
import { Notice } from '@/components/ui';

interface Config { primary: string; reference: string | null; maxAge: number | null; maxDev: number | null; spread: number | null }

type Client = ReturnType<typeof readClient>;

/** The price and its decimals from one feed. null when it cannot be read: the note then shows no spread. */
async function readFeed(c: Client, feed: string): Promise<{ price: bigint; decimals: number } | null> {
  try {
    const round = await c.readContract({ address: feed as Address, abi: mockFeedAbi, functionName: 'latestRoundData' });
    const decimals = Number(await c.readContract({ address: feed as Address, abi: mockFeedAbi, functionName: 'decimals' }));
    return { price: (round as readonly unknown[])[1] as bigint, decimals };
  } catch {
    return null;
  }
}

/** Shown only on a core with a two-source check (v5). On v4 the note is hidden, so it never reads a missing priceSources. */
export function PriceSourceNote({ pos }: { pos: PositionLive }) {
  if (!showsTwoSourceNote(TESTNET_VERSION)) return null;
  return <TwoSourceNote pos={pos} />;
}

function TwoSourceNote({ pos }: { pos: PositionLive }) {
  const { net } = useApp();
  const { data } = usePortfolio();
  const [cfg, setCfg] = useState<Config | null>(null);

  useEffect(() => {
    let live = true;
    const c = readClient(net);
    const pm = net.deployment.protectionManager as Address;
    if (!pm) return;
    (async () => {
      const [ps, age, dev] = await Promise.all([
        c.readContract({ address: pm, abi: protectionManagerAbi, functionName: 'priceSources', args: [pos.market.adapter] }),
        c.readContract({ address: pm, abi: protectionManagerAbi, functionName: 'maxOracleAge' }),
        c.readContract({ address: pm, abi: protectionManagerAbi, functionName: 'maxDeviationBps' }),
      ]);
      const [p, r] = ps as readonly [string, string];
      const s = sourcesOf(p, r, pos.market.feed);
      let spread: number | null = null;
      if (s.reference) {
        const [a, b] = await Promise.all([readFeed(c, s.primary), readFeed(c, s.reference)]);
        if (a && b) spread = spreadBps(a.price, a.decimals, b.price, b.decimals);
      }
      if (live) setCfg({ primary: s.primary, reference: s.reference, maxAge: Number(age), maxDev: Number(dev), spread });
    })().catch(() => { if (live) setCfg({ primary: pos.market.feed, reference: null, maxAge: null, maxDev: null, spread: null }); });
    return () => { live = false; };
  }, [net, pos.market.adapter, pos.market.feed]);

  if (!cfg) return null;
  const ageSec = data ? Math.max(0, data.blockTime - pos.priceUpdatedAt) : 0;
  const notice = sourceNotice({ ageSec, maxAgeSec: cfg.maxAge, deviation: false, spreadBps: cfg.spread, maxDeviationBps: cfg.maxDev });
  return (
    <section className="stack-sm" aria-label="Price source">
      <p className="small muted">
        Price source: {sourceName(cfg.primary)}
        {cfg.reference ? ` checked against ${sourceName(cfg.reference)}` : ' (one source)'}
        {' · updated '}{minutes(ageSec)} ago
      </p>
      {notice && <Notice tone={notice.tone} role="status" title={notice.title}>{notice.body}</Notice>}
    </section>
  );
}
