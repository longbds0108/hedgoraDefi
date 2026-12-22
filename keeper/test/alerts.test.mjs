// Unit tests: alert formats, secret redaction, failure streaks, and the deployment manifest gate.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildAlertRequest, sendAlert, createStreak, redact, alertText } from '../alerts.mjs';
import { parseDeployment, REFUSED_MANAGERS } from '../deployment.mjs';

const a = {
  type: 'low-gas', key: '0x0000000000000000000000000000000000000001', at: '2026-12-22T00:00:00.000Z', chainId: 5042002,
  manager: '0x0000000000000000000000000000000000000002', keeper: '0x0000000000000000000000000000000000000003',
  summary: 'keeper gas 0.1000 USDC, minimum 0.5', details: { gasUsdc: 0.1, minGasUsdc: 0.5 },
};

test('generic and slack bodies carry text and the structured fields', () => {
  const r = buildAlertRequest({ format: 'generic', webhookUrl: 'https://hooks.example/x' }, a);
  assert.equal(r.url, 'https://hooks.example/x');
  assert.match(r.body.text, /^Hedgora keeper low-gas \(chain 5042002\)/);
  assert.equal(r.body.source, 'hedgora-keeper');
  assert.equal(r.body.gasUsdc, 0.1);
  assert.equal(r.body.minGasUsdc, 0.5);
  assert.equal(buildAlertRequest({ format: 'slack', webhookUrl: 'https://hooks.example/x' }, a).body.text, r.body.text);
});

test('discord body uses content (Discord ignores text) and a username', () => {
  const r = buildAlertRequest({ format: 'discord', webhookUrl: 'https://discord.example/api/webhooks/1/t' }, a);
  assert.equal(r.url, 'https://discord.example/api/webhooks/1/t');
  assert.equal(r.body.content, alertText(a));
  assert.equal(r.body.username, 'Hedgora keeper');
  assert.equal(r.body.text, undefined);
});

test('telegram posts sendMessage with chat_id and text; the token only in the URL', () => {
  const r = buildAlertRequest({ format: 'telegram', telegramToken: '123:SECRET', telegramChatId: '-10042' }, a);
  assert.equal(r.url, 'https://api.telegram.org/bot123:SECRET/sendMessage');
  assert.deepEqual(Object.keys(r.body).sort(), ['chat_id', 'text']);
  assert.equal(r.body.chat_id, '-10042');
  assert.ok(!JSON.stringify(r.body).includes('SECRET'), 'the token is not in the body');
});

test('telegram needs its token and chat id; a bad format is refused', () => {
  assert.throws(() => buildAlertRequest({ format: 'telegram', telegramToken: 'x' }, a), /ALERT_TELEGRAM_CHAT_ID/);
  assert.throws(() => buildAlertRequest({ format: 'pagerduty', webhookUrl: 'https://x' }, a), /ALERT_FORMAT must be one of/);
  assert.throws(() => buildAlertRequest({ format: 'generic' }, a), /ALERT_WEBHOOK_URL/);
});

test('sendAlert reports success and failure without throwing', async () => {
  const seen = [];
  const ok = await sendAlert({ format: 'discord', webhookUrl: 'https://d/x' }, a, { fetchImpl: async (u, o) => { seen.push([u, o.method]); return { ok: true, status: 204 }; } });
  assert.deepEqual(ok, { ok: true, status: 204 });
  assert.deepEqual(seen, [['https://d/x', 'POST']]);
  const bad = await sendAlert({ format: 'discord', webhookUrl: 'https://d/x' }, a, { fetchImpl: async () => ({ ok: false, status: 429 }) });
  assert.deepEqual(bad, { ok: false, status: 429 });
  const down = await sendAlert({ format: 'discord', webhookUrl: 'https://d/x' }, a, { fetchImpl: async () => { throw new Error('fetch failed'); } });
  assert.equal(down.ok, false);
});

test('a telegram token never reaches an error message', async () => {
  const cfg = { format: 'telegram', telegramToken: '999:TOPSECRET', telegramChatId: '1' };
  const res = await sendAlert(cfg, a, { fetchImpl: async (url) => { throw new Error(`connect failed for ${url}`); } });
  assert.equal(res.ok, false);
  assert.ok(!res.error.includes('TOPSECRET'), res.error);
  assert.match(res.error, /<redacted>/);
  assert.equal(redact('abc SECRET def', 'SECRET'), 'abc <redacted> def');
});

test('the streak trips at the threshold and resets on success', () => {
  const s = createStreak(3);
  assert.equal(s.hit(), false);
  assert.equal(s.hit(), false);
  assert.equal(s.hit(), true, 'third failure in a row trips');
  assert.equal(s.count(), 3);
  s.reset();
  assert.equal(s.count(), 0);
  assert.equal(s.hit(), false, 'after a success the count starts again');
  assert.throws(() => createStreak(0));
});

const v5 = {
  version: 5, chainId: 5042002,
  core: { ProtectionManager: '0x0000000000000000000000000000000000000010', ReserveVault: '0x0000000000000000000000000000000000000011', RepayExecutor: '0x0000000000000000000000000000000000000012' },
  keeper: { address: '0x0000000000000000000000000000000000000013' },
};

test('a v5 manifest gives the manager, vault, executor and keeper', () => {
  const d = parseDeployment(v5);
  assert.equal(d.manager, '0x0000000000000000000000000000000000000010');
  assert.equal(d.executor, '0x0000000000000000000000000000000000000012');
});

test('v4 and v1 manifests are refused: the keeper runs only v5', () => {
  assert.throws(() => parseDeployment({ ...v5, version: 4 }), /version 4; the keeper runs only v5/);
  assert.throws(() => parseDeployment({ ...v5, version: 3 }), /version 3/);
});

test('a manifest for another chain, or without core addresses, is refused', () => {
  assert.throws(() => parseDeployment({ ...v5, chainId: 1 }), /chain 1/);
  assert.throws(() => parseDeployment({ ...v5, core: { ...v5.core, RepayExecutor: 'nope' } }), /RepayExecutor/);
});

test('a v5 manifest that names a refused manager is refused', () => {
  const v4Manager = [...REFUSED_MANAGERS.keys()].find((k) => k.startsWith('0x477f'));
  assert.ok(v4Manager, 'v4 manager is in the refused list');
  assert.throws(() => parseDeployment({ ...v5, core: { ...v5.core, ProtectionManager: v4Manager } }), /refusing v4 manager/);
});
