// The look of every portal email: green header, details table, one button. Tables and inline styles only, because
// Gmail and Outlook drop most other CSS. No imports, so the test can run it in Node.

export const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const button = (link: string, label: string) =>
  `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 20px"><tr><td bgcolor="#155C37" style="border-radius:8px"><a href="${esc(link)}" style="display:inline-block;padding:12px 24px;font:bold 15px Arial,sans-serif;color:#ffffff;text-decoration:none">${label}</a></td></tr></table>`;

const layout = (title: string, body: string) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#EDF4F0" style="background:#EDF4F0"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#ffffff" style="max-width:480px;background:#ffffff;border-radius:12px;overflow:hidden;font:15px/1.6 Arial,sans-serif;color:#1B2B22;text-align:left">
<tr><td bgcolor="#155C37" style="background:#155C37;padding:26px 28px;color:#ffffff"><div style="font-size:24px;font-weight:bold;margin:0 0 12px">tsm<span style="color:#6CC798">.</span></div><div style="font-size:20px;line-height:1.35;font-weight:bold">${title}</div></td></tr>
<tr><td style="padding:26px 28px">${body}<p style="margin:0;font-size:12px;color:#5C6F64">Didn't expect this email? Reply and tell us.<br>Thinksurf Media</p></td></tr>
</table></td></tr></table>`;

export function credentialsHtml(to: string, name: string, access: string, link: string, password: string, isNew: boolean): string {
  const row = (label: string, value: string) => `<tr><td width="92" style="padding:9px 0;border-bottom:1px solid #E3ECE7;color:#5C6F64">${label}</td><td style="padding:9px 0;border-bottom:1px solid #E3ECE7">${value}</td></tr>`;
  return layout(isNew ? 'Your portal is ready' : 'Your new password', `<p style="margin:0 0 14px">Hi ${esc(name)}, ${isNew ? 'your login for the TSM client portal is ready.' : 'your portal password was changed. Sign in with the new one below.'}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px;font:15px/1.5 Arial,sans-serif;color:#1B2B22">${row('Email', esc(to))}${row('Password', `<code style="font:bold 16px Consolas,monospace">${esc(password)}</code>`)}${row('Access', esc(access))}</table>
${button(link, 'Open my portal')}`);
}

export const resetHtml = (link: string) => layout('Set a new password', `<p style="margin:0 0 18px">Press the button to choose a new password for your TSM client portal.</p>
${button(link, 'Set a new password')}<p style="margin:0 0 14px">If you did not ask for this, ignore this email. Your password stays the same.</p>`);
