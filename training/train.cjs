// Обучение собственной нейросети Саи С НУЛЯ (случайная инициализация, без чужих весов).
// Задача: по тексту вопроса определить разговорную ситуацию (или «не по теме»).
// Архитектура: хэшированные признаки (основы слов, буквенные триграммы, пары основ; D=8192)
//   → скрытый слой 96 нейронов (ReLU) → softmax по ситуациям + класс «__none__».
// Данные: собственные примеры формулировок из saya-data.js + синтетические искажения
//   (опечатки, слова-паразиты, пропуск и перестановка слов) + случайные фразы из частотного словаря
//   для класса «не по теме». Результат: saya-model.js (веса int8 с масштабом на строку).
// Запуск из папки проекта: node training/train.cjs  (около минуты на ноутбуке)
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..');
const modelPath = path.join(ROOT, 'saya-model.js');
if (fs.existsSync(modelPath)) fs.renameSync(modelPath, modelPath + '.bak'); // обучаемся без старой модели
const E = require(path.join(ROOT, 'saya-engine.js'));
const DATA = require(path.join(ROOT, 'saya-data.js'));
const WORDS = require(path.join(ROOT, 'saya-words.js'));
const { lightNorm, correctText, hashFeats } = E._internals;

// --- детерминированный генератор случайных чисел (воспроизводимость)
let seed = 20261126;
const rnd = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return ((seed >>> 0) % 1e9) / 1e9; };
const pick = a => a[Math.floor(rnd() * a.length)];

const D = 8192, H = 96;
const classes = DATA.intents.map(i => i.id).concat(['__none__']);
const C = classes.length, NONE = C - 1;

// --- искажения текста, как у живого собеседника
const NEAR = { а: 'ыпв', о: 'рлг', е: 'кнв', и: 'мтш', т: 'иьн', н: 'гекр', с: 'чвм', р: 'поа', в: 'аыус', л: 'дко', к: 'уен', м: 'сич', д: 'лжю', п: 'арн', у: 'цкг', я: 'чф', ы: 'фва', ь: 'тб', г: 'нш', з: 'щх', б: 'ью', ч: 'ясм', й: 'ц', ж: 'дэ', ш: 'гщ', щ: 'шз', х: 'зъ', ю: 'бд', э: 'жх', ц: 'йу', ф: 'ыя' };
function typo(s) {
  const ws = s.split(' '); const i = Math.floor(rnd() * ws.length); let w = ws[i];
  if (w.length < 4) return s;
  const j = 1 + Math.floor(rnd() * (w.length - 2)), k = rnd();
  if (k < 0.35) w = w.slice(0, j) + w[j + 1] + w[j] + w.slice(j + 2);
  else if (k < 0.6) w = w.slice(0, j) + w.slice(j + 1);
  else if (k < 0.85 && NEAR[w[j]]) w = w.slice(0, j) + pick(NEAR[w[j]]) + w.slice(j + 1);
  else w = w.slice(0, j) + w[j] + w.slice(j);
  ws[i] = w; return ws.join(' ');
}
const PRE = ['', '', '', 'а ', 'слушай, ', 'скажи, ', 'ну ', 'кстати, ', 'а вот ', 'интересно, ', 'сая, ', 'привет, '];
const POST = ['', '', '', '?', '??', ' а?', ' вообще', ' если честно', ' кстати', ')'];
function augment(ex) {
  let s = ex;
  const ws = s.split(' ');
  if (ws.length > 3 && rnd() < 0.25) { const i = Math.floor(rnd() * ws.length); ws.splice(i, 1); s = ws.join(' '); }
  if (ws.length > 2 && rnd() < 0.15) { const i = Math.floor(rnd() * (ws.length - 1)); [ws[i], ws[i + 1]] = [ws[i + 1], ws[i]]; s = ws.join(' '); }
  if (rnd() < 0.5) s = typo(s);
  if (rnd() < 0.2) s = typo(s);
  return pick(PRE) + s + pick(POST);
}
const prep = s => correctText(lightNorm(s)).replace(/[?!.)]+$/g, '').trim();

// --- выборка
const X = [], Y = [];
const add = (text, y) => { const f = hashFeats(prep(text), D); if (f.idx.length) { X.push(f); Y.push(y); } };
DATA.intents.forEach((it, ci) => {
  for (const ex of it.ex || []) { add(ex, ci); for (let r = 0; r < 14; r++) add(augment(ex), ci); }
});
const common = WORDS.slice(200, 8000);
const nNone = Math.round(X.length * 0.12);
for (let i = 0; i < nNone; i++) { const n = 2 + Math.floor(rnd() * 6); const ws = []; for (let k = 0; k < n; k++) ws.push(pick(common)); add(ws.join(' '), NONE); }
console.log('примеров:', X.length, 'классов:', C);

// --- параметры: случайная инициализация
const W1 = new Float32Array(D * H), b1 = new Float32Array(H), W2 = new Float32Array(H * C), b2 = new Float32Array(C);
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
for (let i = 0; i < W1.length; i++) W1[i] = gauss() * 0.05;
for (let i = 0; i < W2.length; i++) W2[i] = gauss() * Math.sqrt(2 / H);
// Adam
const mk = n => new Float32Array(n);
const m1 = mk(W1.length), v1 = mk(W1.length), mb1 = mk(H), vb1 = mk(H), m2 = mk(W2.length), v2 = mk(W2.length), mb2 = mk(C), vb2 = mk(C);
let step = 0; const lr = 0.003, B1 = 0.9, B2 = 0.999, EPS = 1e-8, L2 = 1e-6;

