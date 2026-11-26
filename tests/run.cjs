// Автоматическая проверка Саи по всем наборам диалогов.
// Запуск из папки проекта: node tests/run.cjs            — все наборы
//                         node tests/run.cjs --verbose  — показать каждый ответ
//                         node tests/run.cjs 3-otlozhennyy.json — один набор
// Для каждой реплики проверяется: длина ≤ 300, время ≤ 45 с, ожидаемое содержание (any/all/none),
// отсутствие дословного повтора, согласованность фактов (capture/same) и что ответ не «запасной».
// Опечатки «как у человека» в тестах отключены (typos: false): они меняют только написание, не смысл.
const fs = require('fs'), path = require('path');
const E = require('../saya-engine.js');
const verbose = process.argv.includes('--verbose');
const pick = process.argv.slice(2).filter(a => a.endsWith('.json'));
const files = (pick.length ? pick : fs.readdirSync(__dirname).filter(f => f.endsWith('.json')).sort());
const re = s => new RegExp(s, 'iu');
let P = 0, N = 0, worst = 0;
for (const f of files) {
  const B = JSON.parse(fs.readFileSync(path.join(__dirname, f), 'utf8'));
  let p = 0, n = 0;
  for (const d of B.dialogs) {
    const s = E.createSession({ now: () => new Date('2026-12-04T15:20:00+05:00'), typos: false });
    const mem = {}, prev = [];
    for (const t of d.turns) {
      const t0 = Date.now(); const r = s.respond(t.say); const ms = Date.now() - t0; worst = Math.max(worst, ms);
      const low = r.text.toLowerCase(), pr = [];
      if (r.text.length > 300) pr.push('длина > 300');
      if (ms > 45000) pr.push('дольше 45 с');
      for (const g of B.globalNone || []) if (re(g).test(low)) pr.push('шаблон /' + g + '/');
      if (t.any && !t.any.some(x => re(x).test(low))) pr.push('нет ожидаемого');
      for (const x of t.all || []) if (!re(x).test(low)) pr.push('нет /' + x + '/');
      for (const x of t.none || []) if (re(x).test(low)) pr.push('запрещено /' + x + '/');
      if (t.maxWords && low.split(/\s+/).filter(Boolean).length > t.maxWords) pr.push('слишком много слов');
      if (prev.includes(low)) pr.push('дословный повтор');
      if (t.capture) { const k = t.capture.split(':')[0], m = low.match(re(t.capture.slice(k.length + 1))); if (m) mem[k] = m[1]; else pr.push('не извлечено ' + k); }
      if (t.same && mem[t.same] && !low.includes(mem[t.same])) pr.push('противоречит прежнему ответу');
      if (r.src.some(x => /^запасной/.test(x))) pr.push('запасной ответ');
      prev.push(low); n++; if (!pr.length) p++;
      if (verbose || pr.length) console.log(`${pr.length ? '✗' : '✓'} [${f} · ${d.id}] «${t.say}» → «${r.text}»  {${r.src.join(' + ')}}${pr.length ? '  ← ' + pr.join('; ') : ''}`);
    }
  }
  console.log(`${f}: ${p}/${n}`); P += p; N += n;
}
console.log(`\nВсего: ${P}/${N} реплик без замечаний. Самый долгий ответ: ${worst} мс.`);
process.exitCode = P === N ? 0 : 1;
