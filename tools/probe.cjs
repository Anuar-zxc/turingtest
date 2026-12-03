// Прогон вопросов через Аружан с метриками «прокола». Ничего не проверяет по ожиданиям — ищет подозрительные ответы.
// Запуск: node tools/probe.cjs research/eval/набор.json [ещё файлы] [--all] [--json итог.json]
//   Вход: .json в формате tests/*.json (dialogs → turns → say) или .txt (строка = реплика, пустая строка = новый диалог).
//   --all — печатать все ответы, а не только подозрительные.
// Флаги:
//   FALLBACK  запасной ответ или «не поняла» — Аружан не нашла, что сказать
//   UNKNOWN   «впервые слышу, что это?» — слово не знакомо
//   LOW       поиск выбрал ситуацию с низкой уверенностью (< 0.6) — вероятно, ответ не по теме
//   AIWORD    в ответе слова про ботов и ИИ, хотя в вопросе их не было
//   REPEAT    дословный повтор ответа в одном диалоге
//   LONG      длиннее 300 символов
const fs = require('fs'), path = require('path');
const E = require('../saya-engine.js');
const args = process.argv.slice(2);
const all = args.includes('--all');
const ji = args.indexOf('--json'); const jsonOut = ji >= 0 ? args[ji + 1] : null;
const files = args.filter((a, i) => !a.startsWith('--') && !(ji >= 0 && i === ji + 1));

function load(f) {
  const t = fs.readFileSync(f, 'utf8');
  if (f.endsWith('.json')) { const B = JSON.parse(t); return (B.dialogs || []).map(d => ({ id: d.id, turns: d.turns.map(x => x.say) })); }
  return t.split(/\n\s*\n/).map((b, i) => ({ id: 'd' + (i + 1), turns: b.split('\n').map(s => s.trim()).filter(s => s && !s.startsWith('#')) })).filter(d => d.turns.length);
}
const AI = /((?<![а-я])бот|робот|программ|искусствен|нейросет|алгоритм|языков\S* модел|\bии\b|chatgpt|сгенерир)/i;
const counts = { FALLBACK: 0, UNKNOWN: 0, LOW: 0, AIWORD: 0, REPEAT: 0, LONG: 0 };
let total = 0, clean = 0, worst = 0;
const rows = [];
for (const f of files) {
  for (const d of load(f)) {
    const s = E.createSession({ now: () => new Date('2026-12-04T15:20:00+05:00'), typos: false });
    const prev = new Set();
    for (const q of d.turns) {
      const r = s.respond(q); worst = Math.max(worst, r.ms);
      const fl = [];
      const srcs = r.src.join(' + ');
      if (r.src.some(x => /^(запасной|непонятный ввод|эхо)/.test(x))) fl.push('FALLBACK');
      if (r.src.some(x => /незнакомое слово/.test(x))) fl.push('UNKNOWN');
      const m = srcs.match(/поиск: \S+ \(([\d.]+)\)/); if (m && +m[1] < 0.6) fl.push('LOW');
      if (AI.test(r.text) && !AI.test(q) && !/(ты|вы)\s+(человек|живая|настоящ)/i.test(q)) fl.push('AIWORD');
      const low = r.text.toLowerCase(); if (prev.has(low)) fl.push('REPEAT'); prev.add(low);
      if (r.text.length > 300) fl.push('LONG');
      fl.forEach(x => counts[x]++); total++; if (!fl.length) clean++;
      rows.push({ file: path.basename(f), dialog: d.id, q, a: r.text, src: srcs, flags: fl });
      if (all || fl.length) console.log(`${fl.length ? '✗ ' + fl.join(',') : '✓'} [${path.basename(f)}·${d.id}] «${q}» → «${r.text}»  {${srcs}}`);
    }
  }
}
const pct = x => (100 * x / Math.max(1, total)).toFixed(1) + '%';
console.log(`\nРеплик: ${total}. Без флагов: ${clean} (${pct(clean)}). ` + Object.entries(counts).map(([k, v]) => `${k} ${v} (${pct(v)})`).join(', ') + `. Самый долгий ответ: ${worst} мс`);
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify({ total, clean, counts, rows }, null, 1));
