/**
 * Read failover: the transport moves to the next RPC when one refuses (429) or is down. Real local HTTP servers, no network.
 * Run with the other web tests: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createPublicClient, defineChain } from 'viem';
import { rpcTransport } from '../lib/rpc-transport.ts';

const CHAIN = defineChain({ id: 5042002, name: 'Arc Testnet', nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 }, rpcUrls: { default: { http: ['http://127.0.0.1:1'] } } });
const OPTS = { timeout: 2_000, retryCount: 1, retryDelay: 5 };

/** A JSON-RPC server; `answer` decides each reply. Every method it receives is recorded. */
function rpcServer(answer: (method: string) => { status: number; result?: unknown }) {
  const hits: string[] = [];
  const server: Server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const { id, method } = JSON.parse(body);
      hits.push(method);
      const r = answer(method);
      res.writeHead(r.status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(r.status === 200 ? { jsonrpc: '2.0', id, result: r.result } : { jsonrpc: '2.0', id, error: { code: -32029, message: 'rate limited' } }));
    });
  });
  return new Promise<{ url: string; hits: string[]; close: () => void }>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      resolve({ url: `http://127.0.0.1:${port}`, hits, close: () => server.close() });
    });
  });
}

test('a refusing RPC hands over to the next one', async () => {
  const limited = await rpcServer(() => ({ status: 429 }));
  const good = await rpcServer((m) => (m === 'eth_chainId' ? { status: 200, result: '0x4cef52' } : { status: 200, result: '0x1' }));
  try {
    const client = createPublicClient({ chain: CHAIN, transport: rpcTransport([limited.url, good.url], OPTS) });
    assert.equal(await client.getChainId(), 5042002);
    assert.ok(limited.hits.includes('eth_chainId'), 'the first RPC was asked first');
    assert.equal(good.hits.filter((m) => m === 'eth_chainId').length, 1, 'the second RPC answered');
  } finally { limited.close(); good.close(); }
});

test('an RPC that is down is skipped', async () => {
  const good = await rpcServer(() => ({ status: 200, result: '0x4cef52' }));
  const down = await rpcServer(() => ({ status: 200, result: '0x4cef52' }));
  const deadUrl = down.url;
  down.close(); // nothing listens there any more
  try {
    const client = createPublicClient({ chain: CHAIN, transport: rpcTransport([deadUrl, good.url], OPTS) });
    assert.equal(await client.getChainId(), 5042002);
    assert.equal(good.hits.length, 1);
  } finally { good.close(); }
});

test('with one URL there is no backup: a refusal is an error', async () => {
  const limited = await rpcServer(() => ({ status: 429 }));
  try {
    const client = createPublicClient({ chain: CHAIN, transport: rpcTransport([limited.url], OPTS) });
    await assert.rejects(client.getChainId());
  } finally { limited.close(); }
});

test('an empty URL list is refused at build time', () => {
  assert.throws(() => rpcTransport([], OPTS), /no RPC URL/);
});
