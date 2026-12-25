// Prints the build progress and writes PROGRESS.md. No model, just the board.
import { readFileSync, writeFileSync } from 'node:fs';
const root = new URL('..', import.meta.url);
const { cards } = JSON.parse(readFileSync(new URL('board.json', root), 'utf8'));
const w = { todo: 0, building: 0.2, built: 0.6, checked: 1 };
const pct = list => Math.round((list.reduce((s, c) => s + (w[c.state] ?? 0), 0) / list.length) * 100);
const total = pct(cards);
const label = { todo: 'Not started', building: 'Being built', built: 'Built, to be checked', checked: 'Checked' };
const stageNames = { 1: 'Stage 1: the editor core', 2: 'Stage 2: the hands-on feel', 3: 'Stage 3: workflows' };
let md = `# Progress\n\n**Build: ${total}% done, ${100 - total}% pending**\n\nUpdated ${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })} India time.\n`;
for (const s of [1, 2, 3]) {
  const list = cards.filter(c => c.stage === s);
  md += `\n## ${stageNames[s]} (${pct(list)}%)\n\n| Card | State |\n|---|---|\n` + list.map(c => `| ${c.id} ${c.name} | ${label[c.state]} |`).join('\n') + '\n';
}
md += `\nChecked = looked at and tested end to end. Built = written and its own checks pass.\n`;
writeFileSync(new URL('PROGRESS.md', root), md);
const count = s => cards.filter(c => c.state === s).length;
console.log(`Build: ${total}% done, ${100 - total}% pending · ${count('checked')} checked, ${count('built')} built, ${count('building')} being built, of ${cards.length} cards`);
