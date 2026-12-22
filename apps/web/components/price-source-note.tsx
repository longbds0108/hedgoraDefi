'use client';

/** Shows which price source a loan's protection uses, how old the price is, and a warning when it is stale or disagrees. */
import { useEffect, useState } from 'react';
import type { Address } from 'viem';
import { protectionManagerAbi } from '@/lib/abi';
import { useApp } from '@/lib/app-state';
import { readClient, type PositionLive } from '@/lib/hedgora';
import { usePortfolio } from '@/lib/portfolio';
import { minutes, sourceName, sourceNotice, sourcesOf } from '@/lib/price-source';
import { Notice } from '@/components/ui';

interface Config { primary: string; reference: string | null; maxAge: number | null; devBps: number | null }

export function PriceSourceNote({ pos }: { pos: PositionLive }) {
  const { net } = useApp();
  const { data } = usePortfolio();
  const [cfg, setCfg] = useState<Config | null>(null);

  useEffect(() => {
    let live = true;
    const c = readClient(net);
    const pm = net.deployment.protectionManager as Address;
    if (!pm) return;
    Promise.all([
      c.readContract({ address: pm, abi: protectionManagerAbi, functionName: 'priceSources', args: [pos.market.adapter] }),
      c.readContract({ address: pm, abi: protectionManagerAbi, functionName: 'maxOracleAge' }),
      c.readContract({ address: pm, abi: protectionManagerAbi, functionName: 'maxDeviationBps' }),
    ]).then(([ps, age, dev]) => {
      if (!live) return;
      const [p, r] = ps as readonly [string, string];
      const s = sourcesOf(p, r, pos.market.feed);
      setCfg({ primary: s.primary, reference: s.reference, maxAge: Number(age), devBps: Number(dev) });
    }).catch(() => { if (live) setCfg({ primary: pos.market.feed, reference: null, maxAge: null, devBps: null }); });
    return () => { live = false; };
  }, [net, pos.market.adapter, pos.market.feed]);

  if (!cfg) return null;
  const ageSec = data ? Math.max(0, data.blockTime - pos.priceUpdatedAt) : 0;
  const notice = sourceNotice({ ageSec, maxAgeSec: cfg.maxAge, deviation: false });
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
