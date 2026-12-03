// Собирает дополнения из research/patches/*.json в блок PATCHES в saya-data.js.
// Запуск: node tools/apply-patches.cjs          — проверить и вписать все патчи
//         node tools/apply-patches.cjs --check  — только проверить, файл не трогать
// Формат патча и правила — в research/README.md. Архитектура не меняется: патч только добавляет
// ситуации, примеры формулировок, ответы, факты, объяснения и сленг в те же структуры DATA.
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..');
const DATA_PATH = path.join(ROOT, 'saya-data.js');
const DIR = path.join(ROOT, 'research', 'patches');
const check = process.argv.includes('--check');

const src = fs.readFileSync(DATA_PATH, 'utf8');
const B = '/*PATCHES-BEGIN*/', E = '/*PATCHES-END*/';
const bi = src.indexOf(B), ei = src.indexOf(E);
if (bi < 0 || ei < bi) { console.error('В saya-data.js нет маркеров PATCHES-BEGIN/END'); process.exit(1); }

// базовые данные без патчей — чтобы знать существующие id
const base = src.slice(0, bi + B.length) + '\n  ' + src.slice(ei);
const tmp = path.join(require('os').tmpdir(), 'saya-data-base-' + process.pid + '.js');
fs.writeFileSync(tmp, base);
const BASE = require(tmp); fs.unlinkSync(tmp);
const baseIds = new Set(BASE.intents.map(i => i.id));

const errors = [], warns = [];
const reOk = (r, where) => { try { new RegExp(r, 'i'); return true; } catch (e) { errors.push(`${where}: плохое регулярное выражение /${r}/ — ${e.message}`); return false; } };
const str = x => typeof x === 'string' && x.trim().length > 0;
const ANS_KEYS = ['a', 'why', 'more', 'yn', 'one', 'confirm'];
const MAX = 300;

const files = fs.existsSync(DIR) ? fs.readdirSync(DIR).filter(f => f.endsWith('.json')).sort() : [];
const newIds = new Map(); // id → файл
const exOwner = new Map(); // пример → id
for (const it of BASE.intents) for (const x of it.ex || []) exOwner.set(x.toLowerCase().trim(), it.id);
const chunks = [];
let stats = { intentsNew: 0, intentsExt: 0, ex: 0, answers: 0, facts: 0, explain: 0, slang: 0 };

