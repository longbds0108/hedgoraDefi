// Unit tests for KEEPER_RPC_URLS parsing (keeper/rpc-urls.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRpcUrls, rpcHosts } from '../rpc-urls.mjs';

test('unset or empty: the single ARC_RPC_URL, no fallback (behaviour unchanged)', () => {
  assert.deepEqual(parseRpcUrls(undefined, 'https://rpc.testnet.arc.io'), { urls: ['https://rpc.testnet.arc.io'], fallback: false });
  assert.deepEqual(parseRpcUrls(' , ', 'https://a'), { urls: ['https://a'], fallback: false });
});

test('a list keeps its order and turns the fallback on', () => {
  assert.deepEqual(parseRpcUrls('http://127.0.0.1:1, https://rpc.testnet.arc.io', 'x'), { urls: ['http://127.0.0.1:1', 'https://rpc.testnet.arc.io'], fallback: true });
  assert.deepEqual(parseRpcUrls('https://only.example', 'x'), { urls: ['https://only.example'], fallback: false });
});

test('a malformed or non-http entry is refused', () => {
  assert.throws(() => parseRpcUrls('https://a,not a url', 'x'), /not an http\(s\) URL/);
  assert.throws(() => parseRpcUrls('wss://a', 'x'), /not an http\(s\) URL/);
});

test('logs show hosts only, never a path or query that may hold an API key', () => {
  assert.deepEqual(rpcHosts(['https://node.example/v2/SECRET?key=1', 'http://127.0.0.1:8545']), ['node.example', '127.0.0.1:8545']);
});
