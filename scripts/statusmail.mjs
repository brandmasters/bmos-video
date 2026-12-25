// Emails the build progress. A script, no model. Reads board.json; sends through the existing n8n → Brevo webhook.
import { readFileSync } from 'node:fs';
const root = new URL('..', import.meta.url);
const env = Object.fromEntries(readFileSync(new URL('.env', root), 'utf8').split('\n').filter(l => l.includes('=')).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const { cards } = JSON.parse(readFileSync(new URL('board.json', root), 'utf8'));
const w = { todo: 0, building: 0.2, built: 0.6, checked: 1 };
const pct = l => Math.round((l.reduce((s, c) => s + (w[c.state] ?? 0), 0) / l.length) * 100);
const total = pct(cards);
const label = { todo: 'Not started', building: 'Being built', built: 'Built, to be checked', checked: 'Checked' };
const stage = { 1: 'Stage 1: the editor core', 2: 'Stage 2: the hands-on feel', 3: 'Stage 3: workflows' };
let note = '';
try { note = readFileSync(new URL('status-note.txt', root), 'utf8').trim(); } catch {}
const esc = s => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const now = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
let html = `<div style="font:16px/1.5 -apple-system,Segoe UI,Arial,sans-serif;color:#111;max-width:640px"><p style="font-size:20px"><b>Build: ${total}% done, ${100 - total}% pending</b></p><p>Brandmasters Video Editor · ${now} India time.</p>`;
if (note) html += `<p><b>Now:</b> ${esc(note).replace(/\n/g, '<br>')}</p>`;
for (const s of [1, 2, 3]) {
  const l = cards.filter(c => c.stage === s);
  html += `<h3>${stage[s]} (${pct(l)}%)</h3><table style="font-size:14px">` + l.map(c => `<tr><td style="padding:2px 12px 2px 0">${esc(c.name)}</td><td>${label[c.state]}</td></tr>`).join('') + '</table>';
}
html += `<p style="color:#666;font-size:13px">Checked = looked at and tested end to end. Built = written and its own checks pass. Sent from the Mac every 30 minutes while the build runs. Replies to this email are not read yet; reply in the chat.</p></div>`;
const r = await fetch(env.MAIL_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ secret: env.MAIL_SECRET, subject: `Video Editor build: ${total}% done`, html }) });
console.log(new Date().toISOString(), r.status, (await r.text()).slice(0, 60));
