'use client';

/** Shows which price sources a loan's protection uses, how old each price is, and warnings for a fallback, a stale Chronicle check, a stale price or disagreeing sources. */
import { useEffect, useState } from 'react';
import type { Address } from 'viem';
import { mockFeedAbi, protectionManagerAbi } from '@/lib/abi';
import { useApp } from '@/lib/app-state';
import { readClient, type PositionLive } from '@/lib/hedgora';
import { TESTNET_VERSION } from '@/lib/chain';
import { showsTwoSourceNote } from '@/lib/limit-rule';
import {
  chronicleStaleNotice, fallbackNotice, minutes, orderedSources, roleOf, sourceInUse, sourceNotice, spreadBps,
  type SourceNotice, type SourceRole,
} from '@/lib/price-source';
import { Notice } from '@/components/ui';

interface Entry { feed: string; role: SourceRole; ageSec: number | null; price: bigint | null; decimals: number }
interface Config { entries: Entry[]; inUse: number; maxAge: number | null; maxDev: number | null; spread: number | null }

type Client = ReturnType<typeof readClient>;

/** The price, its decimals and its update time from one feed. null when it cannot be read. */
async function readFeed(c: Client, feed: string): Promise<{ price: bigint; decimals: number; updatedAt: number } | null> {
  try {
    const round = (await c.readContract({ address: feed as Address, abi: mockFeedAbi, functionName: 'latestRoundData' })) as readonly unknown[];
    const decimals = Number(await c.readContract({ address: feed as Address, abi: mockFeedAbi, functionName: 'decimals' }));
    return { price: round[1] as bigint, decimals, updatedAt: Number(round[3]) };
  } catch {
    return null;
  }
}

/** Shown only on a core with a source list (v5). On v4 the note is hidden, so it never reads a missing sourcesOf. */
export function PriceSourceNote({ pos }: { pos: PositionLive }) {
  if (!showsTwoSourceNote(TESTNET_VERSION)) return null;
  return <SourceListNote pos={pos} />;
}

function SourceListNote({ pos }: { pos: PositionLive }) {
  const { net } = useApp();
  const [cfg, setCfg] = useState<Config | null>(null);

  useEffect(() => {
    let live = true;
    const c = readClient(net);
    const pm = net.deployment.protectionManager as Address;
    if (!pm) return;
    (async () => {
      // An older v5 (before the source list) has no sourcesOf: the read fails and the note stays hidden.
      const [list, maxAge, maxDev] = await Promise.all([
        c.readContract({ address: pm, abi: protectionManagerAbi, functionName: 'sourcesOf', args: [pos.market.adapter] }),
        c.readContract({ address: pm, abi: protectionManagerAbi, functionName: 'maxOracleAge' }),
        c.readContract({ address: pm, abi: protectionManagerAbi, functionName: 'maxDeviationBps' }),
      ]);
      const feeds = orderedSources(list as readonly string[], pos.market.feed);
      const reads = await Promise.all(feeds.map((f) => readFeed(c, f)));
      const now = Number((await c.getBlock()).timestamp);
      const entries: Entry[] = feeds.map((feed, i) => {
        const r = reads[i];
        return { feed, role: roleOf(feed, i), ageSec: r ? Math.max(0, now - r.updatedAt) : null, price: r?.price ?? null, decimals: r?.decimals ?? 0 };
      });
      const maxAgeN = Number(maxAge);
      // the widest spread among the fresh sources (the protection compares every fresh pair)
      const fresh = entries.filter((e) => e.price !== null && e.ageSec !== null && e.ageSec <= maxAgeN);
      let spread: number | null = null;
      for (let i = 0; i < fresh.length; i++) {
        for (let j = i + 1; j < fresh.length; j++) {
          const s = spreadBps(fresh[i].price!, fresh[i].decimals, fresh[j].price!, fresh[j].decimals);
          spread = spread === null ? s : Math.max(spread, s);
        }
      }
      if (live) setCfg({ entries, inUse: sourceInUse(entries, maxAgeN), maxAge: maxAgeN, maxDev: Number(maxDev), spread });
    })().catch(() => { if (live) setCfg(null); });
    return () => { live = false; };
  }, [net, pos.market.adapter, pos.market.feed]);

  if (!cfg || cfg.entries.length === 0) return null;
  const used = cfg.inUse >= 0 ? cfg.entries[cfg.inUse] : null;
  const chron = cfg.entries.find((e) => e.role === 'Chronicle');
  const chronStale = chron !== undefined && (chron.ageSec === null || (cfg.maxAge !== null && chron.ageSec > cfg.maxAge));
  const notices: SourceNotice[] = [
    fallbackNotice(cfg.inUse, used?.role ?? 'Source'),
    chronicleStaleNotice(chronStale),
    sourceNotice({
      ageSec: used?.ageSec ?? cfg.entries[0].ageSec ?? 0,
      maxAgeSec: cfg.maxAge, deviation: false, spreadBps: cfg.spread, maxDeviationBps: cfg.maxDev,
    }),
  ].filter((n): n is SourceNotice => n !== null);

  return (
    <section className="stack-sm" aria-label="Price sources">
      <p className="small muted">
        Price sources:{' '}
        {cfg.entries.map((e, i) => (
          <span key={e.feed}>
            {i > 0 && ' · '}
            {e.role} {e.ageSec === null ? 'unreadable' : `${minutes(e.ageSec)} old`}
            {i === cfg.inUse ? ' (in use)' : ''}
          </span>
        ))}
      </p>
      {notices.map((n) => (
        <Notice key={n.title} tone={n.tone} role="status" title={n.title}>{n.body}</Notice>
      ))}
    </section>
  );
}
