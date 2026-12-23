import test from 'node:test';
import assert from 'node:assert/strict';
import { isReadOnlyRequest as ok } from './read-only.ts';
const U = 'https://x.supabase.co';
test('the test server lets reads and sign-in through', () => {
  assert.ok(ok(`${U}/rest/v1/clients?select=id`));
  assert.ok(ok(`${U}/rest/v1/rpc/portal_daily_summary?limit=5`, 'POST'));
  assert.ok(ok(`${U}/auth/v1/token?grant_type=password`, 'POST'));
  assert.ok(ok(`${U}/auth/v1/logout?scope=local`, 'POST'));
});
test('the test server blocks every write, email and function', () => {
  for (const m of ['POST', 'PATCH', 'PUT', 'DELETE']) assert.equal(ok(`${U}/rest/v1/clients`, m), false, m);
  assert.equal(ok(`${U}/rest/v1/rpc/set_user_role`, 'POST'), false);
  assert.equal(ok(`${U}/functions/v1/invite-user`, 'POST'), false);
  assert.equal(ok(`${U}/functions/v1/anything`), false);
  assert.equal(ok(`${U}/auth/v1/recover`, 'POST'), false);
  assert.equal(ok(`${U}/auth/v1/user`, 'PUT'), false);
  assert.equal(ok(`${U}/storage/v1/object/a`, 'POST'), false);
});
