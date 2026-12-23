import test from 'node:test';
import assert from 'node:assert/strict';
import { createVerify, generateKeyPairSync } from 'node:crypto';
import { errorCodes, listAccounts, parseKey, signedJwt, sum, toConversions, toDaily } from './google-lib.mjs';

test('the sign-in request is signed by the key and asks only for Google Ads', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwt = signedJwt({ client_email: 'a@b', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) }, 1000);
  const [h, p, s] = jwt.split('.');
  assert.ok(createVerify('RSA-SHA256').update(`${h}.${p}`).verify(publicKey, s, 'base64url'));
  assert.deepEqual(JSON.parse(Buffer.from(p, 'base64url')), {
    iss: 'a@b', scope: 'https://www.googleapis.com/auth/adwords', aud: 'https://oauth2.googleapis.com/token', iat: 1000, exp: 4600 });
});

test('a broken key never shows up in the error', () => {
  assert.throws(() => parseKey('SECRETVALUE'), (e) => !e.message.includes('SECRETVALUE'));
  assert.throws(() => parseKey('{"type":"authorized_user"}'), /not a service account key/);
});

test('errors show codes, never the message', () => {
  const body = [{ error: { status: 'PERMISSION_DENIED', message: 'Client Name 1234567890', details: [
    { errors: [{ errorCode: { authorizationError: 'USER_PERMISSION_DENIED' }, message: 'Client Name' }] }] } }];
  assert.equal(errorCodes(body, 403), 'HTTP 403 PERMISSION_DENIED authorizationError.USER_PERMISSION_DENIED');
  assert.equal(errorCodes({}, 502), 'HTTP 502');
});

test('accounts: managers left out, duplicates once, one refused manager does not stop the rest', async () => {
  const row = (id, manager) => ({ customerClient: { id, manager, status: 'ENABLED' } });
  const refused = [];
  const api = { direct: async () => ['1', '2', '3'], query: async (c) => {
    if (c === '2') throw new Error('HTTP 403');
    return c === '1' ? [row('1', true), row('10', false)] : [row('10', false), row('30', false)];
  } };
  const got = await listAccounts(api, (l) => refused.push(l));
  assert.deepEqual(got.map((a) => [a.id, a.login]), [['10', '1'], ['30', '3']]);
  assert.deepEqual(refused, ['2']);
});

test('sum reads text numbers and missing zeros', () => {
  assert.equal(sum([{ metrics: { costMicros: '1500000' } }, { metrics: {} }, {}], 'costMicros'), 1500000);
});

test('rows for the database: millionths to money, views joined, empty conversions left out', () => {
  const at = { campaign: { id: '7', name: 'A', status: 'ENABLED', advertisingChannelType: 'VIDEO' }, segments: { date: '2026-12-01', conversionAction: 'customers/1/conversionActions/55', conversionActionName: 'Call', conversionActionCategory: 'PHONE_CALL_LEAD' } };
  const [d] = toDaily([{ ...at, metrics: { costMicros: '12340000', impressions: '9', conversions: 1.5 } }], [{ ...at, metrics: { videoTrueviewViews: '4' } }]);
  assert.deepEqual([d.spend, d.impressions, d.clicks, d.conversions, d.video_views, d.channel_type], [12.34, 9, 0, 1.5, 4, 'VIDEO']);
  const c = toConversions([{ ...at, metrics: { conversions: 1.5 } }, { ...at, metrics: {} }]);
  assert.deepEqual(c.map((x) => [x.action_id, x.action_name, x.category, x.conversions]), [['55', 'Call', 'PHONE_CALL_LEAD', 1.5]]);
});