for (const f of files) {
  const where = f;
  let P;
  try { P = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); } catch (e) { errors.push(`${where}: не JSON — ${e.message}`); continue; }
  const out = { intents: [], facts: [], explain: [], slang: {}, vocab: '' };
  for (const [i, it] of (P.intents || []).entries()) {
    const w = `${where} intents[${i}] (${it && it.id})`;
    if (!it || !/^[a-z0-9_]+$/.test(it.id || '')) { errors.push(`${w}: id только из латиницы, цифр и _`); continue; }
    // ситуацию из более раннего патча другой патч может дополнять, как базовую
    const isNew = !baseIds.has(it.id) && !(newIds.has(it.id) && newIds.get(it.id) !== f);
    if (isNew) {
      if (newIds.has(it.id)) { errors.push(`${w}: id ${it.id} объявлен дважды в одном файле`); continue; }
      newIds.set(it.id, f);
      if (!Array.isArray(it.ex) || it.ex.filter(str).length < 4) errors.push(`${w}: у новой ситуации нужно не меньше 4 примеров ex`);
      if (!Array.isArray(it.a) || !it.a.filter(str).length) errors.push(`${w}: у новой ситуации нужен массив ответов a`);
    }
    for (const k of Object.keys(it)) if (!['id', 'topic', 'ex', 'a', 'why', 'more', 'yn', 'one', 'confirm', 'kw', 'not', 'slots', 'cond', 'fact', 'note', 'replace'].includes(k)) errors.push(`${w}: неизвестное поле ${k}`);
    for (const k of ANS_KEYS) { const v = it[k]; for (const t of (Array.isArray(v) ? v : v === undefined ? [] : [v])) { if (!str(t)) errors.push(`${w}: пустой ответ в ${k}`); else if (t.length > MAX) errors.push(`${w}: ответ длиннее ${MAX}: «${t.slice(0, 40)}…»`); } }
    for (const k of ['kw', 'not']) if (it[k] !== undefined) { if (!str(it[k])) errors.push(`${w}: ${k} должен быть строкой-регуляркой`); else reOk(it[k], w + ' ' + k); }
    for (const k of ['slots', 'cond']) if (it[k] !== undefined) { if (!Array.isArray(it[k]) || it[k].some(p => !Array.isArray(p) || p.length !== 2 || !str(p[0]) || !str(p[1]))) errors.push(`${w}: ${k} — массив пар [регулярка, ответ]`); else it[k].forEach(p => { reOk(p[0], w + ' ' + k); if (p[1].length > MAX) errors.push(`${w}: ответ в ${k} длиннее ${MAX}`); }); }
    if (it.replace !== undefined && (!Array.isArray(it.replace) || it.replace.some(k => !ANS_KEYS.includes(k) && k !== 'ex'))) errors.push(`${w}: replace — список полей из ${ANS_KEYS.join(', ')}, ex`);
    if (it.replace && isNew) warns.push(`${w}: replace у новой ситуации ни на что не влияет`);
    const ex = (it.ex || []).filter(str).map(x => x.trim());
    for (const x of ex) { const o = exOwner.get(x.toLowerCase()); if (o && o !== it.id) warns.push(`${w}: пример «${x}» уже есть у ${o}`); else exOwner.set(x.toLowerCase(), it.id); }
    const clean = { ...it, ex }; delete clean.note;
    out.intents.push(clean);
    if (isNew) stats.intentsNew++; else stats.intentsExt++;
    stats.ex += ex.length; stats.answers += Array.isArray(it.a) ? it.a.length : 0;
  }
  for (const [i, fct] of (P.facts || []).entries()) {
    const w = `${where} facts[${i}]`;
    if (!Array.isArray(fct) || fct.length < 2 || !str(fct[0]) || !str(fct[1])) { errors.push(`${w}: факт — [регулярка, ответ, (почему)]`); continue; }
    if (reOk(fct[0], w)) { if (fct[1].length > MAX) errors.push(`${w}: ответ длиннее ${MAX}`); out.facts.push(fct); stats.facts++; }
  }
  for (const [i, x] of (P.explain || []).entries()) {
    const w = `${where} explain[${i}]`;
    if (!x || !str(x.key) || !str(x.a)) { errors.push(`${w}: объяснение — {key, a, slots?}`); continue; }
    if (x.a.length > MAX) errors.push(`${w}: ответ длиннее ${MAX}`);
    reOk(x.key, w); (x.slots || []).forEach(p => reOk(p[0], w + ' slot'));
    out.explain.push(x); stats.explain++;
  }
  for (const [k, v] of Object.entries(P.slang || {})) {
    if (!/^[а-яёa-z0-9-]+$/.test(k) || typeof v !== 'string') { errors.push(`${where} slang: «${k}» → «${v}»: ключ — одно слово строчными`); continue; }
    if (BASE.slang[k] && BASE.slang[k] !== v) warns.push(`${where} slang: «${k}» уже значит «${BASE.slang[k]}», заменяю на «${v}»`);
    out.slang[k] = v; stats.slang++;
  }
  if (P.vocab) { if (typeof P.vocab !== 'string') errors.push(`${where}: vocab — строка слов через пробел`); else out.vocab = P.vocab.trim(); }
  chunks.push({ f, out });
}

for (const w of warns) console.warn('! ' + w);
if (errors.length) { for (const e of errors) console.error('✗ ' + e); console.error(`\nОшибок: ${errors.length}. Блок не обновлён.`); process.exit(1); }

const body = chunks.map(({ f, out }) => `  // ${f}\n  __patch(${JSON.stringify(out)});`).join('\n');
const helper = `  function __patch(P) {
    const byId = new Map(DATA.intents.map(i => [i.id, i]));
    for (const it of P.intents) {
      const old = byId.get(it.id);
      if (!old) { delete it.replace; DATA.intents.push(it); byId.set(it.id, it); continue; }
      const rep = new Set(it.replace || []);
      for (const k of ['ex', 'a']) if (it[k]) old[k] = rep.has(k) ? it[k] : [].concat(old[k] || [], it[k]);
      for (const k of ['why', 'more', 'yn', 'one', 'confirm', 'kw', 'not', 'topic']) if (it[k] !== undefined && (old[k] === undefined || rep.has(k))) old[k] = it[k];
        else if (k === 'not' && it.not !== undefined && old.not !== it.not && !String(old.not).includes(it.not)) old.not = '(?:' + old.not + ')|(?:' + it.not + ')'; // запреты складываются
      for (const k of ['slots', 'cond']) if (it[k]) old[k] = [].concat(old[k] || [], it[k]);
    }
    DATA.facts.push(...P.facts); DATA.explain.push(...P.explain); Object.assign(DATA.slang, P.slang);
    if (P.vocab) DATA.vocab += ' ' + P.vocab;
  }`;
const region = files.length ? `\n${helper}\n${body}\n  ` : '\n  ';
const next = src.slice(0, bi + B.length) + region + src.slice(ei);
console.log(`Патчей: ${files.length}. Новых ситуаций ${stats.intentsNew}, дополнено ${stats.intentsExt}, примеров +${stats.ex}, ответов +${stats.answers}, фактов +${stats.facts}, объяснений +${stats.explain}, сленга +${stats.slang}. Предупреждений: ${warns.length}`);
if (check) process.exit(0);
if (next !== src) { fs.writeFileSync(DATA_PATH, next); console.log('saya-data.js обновлён. Дальше: node training/train.cjs && node tests/run.cjs'); }
else console.log('saya-data.js без изменений');
