// Shared email sender. Gmail / Google Workspace over SMTP (smtp.gmail.com:465, TLS) when the secrets
// SMTP_USER and SMTP_PASS (an app password) are set; From is SMTP_USER, or the optional SMTP_FROM alias. Resend (RESEND_API_KEY + EMAIL_FROM)
// is only a fallback when SMTP is not configured. Returns null on success, or a short readable reason.
// Never logs or returns the secrets or the message body.

import nodemailer from 'npm:nodemailer@6.9.16';

// Pasted secrets often carry quotes or the spaces Google shows in app passwords ("abcd efgh ijkl mnop"): clean them.
const unquote = (v: string) => v.trim().replace(/^["']+|["']+$/g, '').trim();
const SMTP_USER = unquote(Deno.env.get('SMTP_USER') ?? '');
const SMTP_PASS = unquote(Deno.env.get('SMTP_PASS') ?? '').replace(/\s+/g, '');
const SMTP_FROM = unquote(Deno.env.get('SMTP_FROM') ?? ''); // optional verified 'Send mail as' alias in that Gmail
const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY') ?? '';
const EMAIL_FROM = Deno.env.get('EMAIL_FROM') ?? '';

export async function sendMail(to: string, subject: string, html: string): Promise<string | null> {
  if (SMTP_USER && SMTP_PASS) {
    try {
      const transport = nodemailer.createTransport({
        host: 'smtp.gmail.com',
        port: 465,
        secure: true,
        auth: { user: SMTP_USER, pass: SMTP_PASS },
      });
      await transport.sendMail({ from: `TSM <${SMTP_FROM || SMTP_USER}>`, to, subject, html });
      return null;
    } catch (e) {
      const err = e as { code?: string; responseCode?: number; response?: string };
      const code = err.code ?? 'unknown';
      // The server's own reply (for example "535-5.7.8 Username and Password not accepted"); it never contains our secrets.
      const reply = String(err.response ?? '').replace(/\s+/g, ' ').slice(0, 200);
      console.warn('smtp send failed:', code, err.responseCode ?? '', reply);
      if (code === 'EAUTH') return `Gmail rejected the sign-in (${err.responseCode ?? 'auth'}${reply ? ': ' + reply : ''})`;
      if (code === 'ECONNECTION' || code === 'ETIMEDOUT' || code === 'ESOCKET') return 'could not reach the Gmail mail server';
      return `Gmail could not send the email (${code}${err.responseCode ? ' ' + err.responseCode : ''}${reply ? ': ' + reply : ''})`;
    }
  }
  if (RESEND_API_KEY && EMAIL_FROM) {
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: EMAIL_FROM, to: [to], subject, html }),
      });
      if (res.ok) return null;
      const detail = (await res.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 200);
      console.warn('resend rejected', res.status);
      return `the email service refused it (${res.status})${detail ? ': ' + detail : ''}`;
    } catch {
      return 'could not reach the email service';
    }
  }
  return 'email sending is not set up (SMTP_USER and SMTP_PASS are missing)';
}

const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// The login email: sign-in link, email, password, access. Returns null on success or a readable reason.
export function sendCredentials(to: string, name: string, access: string, link: string, password: string): Promise<string | null> {
  const html = `<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;color:#1a1a1a">
<h2 style="margin:0 0 12px">Your tsm. client portal login</h2>
<p>Hi ${esc(name)}, your login is ready.</p>
<table style="border-collapse:collapse;margin:12px 0">
<tr><td style="padding:4px 12px 4px 0;color:#666">Sign in</td><td><a href="${esc(link)}">${esc(link)}</a></td></tr>
<tr><td style="padding:4px 12px 4px 0;color:#666">Email</td><td>${esc(to)}</td></tr>
<tr><td style="padding:4px 12px 4px 0;color:#666">Password</td><td><code style="font-size:15px">${esc(password)}</code></td></tr>
<tr><td style="padding:4px 12px 4px 0;color:#666">Access</td><td>${esc(access)}</td></tr>
</table>
<p>You can change your password any time from Settings.</p>
<p style="color:#888;font-size:12px">Thinksurf Media</p></div>`;
  return sendMail(to, 'Your tsm. client portal login', html);
}
