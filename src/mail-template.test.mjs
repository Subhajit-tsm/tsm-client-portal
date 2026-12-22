import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { credentialsHtml, resetHtml } from '../supabase/functions/_shared/mail-template.ts'

test('names and links cannot add their own HTML', () => {
  const h = credentialsHtml('a@b.co', '<img src=x>', 'A & B', 'https://x.co/"onclick="1', 'Pw<9', true)
  assert.ok(!h.includes('<img') && !h.includes('/"onclick') && !h.includes('Pw<9'))
  assert.ok(h.includes('A &amp; B') && h.includes('Pw&lt;9'))
})

test('the template to paste into Supabase matches the code', () => {
  assert.equal(readFileSync('supabase/email-templates/reset-password.html', 'utf8').replace(/\r\n/g, '\n').trim(), resetHtml('{{ .ConfirmationURL }}').trim())
})