function forward(f, h, o) {
  h.set(b1);
  for (let k = 0; k < f.idx.length; k++) { const r = f.idx[k] * H, v = f.val[k]; for (let j = 0; j < H; j++) h[j] += W1[r + j] * v; }
  for (let j = 0; j < H; j++) if (h[j] < 0) h[j] = 0;
  o.set(b2);
  for (let j = 0; j < H; j++) { const hj = h[j]; if (!hj) continue; const r = j * C; for (let c = 0; c < C; c++) o[c] += W2[r + c] * hj; }
  let mx = -1e9; for (let c = 0; c < C; c++) if (o[c] > mx) mx = o[c];
  let z = 0; for (let c = 0; c < C; c++) { o[c] = Math.exp(o[c] - mx); z += o[c]; }
  for (let c = 0; c < C; c++) o[c] /= z;
}
const order = [...X.keys()];
const h = mk(H), o = mk(C), dh = mk(H);
const EPOCHS = 12, BATCH = 32;
const gW2 = mk(W2.length), gb2 = mk(C), gb1 = mk(H);
for (let ep = 0; ep < EPOCHS; ep++) {
  for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  let loss = 0, correct = 0;
  for (let bs = 0; bs < order.length; bs += BATCH) {
    gW2.fill(0); gb2.fill(0); gb1.fill(0);
    const rowsG = new Map();
    const batch = order.slice(bs, bs + BATCH);
    for (const n of batch) {
      const f = X[n], y = Y[n];
      forward(f, h, o);
      loss -= Math.log(o[y] + 1e-12);
      let am = 0; for (let c = 1; c < C; c++) if (o[c] > o[am]) am = c; if (am === y) correct++;
      o[y] -= 1; // dL/dlogits
      dh.fill(0);
      for (let j = 0; j < H; j++) { const hj = h[j]; const r = j * C; let s = 0; for (let c = 0; c < C; c++) { s += W2[r + c] * o[c]; if (hj) gW2[r + c] += hj * o[c]; } dh[j] = hj > 0 ? s : 0; }
      for (let c = 0; c < C; c++) gb2[c] += o[c];
      for (let j = 0; j < H; j++) gb1[j] += dh[j];
      for (let k = 0; k < f.idx.length; k++) { const r = f.idx[k]; let g = rowsG.get(r); if (!g) { g = mk(H); rowsG.set(r, g); } const v = f.val[k]; for (let j = 0; j < H; j++) g[j] += dh[j] * v; }
    }
    step++; const bsz = batch.length; const c1 = 1 - Math.pow(B1, step), c2 = 1 - Math.pow(B2, step);
    const upd = (P, M, V, i, g) => { M[i] = B1 * M[i] + (1 - B1) * g; V[i] = B2 * V[i] + (1 - B2) * g * g; P[i] -= lr * (M[i] / c1) / (Math.sqrt(V[i] / c2) + EPS); };
    for (let i = 0; i < W2.length; i++) upd(W2, m2, v2, i, gW2[i] / bsz + L2 * W2[i]);
    for (let c = 0; c < C; c++) upd(b2, mb2, vb2, c, gb2[c] / bsz);
    for (let j = 0; j < H; j++) upd(b1, mb1, vb1, j, gb1[j] / bsz);
    for (const [r, g] of rowsG) { const base = r * H; for (let j = 0; j < H; j++) upd(W1, m1, v1, base + j, g[j] / bsz + L2 * W1[base + j]); }
  }
  console.log(`эпоха ${ep + 1}/${EPOCHS}: потери ${(loss / order.length).toFixed(3)}, точность на обучении ${(100 * correct / order.length).toFixed(1)}%`);
}

// --- квантование int8 с масштабом на строку и сохранение
function q8(M, rows, cols) {
  const q = new Int8Array(rows * cols), sc = new Float32Array(rows);
  for (let r = 0; r < rows; r++) { let mx = 0; for (let c = 0; c < cols; c++) mx = Math.max(mx, Math.abs(M[r * cols + c])); const s = mx / 127 || 1; sc[r] = s; for (let c = 0; c < cols; c++) q[r * cols + c] = Math.round(M[r * cols + c] / s); }
  return { q: Buffer.from(q.buffer).toString('base64'), s: Array.from(sc, x => +x.toPrecision(6)) };
}
const w1 = q8(W1, D, H), w2 = q8(W2, H, C);
const out = `/* Собственная нейросеть Саи, обучена с нуля скриптом training/train.cjs (seed ${20261126}).
 * Архитектура: ${D} хэшированных признаков → ${H} (ReLU) → ${C} классов (ситуации + «не по теме»).
 * Параметров: ${D * H + H + H * C + C}. Веса int8 с масштабом на строку. Чужих весов нет. */
(function (root) {
  const M = { D: ${D}, H: ${H}, classes: ${JSON.stringify(classes)},
    w1: '${w1.q}', s1: ${JSON.stringify(w1.s)}, b1: ${JSON.stringify(Array.from(b1, x => +x.toPrecision(6)))},
    w2: '${w2.q}', s2: ${JSON.stringify(w2.s)}, b2: ${JSON.stringify(Array.from(b2, x => +x.toPrecision(6)))} };
  if (typeof module === 'object' && module.exports) module.exports = M; else root.SayaModel = M;
})(typeof self !== 'undefined' ? self : this);
`;
fs.writeFileSync(modelPath, out);
if (fs.existsSync(modelPath + '.bak')) fs.unlinkSync(modelPath + '.bak');
console.log('сохранено:', modelPath, (out.length / 1024 / 1024).toFixed(2), 'МБ; параметров', D * H + H + H * C + C);
