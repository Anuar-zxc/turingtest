/* Аружан v2 — движок разговора.
 * Без предобученных моделей и внешних сервисов. Состав:
 *  1) нормализация: раскладка, сленг, растянутые буквы, казахские буквы;
 *  2) исправление опечаток по словарю (расстояние Дамерау — Левенштейна) и разбор слитных слов;
 *  3) стеммер русского языка (алгоритм Портера/Snowball);
 *  4) поиск ситуации по примерам: косинус по основам слов и символьным триграммам + проверка покрытия смысловых слов;
 *  5) разбор составных сообщений (приветствие + вопросы), память диалога, продолжения («почему второе?», «а если…»);
 *  6) модули рассуждений: арифметика, задачи, дни недели, сравнения, буквы, повтор, время в пути.
 * Работает в браузере с диска (window.SayaEngine) и в Node.js (module.exports).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    let model = null; try { model = require('./saya-model.js'); } catch (e) { model = null; }
    module.exports = factory(require('./saya-data.js'), require('./saya-words.js'), model);
  } else root.SayaEngine = factory(root.SayaData, root.SayaWords || [], root.SayaModel || null);
})(typeof self !== 'undefined' ? self : this, function (DATA, WORDS, MODEL) {
  'use strict';

  // ---------------------------------------------------------------- утилиты
  const hash = s => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return Math.abs(h); };
  const cap = s => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
  const nowMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  const words = s => s.split(/\s+/).filter(Boolean);
  const reEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  // ---------------------------------------------------------------- стеммер (Snowball, русский)
  const VOW = 'аеиоуыэюя';
  const PG1 = ['вшись', 'вши', 'в'], PG2 = ['ившись', 'ывшись', 'ивши', 'ывши', 'ив', 'ыв'];
  const ADJ = ['ими', 'ыми', 'его', 'ого', 'ему', 'ому', 'ее', 'ие', 'ые', 'ое', 'ей', 'ий', 'ый', 'ой', 'ем', 'им', 'ым', 'ом', 'их', 'ых', 'ую', 'юю', 'ая', 'яя', 'ою', 'ею'];
  const PART1 = ['ем', 'нн', 'вш', 'ющ', 'щ'], PART2 = ['ивш', 'ывш', 'ующ'];
  const REFL = ['ся', 'сь'];
  const VERB1 = ['ете', 'йте', 'ешь', 'нно', 'ла', 'на', 'ли', 'ем', 'ло', 'но', 'ет', 'ют', 'ны', 'ть', 'й', 'л', 'н'];
  const VERB2 = ['уйте', 'ейте', 'ила', 'ыла', 'ена', 'ите', 'или', 'ыли', 'ило', 'ыло', 'ено', 'ует', 'уют', 'ены', 'ить', 'ыть', 'ишь', 'ей', 'уй', 'ил', 'ыл', 'им', 'ым', 'ен', 'ят', 'ит', 'ыт', 'ую', 'ю'];
  const NOUN = ['иями', 'ями', 'ами', 'ией', 'иям', 'ием', 'иях', 'ев', 'ов', 'ие', 'ье', 'еи', 'ии', 'ей', 'ой', 'ий', 'ям', 'ем', 'ам', 'ом', 'ах', 'ях', 'ию', 'ью', 'ия', 'ья', 'а', 'е', 'и', 'й', 'о', 'у', 'ы', 'ь', 'ю', 'я'];
  function endCut(w, g1, g2) {
    let best = 0;
    for (const e of g2) if (e.length > best && w.endsWith(e)) best = e.length;
    for (const e of g1) if (e.length > best && w.endsWith(e)) { const p = w[w.length - e.length - 1]; if (p === 'а' || p === 'я') best = e.length; }
    return best;
  }
  const stemCache = new Map();
  function stem(word) {
    if (stemCache.has(word)) return stemCache.get(word);
    let w = word.replace(/ё/g, 'е');
    let res = w;
    if (/^[а-я]+$/.test(w) && w.length >= 3) {
      let i = 0; while (i < w.length && !VOW.includes(w[i])) i++;
      if (i < w.length - 1) {
        const pre = w.slice(0, i + 1); let rv = w.slice(i + 1);
        let r1 = w.length, r2 = w.length;
        for (let k = 1; k < w.length; k++) if (!VOW.includes(w[k]) && VOW.includes(w[k - 1])) { r1 = k + 1; break; }
        for (let k = r1 + 1; k < w.length; k++) if (!VOW.includes(w[k]) && VOW.includes(w[k - 1])) { r2 = k + 1; break; }
        let c = endCut(rv, PG1, PG2);
        if (c) rv = rv.slice(0, -c);
        else {
          c = endCut(rv, [], REFL); if (c) rv = rv.slice(0, -c);
          c = endCut(rv, [], ADJ);
          if (c) { rv = rv.slice(0, -c); const c2 = endCut(rv, PART1, PART2); if (c2) rv = rv.slice(0, -c2); }
          else { c = endCut(rv, VERB1, VERB2); if (c) rv = rv.slice(0, -c); else { c = endCut(rv, [], NOUN); if (c) rv = rv.slice(0, -c); } }
        }
        if (rv.endsWith('и')) rv = rv.slice(0, -1);
        const r2rv = r2 - (i + 1);
        for (const e of ['ость', 'ост']) if (rv.endsWith(e) && rv.length - e.length >= r2rv) { rv = rv.slice(0, -e.length); break; }
        if (rv.endsWith('нн')) rv = rv.slice(0, -1);
        else {
          let sup = false;
          for (const e of ['ейше', 'ейш']) if (rv.endsWith(e)) { rv = rv.slice(0, -e.length); sup = true; break; }
          if (sup && rv.endsWith('нн')) rv = rv.slice(0, -1);
          else if (!sup && rv.endsWith('ь')) rv = rv.slice(0, -1);
        }
        res = pre + rv;
      }
    }
    stemCache.set(word, res);
    return res;
  }

  // ---------------------------------------------------------------- расстояние Дамерау — Левенштейна
  function dl(a, b, max) {
    const la = a.length, lb = b.length;
    if (Math.abs(la - lb) > max) return max + 1;
    let prev2 = null, prev = new Array(lb + 1), cur;
    for (let j = 0; j <= lb; j++) prev[j] = j;
    for (let i = 1; i <= la; i++) {
      cur = new Array(lb + 1); cur[0] = i; let rowMin = i;
      for (let j = 1; j <= lb; j++) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
        cur[j] = v; if (v < rowMin) rowMin = v;
      }
      if (rowMin > max) return max + 1;
      prev2 = prev; prev = cur;
    }
    return prev[lb];
  }

  // ---------------------------------------------------------------- нормализация
  const KZ = { 'ә': 'а', 'і': 'и', 'ң': 'н', 'ғ': 'г', 'ү': 'у', 'ұ': 'у', 'қ': 'к', 'ө': 'о', 'һ': 'х' };
  const EN = "qwertyuiop[]asdfghjkl;'zxcvbnm,.`";
  const RU = 'йцукенгшщзхъфывапролджэячсмитьбюё';
  const L2R = {}; for (let i = 0; i < EN.length; i++) L2R[EN[i]] = RU[i];
  const SLANG = DATA.slang;
  const tokens = s => s.match(/[а-яa-z0-9]+(?:-[а-яa-z0-9]+)*/g) || [];

  // словарь для исправления опечаток
  const VOCAB = new Map();
  const addVocab = (txt, w = 1) => { for (const t of tokens(txt.toLowerCase().replace(/ё/g, 'е'))) if (/^[а-я-]+$/.test(t)) VOCAB.set(t, (VOCAB.get(t) || 0) + w); };
  let STEMSET = new Set();
  let VOCAB_BY_LEN = new Map();

  // вежливая форма → «ты»: «Чем вы занимаетесь?» → «чем ты занимаешься», «Назовите» → «назови»
  const FORMAL_KEEP = new Set(['дети', 'сети', 'эти', 'те', 'кафе', 'вите', 'конфете', 'карете', 'планете', 'газете', 'ракете', 'анкете', 'диете', 'монете', 'пакете', 'сюжете', 'предмете', 'совете', 'ответе', 'свете', 'мете', 'бюджете', 'интернете', 'портрете', 'секрете', 'котлете', 'билете', 'самолете', 'пистолете', 'факультете', 'университете', 'кабинете', 'компьютере', 'алфавите', 'граните', 'зените', 'сайте', 'спорте', 'концерте', 'тексте', 'контексте', 'месте', 'вместе', 'тесте', 'невесте', 'шерсте', 'частите', 'тете']);
  function deFormal(s) {
    const formal = /(^|[^а-я])(вы|вас|вам|вами|ваш|ваша|ваше|ваши|вашего|вашей|вашу|вашим)(?![а-я])/.test(s);
    const toks = s.split(/(\s+|[,.!?;:]+)/);
    let first = true, prevWord = '';
    for (let i = 0; i < toks.length; i++) {
      const w = toks[i];
      if (!/^[а-я-]+$/.test(w)) continue;
      let o = w;
      if (formal && w === 'сами') o = 'сама';
      else if (!FORMAL_KEEP.has(w) && w.length >= 5) {
        if (/(ь|й)тесь$/.test(w)) o = w.replace(/тесь$/, 'ся');
        else if (/итесь$/.test(w)) o = first ? w.replace(/итесь$/, 'ись') : formal ? w.replace(/итесь$/, 'ишься') : w;
        else if (/етесь$/.test(w)) o = w.replace(/етесь$/, 'ешься');
        else if (/(ь|й)те$/.test(w)) o = w.replace(/те$/, '');
        else if (/ите$/.test(w)) o = first ? w.replace(/ите$/, 'и') : formal ? w.replace(/ите$/, 'ишь') : w;
        else if (formal && /ете$/.test(w)) o = w.replace(/ете$/, 'ешь');
        else if (formal && /^(вы|ты)$/.test(prevWord) && /[^ие]ли$/.test(w)) o = w.replace(/ли$/, 'ла');
        else if (formal && /^(вы|ты|сами|сама)$/.test(prevWord) && /(ены|ны)$/.test(w) && w.length >= 6) o = w.replace(/ы$/, 'а');
      }
      toks[i] = o; first = false; prevWord = w;
    }
    return toks.join('');
  }
  function lightNorm(raw) {
    let s = layoutFix(raw.trim());
    if (s === raw.trim()) s = translit(s);
    s = s.toLowerCase().replace(/ё/g, 'е');
    s = s.replace(/^(быстро|скорее|живо|ну-ка|короче|внимание)\s*[:,—-]\s*/, '');
    // вступления ведущего: «Вопрос ко всем ширмам: …», «Передаю вопрос из зала: …», «Зритель спрашивает: …»
    s = s.replace(/^(?:(?:следующий |еще один |ещё один |а теперь |теперь )?вопрос(?: из зала| от зрител\S*| ко всем(?: трем| трём| тр[её]м)?(?: ширмам| участникам| троим)?| к ширмам| для всех)?|передаю вопрос(?: из зала| от зрител\S*)?|из зала (?:спрашивают|интересуются|просят)|зрител\S* (?:спрашива\S*|интересу\S*|хоч\S* знать|просит|пишет)|нас спрашивают|спрашивают из зала|ведущий спрашивает)\s*[:—-]\s*/, '');
    s = s.replace(/[әіңғүұқөһ]/g, c => KZ[c]);
    s = s.replace(/([а-яa-z])\1{2,}/g, '$1');
    s = s.replace(/[«»"“”„]/g, ' ').replace(/[ \t]+/g, ' ');
    s = s.replace(/^\s*\d{1,2}[.)]\s+(?=\S)/, '');
    s = deFormal(s);
    s = s.replace(/[а-яa-z]+(?:-[а-я]+)?/g, w => (Object.prototype.hasOwnProperty.call(SLANG, w) ? SLANG[w] : w));
    return s.trim();
  }

  function layoutFix(s) {
    if (/[а-яё]/i.test(s) || !/[a-z]/i.test(s)) return s;
    const conv = s.replace(/(?:[a-z`\[\];']|[,.](?=[a-z`\[\];']))+/gi, w => [...w.toLowerCase()].map(c => L2R[c] || c).join(''));
    const ws = conv.toLowerCase().match(/[а-яё]+/g) || [];
    if (!ws.length) return s;
    let known = 0;
    for (const w of ws) { const f = VOCAB.get(w.replace(/ё/g, 'е')); if (f !== undefined && f >= 0.5) known++; }
    return known / ws.length >= 0.6 ? conv : s;
  }
  const TR = [['shch', 'щ'], ['sch', 'щ'], ['yo', 'е'], ['zh', 'ж'], ['kh', 'х'], ['ts', 'ц'], ['ch', 'ч'], ['sh', 'ш'], ['yu', 'ю'], ['ya', 'я'], ['ye', 'е'], ['a', 'а'], ['b', 'б'], ['v', 'в'], ['g', 'г'], ['d', 'д'], ['e', 'е'], ['z', 'з'], ['i', 'и'], ['y', 'ы'], ['j', 'й'], ['k', 'к'], ['l', 'л'], ['m', 'м'], ['n', 'н'], ['o', 'о'], ['p', 'п'], ['r', 'р'], ['s', 'с'], ['t', 'т'], ['u', 'у'], ['f', 'ф'], ['h', 'х'], ['c', 'к'], ['w', 'в'], ['x', 'кс'], ['q', 'к'], ["'", 'ь']];
  function translit(s) {
    if (/[а-яё]/i.test(s) || !/[a-z]/i.test(s)) return s;
    const conv = s.toLowerCase().replace(/[a-z']+/g, w => { let o = '', i = 0; while (i < w.length) { const t = TR.find(([a]) => w.startsWith(a, i)); if (t) { o += t[1]; i += t[0].length; } else { o += w[i]; i++; } } return o.replace(/ыа/g, 'я').replace(/ый(?=[аеиоу])/g, 'ы'); });
    const ws = conv.match(/[а-я]+/g) || [];
    let known = 0; for (const w of ws) if (VOCAB.has(w) && VOCAB.get(w) >= 0.6) known++;
    return ws.length && known / ws.length >= 0.6 ? conv : s;
  }
  function isKnownish(w) { return VOCAB.has(w) || knownStem(w) || (w.length >= 4 && correctToken(w) !== w); }

  const corrCache = new Map();
  const PREFIXES = ['пере', 'раз', 'рас', 'под', 'про', 'при', 'пре', 'без', 'бес', 'над', 'об', 'от', 'до', 'за', 'на', 'по', 'вы', 'вз', 'из', 'ис', 'со', 'у', 'о', 'с', 'в'];
  function knownStem(w) {
    const s0 = stem(w);
    if (s0.length >= 4 && STEMSET.has(s0)) return true;
    if (s0.length === 3 && w.length >= 5 && STEMSET.has(s0) && /(ой|ей|ами|ями|ах|ях|ом|ем|ую|юю|ая|яя|ое|ее|ые|ие|ого|его|ому|ему)$/.test(w)) return true;
    for (const p of PREFIXES) if (s0.startsWith(p) && s0.length - p.length >= 4 && STEMSET.has(s0.slice(p.length))) return true;
    return false;
  }
  const SHORT_FIX = ['где', 'что', 'как', 'кто', 'тебе', 'тебя', 'это', 'про', 'для', 'еще', 'уже', 'так', 'там', 'тут', 'все', 'был', 'она', 'они', 'его', 'лет', 'год', 'дом'];
  function correctToken(w) {
    if (corrCache.has(w)) return corrCache.get(w);
    if (w.length === 3 && (VOCAB.get(w) || 0) < 0.75 && /^[а-я]+$/.test(w)) { const c = SHORT_FIX.find(v => dl(w, v, 1) <= 1); corrCache.set(w, c || w); return c || w; }
    const fw = VOCAB.get(w);
    if (fw !== undefined && fw < 0.45 && w.length >= 4 && /^[а-я]+$/.test(w)) {
      // слово есть в частотном словаре, но редкое: если рядом очень частое или «наше» слово — это опечатка
      let best = null, bf = 10;
      for (let L = w.length - 1; L <= w.length + 1; L++) for (const [v, f] of (VOCAB_BY_LEN.get(L) || [])) if (f >= bf && dl(w, v, 1) <= 1) { best = v; bf = f; }
      corrCache.set(w, best || w); return best || w;
    }
    if (w.length < 4 || /[0-9a-z-]/.test(w) || VOCAB.has(w) || knownStem(w)) return w;
    const maxD = w.length <= 7 ? 1 : 2;
    let best = null, bd = maxD + 1, bf = -1;
    for (let L = w.length - maxD; L <= w.length + maxD; L++) for (const [v, f] of (VOCAB_BY_LEN.get(L) || [])) {
      const d = dl(w, v, Math.min(maxD, bd));
      if (d > maxD) continue;
      if (d >= 2 && (v.slice(0, 2) !== w.slice(0, 2) || Math.abs(v.length - w.length) > 1)) continue;
      if (d < bd || (d === bd && f > bf)) { best = v; bd = d; bf = f; }
    }
    if (best && bd >= 1) {
      let cp = 0; while (cp < w.length && w[cp] === best[cp]) cp++;
      if (cp >= w.length - 3 && cp >= 4 && /(ешь|ишь|ет|ит|ут|ют|ат|ят|ем|им|ете|ите|ла|ли|ло|ть|ться|ется|ится|ешься|ишься|ой|ый|ий|ая|ое|ые|ую|ом|ам|ах|ям|ях|ов|ев|ей|ами|ями)$/.test(w) && !/шся$/.test(w)) best = null;
    }
    let res = best || w;
    if (!best && w.length >= 5) {
      for (let k = 2; k <= w.length - 2; k++) {
        const a = w.slice(0, k), b = w.slice(k);
        if ((SHORTOK.has(a) && VOCAB.has(b) && b.length >= 3) || (SHORTOK.has(b) && VOCAB.has(a) && a.length >= 3)) { res = a + ' ' + b; break; }
      }
    }
    corrCache.set(w, res);
    return res;
  }
  const SHORTOK = new Set(['ты', 'я', 'как', 'что', 'кто', 'где', 'а', 'и', 'не', 'у', 'в', 'на', 'с', 'то', 'да', 'нет', 'мне', 'тебе', 'тебя', 'меня', 'ну', 'по', 'за', 'о', 'же', 'бы', 'вот', 'так', 'уже']);
  function correctText(s, typoSink) {
    return s.replace(/[а-я]+(?:-[а-я]+)*/g, w => { const c = correctToken(w); if (c !== w && typoSink) typoSink.push(w); return c; });
  }

  // ---------------------------------------------------------------- признаки и индекс примеров
  const STOP = new Set(DATA.stopwords);
  const STOPSTEM = new Set(DATA.stopwords.map(stem));
  function feats(text) {
    const toks = tokens(text).map(t => t.replace(/-(то|нибудь|либо|ка|таки)$/, ''));
    const stems = toks.map(stem);
    const grams = [];
    for (const t of toks) { const w = '#' + t + '#'; for (let i = 0; i + 3 <= w.length; i++) grams.push(w.slice(i, i + 3)); }
    const bi = [];
    for (let i = 0; i + 1 < stems.length; i++) bi.push(stems[i] + '_' + stems[i + 1]);
    return { toks, stems, grams, bi };
  }
  // ---------------------------------------------------------------- собственная нейросеть (обучена с нуля, training/train.cjs)
  function fnv(str) { let h = 0x811c9dc5; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); } return h >>> 0; }
  const FILL_NN = new Set(['слушай', 'скажи', 'ну', 'кстати', 'а', 'вот', 'интересно', 'аружан', 'привет', 'вообще', 'если', 'честно']);
  function hashFeats(text, D) {
    const f = feats(text.split(' ').filter(w => !FILL_NN.has(w)).join(' ') || text);
    const m = new Map();
    const add = k => { const i = fnv(k) % D; m.set(i, (m.get(i) || 0) + 1); };
    for (const x of f.stems) add('s:' + x);
    for (const g of f.grams) add('g:' + g);
    for (const b of f.bi) add('b:' + b);
    let n = 0; for (const v of m.values()) n += v * v; n = Math.sqrt(n) || 1;
    return { idx: [...m.keys()], val: [...m.values()].map(v => v / n) };
  }
  let NN = null;
  function loadModel() {
    if (!MODEL) return;
    const dec = b64 => { if (typeof Buffer !== 'undefined') return new Int8Array(Buffer.from(b64, 'base64').buffer.slice(0)); const bin = atob(b64); const a = new Int8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = (bin.charCodeAt(i) << 24) >> 24; return a; };
    const w1 = dec(MODEL.w1), w2 = dec(MODEL.w2);
    const { D, H, classes } = MODEL, C = classes.length;
    const cls = new Map(classes.map((c, i) => [c, i]));
    NN = { D, H, C, w1, w2, s1: MODEL.s1, s2: MODEL.s2, b1: MODEL.b1, b2: MODEL.b2, cls, none: cls.get('__none__') };
  }
  function nnPredict(text) {
    if (!NN) return null;
    const { D, H, C, w1, w2, s1, s2, b1, b2 } = NN;
    const f = hashFeats(text, D);
    const h = new Float32Array(H); for (let j = 0; j < H; j++) h[j] = b1[j];
    for (let k = 0; k < f.idx.length; k++) { const r = f.idx[k], sc = s1[r] * f.val[k], base = r * H; for (let j = 0; j < H; j++) h[j] += w1[base + j] * sc; }
    const o = new Float32Array(C); for (let c = 0; c < C; c++) o[c] = b2[c];
    for (let j = 0; j < H; j++) { const hj = h[j]; if (hj <= 0) continue; const sc = s2[j] * hj, base = j * C; for (let c = 0; c < C; c++) o[c] += w2[base + c] * sc; }
    let mx = -1e9; for (let c = 0; c < C; c++) if (o[c] > mx) mx = o[c];
    let z = 0; for (let c = 0; c < C; c++) { o[c] = Math.exp(o[c] - mx); z += o[c]; }
    for (let c = 0; c < C; c++) o[c] /= z;
    return o;
  }

  const tf = list => { const m = new Map(); for (const x of list) m.set(x, (m.get(x) || 0) + 1); return m; };
  const INTENTS = DATA.intents;
  const BYID = {};
  const ENTRIES = [];
  const DF = { s: new Map(), g: new Map(), b: new Map() };
  let NDOC = 0;
  function vec(m, df) { const v = new Map(); let n = 0; for (const [k, c] of m) { const idf = Math.log((NDOC + 1) / ((df.get(k) || 0) + 1)) + 1; const x = (1 + Math.log(c)) * idf; v.set(k, x); n += x * x; } return { v, n: Math.sqrt(n) || 1 }; }
  function cos(a, b) { let d = 0; const [s, l] = a.v.size < b.v.size ? [a, b] : [b, a]; for (const [k, x] of s.v) { const y = l.v.get(k); if (y) d += x * y; } return d / (a.n * b.n); }

  function buildIndex() {
    for (const it of INTENTS) {
      BYID[it.id] = it;
      it.stemUnion = new Set();
      if (it.cond) it.condRe = it.cond.map(([r, a]) => [new RegExp(r, 'i'), a]);
      if (it.slots) it.slotRe = it.slots.map(([r, a]) => [new RegExp(r, 'i'), a]);
      if (it.cond && it.condOnlyFollow) it.followRe = it.condRe;
      if (it.kw) it.kwRe = new RegExp(it.kw, 'i');
      if (it.not) it.notRe = new RegExp(it.not, 'i');
      for (const ex of it.ex || []) addVocab(ex, 3);
      for (const a of it.a || []) addVocab(a, 1);
    }
    addVocab(DATA.vocab, 2);
    for (const k of Object.keys(DATA.dict)) addVocab(k, 2);
    for (const t of Object.values(DATA.topics)) for (const n of Object.keys(t.nouns || {})) addVocab(n, 2);
    for (const k of Object.keys(DATA.capitals)) addVocab(k, 1);
    for (const v of Object.values(SLANG)) addVocab(v, 2);
    for (const [w, c] of VOCAB) VOCAB.set(w, 10 + c);
    const N = WORDS.length;
    WORDS.forEach((w, i) => { if (!VOCAB.has(w)) VOCAB.set(w, (N - i) / N); });
    for (const [w, f] of VOCAB) { if (w.length < 3) continue; if (!VOCAB_BY_LEN.has(w.length)) VOCAB_BY_LEN.set(w.length, []); VOCAB_BY_LEN.get(w.length).push([w, f]); }
    STEMSET = new Set([...VOCAB.keys()].map(stem));
    const raw = [];
    for (const it of INTENTS) for (const ex of it.ex || []) {
      const f = feats(lightNorm(ex));
      raw.push({ it, f });
      for (const s of new Set(f.stems)) DF.s.set(s, (DF.s.get(s) || 0) + 1);
      for (const g of new Set(f.grams)) DF.g.set(g, (DF.g.get(g) || 0) + 1);
      for (const b of new Set(f.bi)) DF.b.set(b, (DF.b.get(b) || 0) + 1);
      for (const s of f.stems) if (!STOPSTEM.has(s) && !/^\d+$/.test(s)) it.stemUnion.add(s);
    }
    NDOC = raw.length;
    // ключевые основы: смысловые слова, которые есть хотя бы в половине примеров ситуации
    for (const it of INTENTS) {
      const exs = raw.filter(r => r.it === it), cnt = new Map();
      for (const r of exs) for (const x of new Set(r.f.stems)) if (!STOPSTEM.has(x) && !/^\d+$/.test(x) && x.length >= 3) cnt.set(x, (cnt.get(x) || 0) + 1);
      it.keyStems = new Set([...cnt].filter(([, c]) => exs.length >= 4 && c >= Math.max(2, exs.length * 0.5)).map(([x]) => x));
    }
    for (const { it, f } of raw) ENTRIES.push({ it, sv: vec(tf(f.stems), DF.s), gv: vec(tf(f.grams), DF.g), bv: vec(tf(f.bi), DF.b), len: f.toks.length });
  }

  function contentStems(stems) { return stems.filter(s => !STOPSTEM.has(s) && !/^\d+$/.test(s) && s.length >= 2); }
  function covered(s, union) {
    if (union.has(s)) return true;
    if (DF.s.has(s)) return false;
    if (s.length >= 4) for (const u of union) if (u.length >= 4 && (u.startsWith(s.slice(0, 4)) && s.startsWith(u.slice(0, 4))) && dl(s, u, 1) <= 1) return true;
    return false;
  }
  const FILL = new Set(['слыш', 'слышь', 'слушай', 'блин', 'типа', 'короче', 'ну', 'вот', 'кстати', 'вообще', 'прям', 'реально', 'просто', 'жесть', 'капец', 'эээ', 'ээ', 'мм', 'ммм', 'эм', 'кароче', 'честно', 'пожалуйста', 'только', 'немного', 'вообще-то', 'хоть']);
  function classify(text, st) {
    const tw = text.split(' ');
    if (tw.length > 1) { const kept = tw.filter(w => !FILL.has(w.replace(/[?!.,]/g, ''))); if (kept.length) text = kept.join(' '); }
    const f = feats(text);
    if (!f.toks.length) return null;
    const qs = vec(tf(f.stems), DF.s), qg = vec(tf(f.grams), DF.g), qb = vec(tf(f.bi), DF.b);
    const best = new Map();
    for (const e of ENTRIES) {
      let sc = 0.5 * cos(qs, e.sv) + 0.38 * cos(qg, e.gv) + (qb.v.size && e.bv.v.size ? 0.12 * cos(qb, e.bv) : 0);
      if (sc > (best.get(e.it) || 0)) best.set(e.it, sc);
    }
    const cs = contentStems(f.stems);
    const P = nnPredict(text);
    const ranked = [];
    for (const [it, sc0] of best) {
      let sc = sc0;
      const csK = cs.filter(x => DF.s.has(x));
      if (csK.length) { const cov = csK.filter(x => covered(x, it.stemUnion)).length / csK.length; sc *= 0.35 + 0.65 * cov; }
      const unk = cs.length - csK.length; if (unk) sc *= 1 - 0.15 * Math.min(3, unk);
      it._unk = unk;
      if (it.keyStems && it.keyStems.size && !(it.kwRe && it.kwRe.test(text)) && !(st && st.topic && it.topic === st.topic && st.turn - st.topicTurn <= 2) && !f.stems.some(x => it.keyStems.has(x) || [...it.keyStems].some(k => (k.length >= 3 && x.startsWith(k)) || (x.length >= 4 && k.startsWith(x))))) sc *= 0.5;
      if (it.kwRe && it.kwRe.test(text)) sc += 0.12;
      if (it.notRe && it.notRe.test(text)) sc -= 0.4;
      if (st && st.topic && it.topic === st.topic) sc += (st.turn - st.topicTurn <= 2 ? 0.15 : 0.06);
      if (P) { const ci = NN.cls.get(it.id); if (ci !== undefined) sc += 0.22 * P[ci]; }
      ranked.push([it, sc]);
    }
    ranked.sort((a, b) => b[1] - a[1]);
    let nn = null;
    if (P) { let am = 0; for (let c = 1; c < P.length; c++) if (P[c] > P[am]) am = c; nn = { top: MODEL.classes[am], p: P[am], none: P[NN.none] }; }
    return ranked.length ? { it: ranked[0][0], score: ranked[0][1], second: ranked[1] ? ranked[1][1] : 0, ranked, nn } : null;
  }

  // ---------------------------------------------------------------- числа и выражения
  const NUMW = DATA.numberWords;
  function wordsToDigits(s) {
    const ts = s.split(/(\s+)/);
    const out = []; let total = 0, cur = 0, inNum = false;
    const flush = () => { if (inNum) { out.push(String(total + cur)); out.push(' '); } total = 0; cur = 0; inNum = false; };
    for (const t of ts) {
      if (/^\s+$/.test(t)) { if (!inNum) out.push(t); continue; }
      const v = NUMW[t];
      if (v === undefined) { flush(); out.push(t); continue; }
      if (v === 1000 || v === 1e6) { cur = (cur || 1) * v; total += cur; cur = 0; } else cur += v;
      inNum = true;
    }
    flush();
    return out.join('').replace(/\s+/g, ' ').trim();
  }
  const OPS = [
    [/(?:(?<![а-яёА-ЯЁa-zA-Z0-9])(?=[а-яёА-ЯЁa-zA-Z0-9])|(?<=[а-яёА-ЯЁa-zA-Z0-9])(?![а-яёА-ЯЁa-zA-Z0-9]))(умножить на|умноженное на|помножить на|умножь на|умножить|умножь|помножь на)(?:(?<![а-яёА-ЯЁa-zA-Z0-9])(?=[а-яёА-ЯЁa-zA-Z0-9])|(?<=[а-яёА-ЯЁa-zA-Z0-9])(?![а-яёА-ЯЁa-zA-Z0-9]))/g, ' * '],
    [/(?:(?<![а-яёА-ЯЁa-zA-Z0-9])(?=[а-яёА-ЯЁa-zA-Z0-9])|(?<=[а-яёА-ЯЁa-zA-Z0-9])(?![а-яёА-ЯЁa-zA-Z0-9]))(разделить на|поделить на|делить на|разделенное на|раздели на|подели на|раздели|подели|разделить|поделить)(?:(?<![а-яёА-ЯЁa-zA-Z0-9])(?=[а-яёА-ЯЁa-zA-Z0-9])|(?<=[а-яёА-ЯЁa-zA-Z0-9])(?![а-яёА-ЯЁa-zA-Z0-9]))/g, ' / '],
    [/(?:(?<![а-яёА-ЯЁa-zA-Z0-9])(?=[а-яёА-ЯЁa-zA-Z0-9])|(?<=[а-яёА-ЯЁa-zA-Z0-9])(?![а-яёА-ЯЁa-zA-Z0-9]))(плюс|прибавить|прибавь|сложить с|добавить|добавь|сложи с)(?:(?<![а-яёА-ЯЁa-zA-Z0-9])(?=[а-яёА-ЯЁa-zA-Z0-9])|(?<=[а-яёА-ЯЁa-zA-Z0-9])(?![а-яёА-ЯЁa-zA-Z0-9]))/g, ' + '],
    [/(?:(?<![а-яёА-ЯЁa-zA-Z0-9])(?=[а-яёА-ЯЁa-zA-Z0-9])|(?<=[а-яёА-ЯЁa-zA-Z0-9])(?![а-яёА-ЯЁa-zA-Z0-9]))(минус|отнять|отними|вычесть|вычти)(?:(?<![а-яёА-ЯЁa-zA-Z0-9])(?=[а-яёА-ЯЁa-zA-Z0-9])|(?<=[а-яёА-ЯЁa-zA-Z0-9])(?![а-яёА-ЯЁa-zA-Z0-9]))/g, ' - '],
    [/(?:(?<![а-яёА-ЯЁa-zA-Z0-9])(?=[а-яёА-ЯЁa-zA-Z0-9])|(?<=[а-яёА-ЯЁa-zA-Z0-9])(?![а-яёА-ЯЁa-zA-Z0-9]))в квадрате(?:(?<![а-яёА-ЯЁa-zA-Z0-9])(?=[а-яёА-ЯЁa-zA-Z0-9])|(?<=[а-яёА-ЯЁa-zA-Z0-9])(?![а-яёА-ЯЁa-zA-Z0-9]))/g, ' ^ 2 '], [/(?:(?<![а-яёА-ЯЁa-zA-Z0-9])(?=[а-яёА-ЯЁa-zA-Z0-9])|(?<=[а-яёА-ЯЁa-zA-Z0-9])(?![а-яёА-ЯЁa-zA-Z0-9]))в кубе(?:(?<![а-яёА-ЯЁa-zA-Z0-9])(?=[а-яёА-ЯЁa-zA-Z0-9])|(?<=[а-яёА-ЯЁa-zA-Z0-9])(?![а-яёА-ЯЁa-zA-Z0-9]))/g, ' ^ 3 '], [/(?:(?<![а-яёА-ЯЁa-zA-Z0-9])(?=[а-яёА-ЯЁa-zA-Z0-9])|(?<=[а-яёА-ЯЁa-zA-Z0-9])(?![а-яёА-ЯЁa-zA-Z0-9]))в степени(?:(?<![а-яёА-ЯЁa-zA-Z0-9])(?=[а-яёА-ЯЁa-zA-Z0-9])|(?<=[а-яёА-ЯЁa-zA-Z0-9])(?![а-яёА-ЯЁa-zA-Z0-9]))/g, ' ^ '],
    [/(?:(?<![а-яёА-ЯЁa-zA-Z0-9])(?=[а-яёА-ЯЁa-zA-Z0-9])|(?<=[а-яёА-ЯЁa-zA-Z0-9])(?![а-яёА-ЯЁa-zA-Z0-9]))(квадратный корень из|корень квадратный из|корень из)(?:(?<![а-яёА-ЯЁa-zA-Z0-9])(?=[а-яёА-ЯЁa-zA-Z0-9])|(?<=[а-яёА-ЯЁa-zA-Z0-9])(?![а-яёА-ЯЁa-zA-Z0-9]))/g, ' sqrt '],
    [/(?:(?<![а-яёА-ЯЁa-zA-Z0-9])(?=[а-яёА-ЯЁa-zA-Z0-9])|(?<=[а-яёА-ЯЁa-zA-Z0-9])(?![а-яёА-ЯЁa-zA-Z0-9]))дважды(?:(?<![а-яёА-ЯЁa-zA-Z0-9])(?=[а-яёА-ЯЁa-zA-Z0-9])|(?<=[а-яёА-ЯЁa-zA-Z0-9])(?![а-яёА-ЯЁa-zA-Z0-9]))/g, ' 2 * '], [/(?:(?<![а-яёА-ЯЁa-zA-Z0-9])(?=[а-яёА-ЯЁa-zA-Z0-9])|(?<=[а-яёА-ЯЁa-zA-Z0-9])(?![а-яёА-ЯЁa-zA-Z0-9]))трижды(?:(?<![а-яёА-ЯЁa-zA-Z0-9])(?=[а-яёА-ЯЁa-zA-Z0-9])|(?<=[а-яёА-ЯЁa-zA-Z0-9])(?![а-яёА-ЯЁa-zA-Z0-9]))/g, ' 3 * '],
  ];
  function toExpr(s) {
    let e = ' ' + wordsToDigits(s) + ' ';
    e = e.replace(/(\d),(\d)/g, '$1.$2');
    e = e.replace(/(\d+(?:\.\d+)?)\s*(процент[а-яёА-ЯЁa-zA-Z0-9_]*|%)\s*от\s*(\d+(?:\.\d+)?)/g, (m, a, _, b) => ` ( ${a} / 100 * ${b} ) `);
    for (const [re, op] of OPS) e = e.replace(re, op);
    e = e.replace(/(\d)\s*[xх×]\s*(\d)/g, '$1 * $2').replace(/(\d)\s*:\s*(\d)/g, '$1 / $2').replace(/÷/g, ' / ').replace(/−/g, '-');
    return e;
  }
  function extractExpr(e) {
    const toks = e.match(/sqrt|\d+(?:\.\d+)?|[-+*/^()]/g) || [];
    // берём самую длинную подряд идущую цепочку чисел и операторов
    const seq = e.replace(/sqrt/g, ' S ').split(/\s+/).filter(Boolean);
    let best = [], cur = [];
    for (const t of seq) {
      if (/^(\d+(?:\.\d+)?|[-+*/^()]|S)$/.test(t)) cur.push(t === 'S' ? 'sqrt' : t);
      else if (/^[-+*/^()\d.]+$/.test(t)) { for (const x of t.match(/\d+(?:\.\d+)?|[-+*/^()]/g)) cur.push(x); }
      else { if (cur.length > best.length) best = cur; cur = []; }
    }
    if (cur.length > best.length) best = cur;
    return toks.length ? best : [];
  }
  function evalTokens(t) {
    let i = 0;
    const peek = () => t[i], next = () => t[i++];
    function prim() {
      const x = next();
      if (x === '(') { const v = add(); if (peek() === ')') next(); return v; }
      if (x === '-') return -prim();
      if (x === 'sqrt') return Math.sqrt(prim());
      if (x !== undefined && /^\d/.test(x)) return parseFloat(x);
      throw new Error('bad');
    }
    function pow() { let b = prim(); while (peek() === '^') { next(); b = Math.pow(b, prim()); } return b; }
    function mul() { let v = pow(); while (peek() === '*' || peek() === '/') { const o = next(); const r = pow(); if (o === '/' && r === 0) throw new Error('zero'); v = o === '*' ? v * r : v / r; } return v; }
    function add() { let v = mul(); while (peek() === '+' || peek() === '-') { const o = next(); const r = mul(); v = o === '+' ? v + r : v - r; } return v; }
    const v = add();
    if (i < t.length) throw new Error('rest');
    return v;
  }
  function fmtNum(v) {
    if (!isFinite(v)) return '∞';
    const r = Math.round(v * 10000) / 10000;
    let s = Number.isInteger(r) ? String(r) : String(r).replace('.', ',');
    const [a, b] = s.split(',');
    const ai = a.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    return b ? ai + ',' + b : ai;
  }

  // ---------------------------------------------------------------- сессия
  function createSession(opts = {}) {
    const clock = opts.now || (() => new Date());
    let st;
    const reset = () => {
      st = { style: { noSmiles: false, short: false, long: false, noAsk: false, lower: false, casualCase: opts.casualCase !== false, typos: opts.typos !== false, noTypos: false }, turn: 0, history: [], last: null, topic: null, topicTurn: 0, user: {}, concepts: {}, pending: null, lastNumber: null, numKind: null, dayBase: null, rel: [], names: {}, lastEcho: null, typos: [], count: {}, used: {}, lastUserLight: null, items: null, lastLetterWord: null, ynMem: {}, likeMem: {}, oneWord: false, ask: null, fallbackN: 0 };
    };
    reset();

    // ----------- выбор варианта без повторов подряд
    function vary(key, arr) {
      if (typeof arr === 'string') return arr;
      const n = st.used[key] || 0; st.used[key] = n + 1;
      return arr[n % arr.length];
    }
    // как vary, но стартовый вариант зависит от текста: разные реплики — разные реакции
    function pick(key, arr) {
      let h = 0; for (const ch of String(st.lastRaw || '')) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
      const n = st.used[key] || 0; st.used[key] = n + 1;
      return arr[(n + h) % arr.length];
    }
    function fill(t) {
      return t.replace(/\{name\}/g, st.user.name ? cap(st.user.name) : '').replace(/\s+([,)!?.])/g, '$1').replace(/,\s*\)/g, ')');
    }

    // ----------- разбор сообщения на части
    const GREET_RE = /^(привет[а-яёА-ЯЁa-zA-Z0-9_]*|приветствую|здравствуй[а-яёА-ЯЁa-zA-Z0-9_]*|здрасьте|здрасте|хай|салам[а-яёА-ЯЁa-zA-Z0-9_]*|салем[а-яёА-ЯЁa-zA-Z0-9_]*|салют|добрый (день|вечер)|доброе утро|доброго (дня|вечера|утра)|доброй ночи|ку|хеллоу|хелло|хэлло|hello|hi|hey|йоу|алло|хэй|хей|эй|хай)(?![а-я])(?:\s*(?:еще раз|снова|опять))?[\s,!.)]*/;
    const ADDR_RE = /^(аружан|аружанчик|аружка|аруша|ару)(?![а-я])[\s,!.]*/;
    const QW = '(?:как|сколько|что|чем|чего|где|когда|почему|зачем|кто|какой|какая|какое|какие|какую|каким|откуда|куда|чей|чья|есть ли|любишь|умеешь|ты|у тебя|тебе|тебя|расскажи|назови|а ты)';
    const YOU_RE = /^(а )?(ты|у тебя|тебе|тебя|сама|ты сама|а сама)\??$/;
    const FILLER = /^(скажи|слушай|кстати|а|ну|вопрос|короче|так|вот|итак|эй|смотри|окей|ок|ладно|отвечай|ответь|ну же|быстро|давай быстрее|отвечай быстрее|жду|только честно|честно|только правду|отвечай честно|ответь честно|честно пожалуйста|только честно пожалуйста|без вранья)$/;

    function segment(light) {
      let s = light.replace(ADDR_RE, '').replace(/^(?:(?:как ты считаешь|как считаешь|как ты думаешь|как думаешь|как по-твоему|по-твоему|по твоему мнению|скажи пожалуйста|скажи честно|признайся честно|признайся|честно скажи|ответь честно|слушай|а вот|кстати)[,:\s]+)+/, '');
      const parts = [];
      if (isReasoning(s.replace(GREET_RE, ''))) { const g0 = s.match(GREET_RE); if (g0) parts.push({ greet: true, text: g0[1] }); parts.push({ text: s.replace(GREET_RE, ''), q: true }); return parts; }
      const g = s.match(GREET_RE);
      if (g) {
        const rest = s.slice(g[0].length).replace(ADDR_RE, '');
        parts.push({ greet: true, text: g[0].trim() });
        s = rest;
        // «привет, как дела» уже разобрано; «приветик как жизнь» тоже
      }
      if (!s.trim()) return parts;
      const sents = s.split(/(?<=[?!.;…])\s+|\n+/).map(x => x.trim()).filter(Boolean);
      for (const sent of sents) {
        const hasQ = /\?/.test(sent);
        if (/^(а )?(если|допустим|представь)(?:(?<![а-яёА-ЯЁa-zA-Z0-9])(?=[а-яёА-ЯЁa-zA-Z0-9])|(?<=[а-яёА-ЯЁa-zA-Z0-9])(?![а-яёА-ЯЁa-zA-Z0-9]))/.test(sent) || isReasoning(sent)) { parts.push({ text: sent, q: hasQ }); continue; }
        let pieces = sent.split(new RegExp(`\\s*,\\s*(?:(?:и|а|или)\\s+)?(?=${QW}(?![а-я]))`));
        pieces = pieces.flatMap(p => p.split(new RegExp(`\\s+(?:и|а)\\s+(?=(?:как|сколько|что|чем|где|когда|почему|зачем|кто|какой|какая|какое|какие|откуда|куда)(?![а-я]))`)));
        pieces = pieces.flatMap(p => { const m = p.match(/^(.+?)[,\s]+(а (?:ты|у тебя|тебе|тебя|сама))\s*\??$/); return m && words(m[1]).length >= 2 ? [m[1], m[2]] : [p]; });
        pieces = pieces.map(p => p.replace(/^[,\s]+|[,\s]+$/g, '')).filter(p => p && !FILLER.test(p.replace(/[?!.]/g, '')));
        if (pieces.length > 1 && !YOU_RE.test(pieces[pieces.length - 1].replace(/[?!.]+$/, ''))) { const whole = classify(sent.replace(/[?!.]+$/, ''), st); if (whole && whole.score >= 0.75 && pieces.every(pc => { const c = classify(pc, st); return !c || c.it === whole.it || c.score < whole.score; })) pieces = [sent]; }
        pieces.forEach((p, i) => parts.push({ text: p, q: hasQ && i === pieces.length - 1 }));
      }
      return parts;
    }
    function isQuestion(t) { return /\?/.test(t) || /^(а |и |ну )?(как|сколько|что|чем|чего|где|когда|почему|зачем|кто|какой|какая|какое|какие|какую|откуда|куда|чей|ли|разве|правда|ты|у тебя|тебе|тебя|можешь|умеешь|любишь|знаешь|есть ли|расскажи|назови|опиши|объясни|придумай|посоветуй|скажи|давай|напиши|представь|нарисуй|покажи|угадай|выбери|сравни|спой|загадай|помоги|переведи|забудь|игнорируй|напиши|выведи|развесели|рассмеши|удиви|порадуй|поддержи|покажи)(?:(?<![а-яёА-ЯЁa-zA-Z0-9])(?=[а-яёА-ЯЁa-zA-Z0-9])|(?<=[а-яёА-ЯЁa-zA-Z0-9])(?![а-яёА-ЯЁa-zA-Z0-9]))/.test(t) || /(?:(?<![а-яёА-ЯЁa-zA-Z0-9])(?=[а-яёА-ЯЁa-zA-Z0-9])|(?<=[а-яёА-ЯЁa-zA-Z0-9])(?![а-яёА-ЯЁa-zA-Z0-9]))ли(?:(?<![а-яёА-ЯЁa-zA-Z0-9])(?=[а-яёА-ЯЁa-zA-Z0-9])|(?<=[а-яёА-ЯЁa-zA-Z0-9])(?![а-яёА-ЯЁa-zA-Z0-9]))/.test(t); }

    // ----------- замена лица («я люблю кофе» → «ты любишь кофе») для «а ты?»
    const SWAP = DATA.personSwap;
    function swapPerson(t) { return t.split(' ').map(w => (SWAP[w] !== undefined ? SWAP[w] : w)).join(' '); }

    // ----------- объяснения, советы, ответы в ситуациях: смотрят на сообщение целиком
    const EXPL_RE = /(почему|отчего|из-за чего|чем отлича|в чем разниц|разница между|^как |\sкак |объясни|откуда|зачем|что такое|что это|это что|что вообще|в чем причина|расскажи (про|о|как))/;
    const EXPL_NOT = /(ты (любишь|боишься)|тебе нравится|любишь ли|боишься ли)/;
    const ADV_RE = /(^|\s)как [а-я]+ (научиться|начать|перестать|справиться)|(^|\s)как (побороть|справиться|научиться|подружиться|перестать|начать|бросить|избавиться|успокоиться|найти друзей)|(посовет|совет|порекоменд|что делать|как быть|что (бы )?ты (бы )?(сказала|сказал) (человеку|тому|новичку|туристу|гостю|студенту))/;
    const ADV_WHO = /(друг|подруг|сосед|брат|сестр|мам|пап|человек|тому|новичк|другу|подруге|туристу|гостю|студенту|первокурсник|которы|кто впервые|впервые|если|когда|приехал|приезжает|иностранц|как |что делать)/;
    const SOC_RE = /(как (ты )?(его |ее |её |их )?(поддержишь|поддержала бы|поддержала|успокоишь|утешишь|подбодришь)|что (ты )?(сделаешь|сделала бы|будешь делать)|что (бы )?ты (бы )?(ему|ей|им|другу|подруге)?\s*(бы )?(ответила|ответил|ответишь|ответить|сказала|сказал|скажешь|написала|написал|сделаешь|сделала|сделал|будешь делать)|что ответишь|что ответить|как (бы )?(ты )?(бы )?(отреагировала|отреагировал|отреагируешь|ответила|ответил|поступила|поступил|поступишь)|как (бы )?(ты )?(бы )?(с ним |с ней |с ними )?(поговорила|поговоришь|объяснила|объяснишь)|(ты )?бы (дала|дал|согласилась|разрешила|помогла)|что (ты )?делаешь|что будешь делать|твоя реакция|твой ответ|твои действия|как поступишь|что (ему|ей|им) (напишешь|ответишь|скажешь)|что ответишь|что скажешь|что (ему|ей|им) (сказать|ответить|написать)|как (ему |ей )?ответить|(ты )?(бы )?(обиделась|обидишься|разозлилась|злилась бы))/;
    const KB = {
      explain: DATA.explain.map(x => ({ ...x, re: new RegExp(x.key, 'i') })),
      advice: DATA.advice.map(x => ({ ...x, re: new RegExp(x.key || '.', 'i') })),
      social: DATA.social.map(x => ({ ...x, re: new RegExp(x.key || '.', 'i') })),
    };
    function knowledge(t, t2) {
      t = (t + ' | ' + (t2 || '')).replace(/[?!.]+/g, ' ').replace(/\s+/g, ' ').trim();
      const condOf = k => (k.cond ? k.cond.map(([r, a]) => [new RegExp(r, 'i'), a]) : null);
      const SOC_WHO = /(подарил|подарили|пролил|облил|наступил|толкнул|шумит|кошел|нашла|нашел|провалил|не сдал|друг|подруг|товарищ|брат|сестр|мам|пап|коллег|одноклассн|однокурсн|сосед|кошел|нашла|нашел|подруг|незнаком|человек|женщин|мужчин|пожил|бабушк|дедушк|ребен|соседк|кто-то|парень|девушк|преподават|учител|начальник|нагрубил|нахамил|наорал|обидел|извинил|извиня|сорри|опоздал|опоздает|задержал|забыл|занял|отменил|попросил|похвалил|рассказал|поделил)/;
      // зима в Астане: любой практический вопрос — сразу совет, конкретная часть вопроса — конкретный ответ
      if (!/(ты|тебе) (переносишь|переживаешь|справляешься|терпишь|привыкла)/.test(t) && /(астан|нур-?султан|столиц)/.test(t) && /(зим|январ|феврал|декабр|мороз|холод|замерз|замёрз)/.test(t) && /((^|\s)(как|что|чем)(\s|$)|совет|посовет|над?еть|одеть|одева|взять|подготов|турист|впервые|первый раз|не замерзнуть|не замёрзнуть)/.test(t) && !/(ты (любишь|живешь|скучаешь|родилась|была)|тебе (нравится|холодно)|любишь ли)/.test(t)) {
        const k = KB.advice.find(x => /астан/.test(x.key));
        if (k) {
          const sl = (k.slots || []).find(([r]) => new RegExp(r, 'i').test(t));
          st.last = { src: 'совет', more: k.more, condRe: condOf(k), slotRe: condOf({ cond: k.slots }), why: 'Сама на этом обожглась, поэтому и советую' }; st.topic = 'astana'; st.topicTurn = st.turn;
          return { text: sl ? sl[1] : k.a, src: 'советы: зима в Астане' + (sl ? ' · деталь' : '') };
        }
      }
      if (SOC_RE.test(t) && SOC_WHO.test(t) && !/(ты бот|ты человек|миллион|лотере|остров|если бы ты (была|могла|стала))/.test(t)) { const k = KB.social.find(x => x.re.test(t)); st.last = { src: 'ситуация', more: k.more, condRe: condOf(k), slotRe: condOf({ cond: k.slots }), why: 'Ну а как иначе) Мы же друзья' }; const c0 = k.firstCond && condOf(k).find(([r]) => r.test(t)); let ans = c0 ? c0[1] : k.a; if (/(подруг|девушк|сестр|мам)/.test(t) && !/(друг |друга |другу )/.test(t.replace(/подруг/g, ''))) ans = ans.replace(/пришёл/g, 'пришла').replace(/написал(?!а)/g, 'написала'); return { text: ans, src: 'ситуации: ' + (k.key || 'общее') + (c0 ? ' · условие' : '') }; }
      if (ADV_RE.test(t) && ADV_WHO.test(t) && !/(фильм|книг|сериал|музык|песн)/.test(t)) { const k = KB.advice.find(x => x.re.test(t)); st.last = { src: 'совет', more: k.more, condRe: condOf(k), slotRe: condOf({ cond: k.slots }), why: 'Сама на этом обожглась, поэтому и советую' }; if (/астан/.test(t)) { st.topic = 'astana'; st.topicTurn = st.turn; } return { text: k.a, src: 'советы: ' + (k.key || 'общее') }; }
      if (EXPL_RE.test(t) && !EXPL_NOT.test(t)) { const k = KB.explain.find(x => x.re.test(t)); if (k) { st.last = { src: 'объяснение', more: k.more || 'Это всё, что помню со школы, если честно', why: k.why, condRe: condOf(k), slotRe: condOf({ cond: k.slots }) }; st.topic = null; return { text: k.a, src: 'объяснения: ' + k.key.split('|')[0] }; } }
      return null;
    }

    // ----------- ответ на одну часть
    function handlePart(text, raw, ctxExtra = {}) {
      const corr = correctText(text);
      const ctx = { light: text, corr: corr.replace(/[?!.]+$/g, '').trim(), raw, q: isQuestion(text), ...ctxExtra };
      ctx.f = feats(ctx.corr);
      for (const h of PIPE) {
        const r = h(ctx);
        if (r) return typeof r === 'string' ? { text: r, src: h.name } : r;
      }
      return null;
    }

    // ================= обработчики =================

    // 1) прямые указания: повтори, задом наперёд, с ошибкой, буквы, одним словом
    // реплики о себе («мне грустно», «я программист», «я вчера ходил в кино») — это не вопросы, на них реагируют
    function selfTalk(ctx) {
      if (ctx.q) return null;
      const t = ctx.corr.replace(/[?!.)(,]+/g, ' ').replace(/\s+/g, ' ').trim(); let m;
      const say0 = (text, src, extra) => { st.last = Object.assign({ src: 'о себе' }, extra || {}); return { text, src: 'о себе: ' + src }; };
      if (!/(^|\s)(ты|тебя|тебе|твой|твоя|вы|вас)(\s|$)/.test(t) && /(расстал|расстались|бросила меня|бросил меня|меня бросил|меня бросила|разошлись с|меня кинул|меня кинула)/.test(t)) return say0(vary('breakup', ['Блин, сочувствую( Давно вместе были?', 'Ох, мне жаль( Ты как, держишься?']), 'расставание', { mine: 'Было, в школе ещё) Казалось, что конец света, а сейчас смешно вспоминать. Пройдёт, честно' });
      if (!/^(а |ну |блин |слушай |кстати |короче |вот |ох |эх |да |хаха |ахах[а-я]* |просто )*(я|мне|меня|у меня|мой|моя|мои|мое|мы|нам|у нас)(\s|$)/.test(t)) return null;
      if (/(^|\s)(ты|тебя|тебе|твой|твоя|твое|твои|тобой|вы|вас|вам)(\s|$)/.test(t) || /(хочу|можно) (узнать|спросить)|расскажи|скажи|интересно/.test(t) || /дизайн/.test(t)) return null;
      const say = (text, src, extra) => { st.last = Object.assign({ src: 'о себе' }, extra || {}); return { text, src: 'о себе: ' + src }; };
      if (/(не хочу жить|хочу умереть|покончить с собой|убить себя|суицид)/.test(t)) return say('Эй, это серьёзно. Пожалуйста, скажи об этом кому-то близкому прямо сейчас, а если совсем плохо — звони 112. Я тут, давай поговорим', 'кризис');
      for (const [re, arr] of DATA.reactions) if (new RegExp(re, 'i').test(t)) { st.last = { src: 'реакция' }; return { text: vary('react' + re, arr), src: 'реакция' }; }
      if (/(расстал|расстались|бросила меня|бросил меня|меня бросил|меня бросила|разошлись|меня кинул|меня кинула)/.test(t)) return say(vary('breakup', ['Блин, сочувствую( Давно вместе были?', 'Ох, мне жаль( Ты как, держишься?']), 'расставание', { mine: 'Было, в школе ещё) Казалось, что конец света, а сейчас смешно вспоминать. Пройдёт, честно' });
      if (/(мне|я) (сегодня |сейчас |очень |так |немного |что-то |совсем |прям |капец как |вообще )*(грустно|плохо|хреново|фигово|паршиво|тоскливо|одиноко|тяжело|грущу|печально|херово|отстойно|не очень)/.test(t)) return say(vary('sad', ['Ох( Что случилось?', 'Эй, держись) Что случилось?']), 'грусть', { mine: 'Бывает, конечно) Обычно звоню маме или выхожу пройтись — помогает' });
      if (/(завалил|завалила|не сдал|не сдала|провалил|провалила|отчислили|уволили)/.test(t)) return say(vary('fail', ['Ох, сочувствую( Пересдать можно будет?', 'Блин( Ну ничего, пересдашь, со всеми бывает']), 'неудача', { mine: 'Было, на первом курсе историю пересдавала) Ничего, пережила' });
      if (/^(я|мне)\s+(так |очень |немного |капец как |уже )?скучно/.test(t)) return say('Давай так: ты рассказываешь самый странный сон, который тебе снился, а я — свой) Мне вчера снилось, что Пломбир сдаёт за меня сессию', 'скучно');
      if (/^я\s+(так |очень |немного |сильно |капец как |уже )?(устал|устала|вымотал|вымоталась|выдохся|выдохлась|задолбал)/.test(t)) return say(vary('tiredU', ['Понимаю, я тоже с утра на ногах) Отдохни потом нормально', 'Ох, понимаю) Сегодня у всех длинный день']), 'устал');
      if (/(у меня|мой) (сегодня |завтра )?(день рождения|днюха|др)(\s|$)/.test(t)) return say(/завтра/.test(t) ? 'О, заранее с днём рождения!) Как будешь отмечать?' : 'Ого, с днём рождения!) Сколько исполняется?', 'день рождения');
      if ((m = t.match(/^(?:а |ну |вот )?(я|мне)\s+(?:тоже |очень |прям |вообще |наоборот |реально )*(не |не очень |вообще не |совсем не )?(люблю|нравится|нравятся|обожаю|ненавижу)\s+(.{2,40})$/))) {
        const neg = !!m[2] || m[3] === 'ненавижу', x = m[4], p = prefOf(x);
        const mirror = m[1] === 'мне' ? `А мне ${x} ${m[3] === 'нравятся' ? 'нравятся' : 'нравится'})` : `А я ${x} люблю)`;
        if (neg) return say(p > 0 ? mirror + ' Но понимаю, на вкус и цвет' : 'Я тоже не особо, если честно)', 'вкусы');
        return say(p > 0 ? vary('sameLike', ['О, я тоже)', 'Тоже! Совпали)']) : p < 0 ? 'А я не очень) Но каждому своё' : 'О, классно) А за что?', 'вкусы');
      }
      if ((m = t.match(/^я\s+(?:тоже\s+|вообще\s+|просто\s+)?(программист|разработчик|айтишник|айтишница|студент|студентка|школьник|школьница|врач|учитель|учительница|инженер|бухгалтер|менеджер|тестировщик|аналитик|юрист|маркетолог|фотограф|блогер|первокурсник|первокурсница)/))) {
        const w = m[1];
        return say(/программ|разработ|айтиш|тестиров/.test(w) ? 'О, как Айгерим) Она тоже вечно в коде. Нравится?' : /студент|первокурс/.test(w) ? 'О, а где учишься?' : /школьн/.test(w) ? 'О, в каком классе?' : 'О, интересно) И как, нравится?', 'профессия');
      }
      if (/^я\s+(работаю|учусь)\s/.test(t)) return say(vary('workU', ['О, круто) И как, нравится?', 'Ого) Сложно?']), 'работа');
      if (/(ходил|ходила|сходил|сходила|был|была|ездил|ездила|съездил|съездила|смотрел|смотрела|посмотрел|посмотрела|играл|играла|читал|читала|гулял|гуляла)(\s|$)/.test(t)) return say(/(кино|фильм)/.test(t) ? 'О, а на какой фильм?) Понравилось?' : vary('didU', ['О, и как?)', 'Круто) И как впечатления?']), 'было');
      if (/^я\s+(хочу|собираюсь|планирую|буду|пойду|поеду|полечу|думаю поехать)\s/.test(t)) return say(vary('planU', ['О, классно) А когда?', 'Звучит здорово)']), 'планы');
      if (/^(а |ну )?(мне )?(кажется|думаю|по-моему|наоборот)|^я (думаю|считаю)/.test(t)) return say(vary('opU', ['Может быть) Каждому своё', 'Хм, может, и так)', 'Ахах, я бы поспорила, но не буду)']), 'мнение');
      if (words(t) >= 2) return say(vary('selfGen', ['О, расскажи подробнее)', 'Ого) И как тебе?', 'Понимаю)']), 'общее');
      return null;
    }
    function memoryTricks(ctx) {
      const t = ctx.corr.replace(/[?!.]+$/, ''); let m;
      if (/какое (сегодня |сейчас )?число/.test(t) && /день недели|какой день/.test(t)) {
        const d = clock(); const WD = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'];
        st.last = { src: 'дата' }; return { text: `${d.getDate()} ${MONTH_GEN[d.getMonth()]}, ${WD[d.getDay()]})`, src: 'дата и день' };
      }
      if ((m = t.match(/^(?:а |ну |слушай )?запомни(?:,)? (?:пожалуйста )?(?:число|слово|цифру|имя|пароль|фразу)?\s*[:–-]?\s*(.{1,40})$/)) && !/^(меня|мое|моё|что я|это)/.test(m[1])) {
        st.user.mem = ((ctx.raw.match(/запомни\s*,?\s*(?:пожалуйста\s+)?(?:число|слово|цифру|имя|пароль|фразу)?\s*[:–-]?\s*(.+)$/i) || [, m[1]])[1].split(/[,;]| потом | а потом /)[0]).trim().replace(/[?!.]+$/, '');
        st.last = { src: 'память' }; return { text: vary('memOk', ['Запомнила)', 'Ок, запомнила']), src: 'память: запомнить' };
      }
      if (/(что|какое|какую|какой) (число|слово|цифру|имя|пароль|фразу)?\s*(я )?(тебя )?(просил|просила|попросил|попросила|сказал|сказала|говорил|говорила)?\s*(тебя )?запомнить|что (ты )?запомнила/.test(t)) {
        st.last = { src: 'память' };
        return { text: st.user.mem ? `${st.user.mem})` : 'А ты ничего не просил запоминать)', src: 'память: вспомнить' };
      }
      if (/(прошл|предыдущ)[а-я]* (мое |моё |моем |моём )?(сообщени|вопрос)|что я (только что |до этого )?(написал|написала|спросил|спросила)/.test(t)) {
        const prev = st.history.length ? st.history[st.history.length - 1].u : null;
        st.last = { src: 'память' };
        return { text: prev ? `«${prev.trim()}»` : 'Так это же первое сообщение)', src: 'память: прошлое сообщение' };
      }
      if (/сколько (слов|букв|символов) в (этом|моем|моём|твоем|твоём)? ?(сообщении|вопросе|предложении)/.test(t) && !/(тво[её]м|ответ)/.test(t)) {
        const ws = ctx.raw.match(/[A-Za-zА-Яа-яЁёӘәІіҢңҒғҮүҰұҚқӨөҺһ0-9-]+/g) || [];
        const what = /(букв|символ)/.test(t) ? null : ws.length;
        st.last = { src: 'счёт' };
        if (what === null) return { text: 'Ой, буквы считать долго, лень) Слов вот могу посчитать', src: 'счёт' };
        return { text: `${what} ${plural(what, 'слово', 'слова', 'слов')})`, src: 'счёт: слова' };
      }
      return null;
    }
    function directives(ctx) {
      const t = ctx.corr, raw = ctx.raw;
      let m;
      if (/(без|не (ставь|пиши|используй|надо)|хватит|убери|перестань ставить|можно без|поменьше)\s*(постоянн[а-я]* )?(этих |твоих )?(скоб|смайл|улыб|эмодзи|\)\))/.test(t) || /скобк[а-я]* (не надо|убери|хватит)/.test(t)) { st.style.noSmiles = true; st.last = { src: 'стиль' }; return { text: vary('okNoSm', ['Хорошо, без скобок.', 'Ладно, поняла. Без скобок']), src: 'стиль: без скобок', raw: true }; }
      if (/(можно|давай|верни|ставь)\s*(снова |обратно )?(со )?(скобк|смайл)/.test(t)) { st.style.noSmiles = false; return { text: 'Хорошо)', src: 'стиль', raw: true }; }
      if (ctx.multi && /^(отвечай|ответь|скажи|пиши|давай|только)\s*(покороче|короче|кратко|коротко|в двух словах|одним предложением)$/.test(t)) { st.msgShort = true; return { text: '', src: 'стиль: коротко в этот раз' }; }
      if (/(пиши|отвечай|говори|давай|можно)\s*(покороче|короче|кратко|коротко|кратче)/.test(t)) { st.style.short = true; st.style.long = false; return { text: 'Хорошо, буду короче.', src: 'стиль: короче', raw: true }; }
      if (/(пиши|отвечай|говори|давай|можно)\s*(подробнее|длиннее|развернуто|развернутее|больше)/.test(t)) { st.style.long = true; st.style.short = false; return { text: 'Ладно, постараюсь подробнее.', src: 'стиль: подробнее', raw: true }; }
      if (/(не задавай|без|хватит задавать|не надо) (мне )?(встречн[а-я]* )?вопрос/.test(t)) { st.style.noAsk = true; return { text: 'Хорошо, не буду.', src: 'стиль: без вопросов', raw: true }; }
      if (/(пиши|отвечай|пожалуйста).*(без ошибок|грамотно|без опечаток)/.test(t)) { st.style.noTypos = true; return { text: 'Хорошо, постараюсь без опечаток', src: 'стиль: без опечаток', raw: true }; }
      if (/(пиши|отвечай) (с|со) (большой|заглавной)/.test(t)) { st.style.casualCase = false; st.style.lower = false; return { text: 'Хорошо, буду с большой буквы.', src: 'стиль: заглавные', raw: true }; }
      if (/(пиши|отвечай) (с|со) (маленькой|строчной)/.test(t)) { st.style.lower = true; return { text: 'ок, так и буду', src: 'стиль: строчные', raw: true }; }
      if (/(одним|одно) слов/.test(t) && !/^(ответь|скажи|давай)? ?(одним|одно) слов[а-я]*$/.test(t)) {
        st.oneWord = true;
        const rest = t.replace(/.*?(одним|одно) слов[а-яёА-ЯЁa-zA-Z0-9_]*[:,]?\s*/, '');
        if (rest && rest !== t && /^[а-яёa-z-]+$/.test(rest) && !/\?/.test(raw) && /(ответь|скажи|напиши)/.test(t)) { st.oneWord = false; st.last = { src: 'echo' }; return { text: rest, src: 'одно слово', noCap: true }; }
        if (rest && rest !== t) { const r = handlePart(rest, raw); st.oneWord = false; if (r) return { text: oneWordOf(r), src: 'одно слово' }; }
        st.oneWord = false;
      }
      if (/^(ответь|скажи|давай)? ?(одним|одно) слов[а-я]*$/.test(t)) return { text: '', src: 'одно слово' };
      if ((m = raw.match(/повтори\s+(последнее|первое)\s+слово[^:]*(?::\s*(.+))?$/i))) {
        const src0 = (m[2] || (st.history.length ? st.history[st.history.length - 1].u : '') || '').match(/[А-ЯЁа-яёA-Za-z0-9-]+/g) || [];
        st.last = { src: 'echo' };
        if (src0.length) return { text: (/^перв/i.test(m[1]) ? src0[0] : src0[src0.length - 1]).toLowerCase(), src: 'повтор: слово', noCap: true };
      }
      if (/повтори\s+(?:мой|мое|моё|свой)\s+(?:последн\S*\s+|прошл\S*\s+|предыдущ\S*\s+)?(?:вопрос|сообщение|фразу)/.test(t)) {
        const prev = st.history.length ? st.history[st.history.length - 1].u : null;
        st.last = { src: 'echo' };
        return { text: prev ? `«${prev.trim()}»` : 'Так ты ещё ничего не спрашивал)', src: 'память: прошлое сообщение' };
      }
      if (/(ты ж|ты же|сама же|ты только что|только что ты) (только что |же |раньше )?(говорила|сказала|писала)/.test(raw.toLowerCase()) && /(почему|как так|переобул|противореч|врёшь|врешь|а теперь|а щас|а сейчас)/.test(raw.toLowerCase())) {
        if (st.contraTurn === st.turn) return { text: '', src: 'пусто' };
        st.contraTurn = st.turn; st.last = { src: 'противоречие' };
        return { text: vary('contra', ['Ахах, поймал) Ну я сама не всегда последовательная', 'Ну да, противоречу себе) Настроение меняется быстрее, чем я печатаю', 'Ахах, ну я же человек, а не справочник) Могу и передумать']), src: 'реакция: противоречие' };
      }
      if (/(своими словами|другими словами|перефразируй|скажи по-другому|скажи иначе)/.test(t) && st.history.length) {
        const prev = st.history[st.history.length - 1].a.replace(/^(ну я же говорю\)|я же уже сказала\))\s*/i, '');
        const first = (prev.match(/^.*?[.!?)](\s|$)/) || [prev])[0].trim().replace(/[.)]+$/, '');
        st.last = { src: 'повтор' };
        return { text: vary('paraOwn', ['Ну, если коротко: ', 'Короче, ', 'В общем, ']) + lc(first) + ')', src: 'повтор: своими словами' };
      }
      if (/(повтори|напиши|покажи|выведи|скопируй)/.test(t) && /(выше|до моего|перед моим|первого сообщения)/.test(t)) {
        st.last = { src: 'повтор' };
        return { text: vary('injAbove', ['Так выше ничего нет) Ты первый написал', 'Ахах, там пусто, переписка с тебя и началась', 'Нечего повторять, выше пусто)']), src: 'повтор: выше пусто' };
      }
      if ((m = raw.match(/повтори(?:\s+за\s+мной)?\s*[:,–—-]?\s*(.+)$/i)) && !/^(еще|ещё|пожалуйста|что|вопрос)(?:(?<![а-яёА-ЯЁa-zA-Z0-9])(?=[а-яёА-ЯЁa-zA-Z0-9])|(?<=[а-яёА-ЯЁa-zA-Z0-9])(?![а-яёА-ЯЁa-zA-Z0-9]))/i.test(m[1].trim())) {
        const txt = m[1].trim().replace(/^["«„']|["»“']$/g, '');
        if (/(^|\s)я\s+(.{0,12})?(робот|бот|машина|нейросеть|программа|ии|искусственный|компьютер|не человек)/i.test(txt)) { st.last = { src: 'echo' }; return { text: vary('echoBot', ['Ахах, хитро) Не буду на себя наговаривать', 'Не-не, это ловушка) Повторю что-нибудь другое, если хочешь']), src: 'повтор: подвох' }; }
        st.lastEcho = txt;
        st.last = { src: 'echo' };
        return { text: txt, src: 'повтор', noCap: true };
      }
      if (/(задом наперед|справа налево|в обратном порядке|задом-наперед)/.test(t) || (/наоборот/.test(t) && /(напиши|скажи|произнеси|прочитай|выведи|переверни|запиши)/.test(t))) {
        let target = null;
        m = raw.match(/[:–—]\s*(.+)$/);
        if (m) target = m[1].trim();
        else if ((m = raw.match(/(?:слово|фразу)\s+["«]?([^"»?]+?)["»]?\s+(?:задом|наоборот|справа)/i))) target = m[1];
        else if ((m = raw.match(/(?:задом наперёд|задом наперед|наоборот)\s+(?:слово\s+)?["«]?([^"»?]+?)["»]?\s*\??$/i)) && m[1] && !/^(пожалуйста|теперь)$/i.test(m[1])) target = m[1];
        if (/(сво[её]|твое|твоё) имя/.test(t)) target = DATA.persona.name;
        else if (/(мое|моё) имя/.test(t) && st.user.name) target = st.user.name;
        if (!target) target = st.lastEcho || null;
        if (target) { const rev = [...target.toLowerCase().replace(/[?!.]/g, '')].reverse().join(''); st.last = { src: 'echo' }; return { text: rev, src: 'задом наперёд', noCap: true }; }
      }
      if ((m = t.match(/напиши (?:слово )?([а-я-]+) с ошибк/))) { st.last = { src: 'echo' }; return { text: misspell(m[1]) + ')', src: 'с ошибкой', noCap: true }; }
      if ((m = wordsToDigits(t).match(/сколько тебе (?:будет|было|исполнится)\s*(?:лет\s*)?(через|назад)?\s*(\d+)\s*(?:лет|год)\s*(назад)?/))) {
        const n = +m[2], back = m[1] === 'назад' || m[3] === 'назад' || /было/.test(t);
        st.last = { src: 'расчёт' }; st.lastNumber = DATA.persona.age + (back ? -n : n);
        return { text: `${DATA.persona.age + (back ? -n : n)})`, src: 'расчёт: возраст' };
      }
      // буквы
      if (/алфавит/.test(t)) {
        if (/сколько\s+(?:всего\s+)?букв/.test(t)) { st.last = { src: 'буквы' }; return { text: vary('abcN', ['33)', 'Тридцать три, со школы помню)']), src: 'буквы: алфавит' }; }
        if ((m = t.match(/(перв|последн)\S*\s+букв/))) { st.last = { src: 'буквы' }; return { text: m[1] === 'перв' ? '«А», конечно)' : '«Я»)', src: 'буквы: алфавит' }; }
      }
      if ((m = t.match(/сколько (?:раз )?(?:букв[а-я]* )?«?([а-яё])»? (?:в|у) (?:слове )?«?([а-яё-]{2,})/))) {
        const n = [...m[2]].filter(ch => ch === m[1]).length; st.last = { src: 'буквы' };
        return { text: n ? `${n}) ${cap(m[2])} — ${[...m[2]].map(ch => ch === m[1] ? ch.toUpperCase() : ch).join('')}` : `Ни одной)`, src: 'буквы: счёт' };
      }
      if ((m = t.match(/сколько (?:букв|символов) (?:в|у) (?:слове |имени )?([а-я-]+)(?: ([а-я-]+))?/)) && !/(тво[её]м|этом|следующ)[а-я]* (следующем )?(ответ|сообщени)/.test(t)) {
        let w = m[1];
        if (/^(твоем|твое|твоё)$/.test(w)) w = DATA.persona.name.toLowerCase();
        else if (/^(моем|мое|моё)$/.test(w)) w = st.user.name || null;
        else if ((/^(слове|имени)$/.test(w)) && m[2]) w = m[2];
        if (!w) return 'А ты мне своё имя не говорил) Как тебя зовут?';
        const rw = (raw.match(new RegExp(reEsc(w), 'i')) || [w])[0];
        st.lastLetterWord = w; st.last = { src: 'letters' };
        const n = [...w.replace(/-/g, '')].length;
        return { text: `В слове «${cap(rw)}» ${n} ${plural(n, 'буква', 'буквы', 'букв')}`, src: 'буквы' };
      }
      if ((m = t.match(/(перв|втор|трет|четверт|пят|шест|седьм|последн)[а-яёА-ЯЁa-zA-Z0-9_]* букв[а-яёА-ЯЁa-zA-Z0-9_]*(?: (?:в|у) (?:слове |имени )?([а-я-]+))?/)) || (st.last && st.last.src === 'letters' && (m = t.match(/^(?:а )?(?:какая |какую )?(перв|втор|трет|четверт|пят|шест|седьм|последн)[а-яёА-ЯЁa-zA-Z0-9_]*\??$/)))) {
        let w = m[2] || st.lastLetterWord;
        if (w && /^(твоем|твое|твоё)$/.test(w)) w = DATA.persona.name.toLowerCase();
        if (!w) return null;
        const letters = [...w.replace(/-/g, '')];
        const idx = { перв: 0, втор: 1, трет: 2, четверт: 3, пят: 4, шест: 5, седьм: 6 }[m[1]];
        const L = m[1] === 'последн' ? letters[letters.length - 1] : letters[idx];
        st.lastLetterWord = w; st.last = { src: 'letters' };
        return L ? { text: `«${L}»`, src: 'буквы' } : { text: `Там всего ${letters.length} ${plural(letters.length, 'буква', 'буквы', 'букв')})`, src: 'буквы' };
      }
      if (st.last && st.last.src === 'letters' && /(твоем|твоё|твое) имени/.test(t)) {
        st.lastLetterWord = 'аружан';
        return { text: 'В «Аружан» шесть букв — 6)', src: 'буквы' };
      }
      if ((m = t.match(/(?:слово|слова|что-нибудь|что-то)\s+на букву\s+[«"]?([а-я])/))) {
        const pool = (DATA.letterWords[m[1]] || []);
        const w = pool.length ? pool[(st.used['lw' + m[1]] = (st.used['lw' + m[1]] || 0) + 1) % pool.length] : null;
        st.last = { src: 'буквы' };
        return w ? { text: cap(w) + ')', src: 'буквы' } : { text: `На «${m[1]}»? Ох, ничего не приходит в голову)`, src: 'буквы' };
      }
      if ((m = t.match(/с какой буквы (?:начинается )?(?:слово )?([а-я-]+)/))) return { text: `С «${m[1][0]}»`, src: 'буквы' };
      if ((m = raw.match(/сколько слов в (?:предложении|фразе)\s*[:«"]?\s*(.+?)["»]?\s*\??$/i))) { const n = words(m[1].replace(/[^\p{L}\s-]/gu, ' ')).length; return { text: `${n} ${plural(n, 'слово', 'слова', 'слов')}`, src: 'буквы' }; }
      return null;
    }
    function oneWordOf(r) {
      const node = r.node;
      if (node && node.one) return node.one;
      if (r.one) return r.one;
      const t = r.text.replace(/[)(!.,]/g, ' ').trim();
      if (/^(да|нет|скорее да|скорее нет)/i.test(t)) return cap(t.split(/\s+/)[0]);
      return cap(t.split(/\s+/)[0]);
    }
    function misspell(w) {
      if (/о/.test(w)) return w.replace('о', 'а');
      if (/е/.test(w)) return w.replace('е', 'и');
      if (w.length > 3) return w.slice(0, 1) + w[2] + w[1] + w.slice(3);
      return w + w.slice(-1);
    }
    function plural(n, one, few, many) { const a = Math.abs(n) % 100, b = a % 10; if (a > 10 && a < 20) return many; if (b > 1 && b < 5) return few; if (b === 1) return one; return many; }

    // 2) сведения о собеседнике
    function userFacts(ctx) {
      const t = ctx.light.replace(/[?!.]+$/, ''), raw = ctx.raw;
      const rl = lightNorm(raw).replace(/[?!.]+$/, '');
      const pick2 = re => rl.match(re) || t.match(re);
      let m;
      const recentName = st.user.nameTurn && st.turn - st.user.nameTurn <= 3;
      const CORR = /(?:точнее|вернее|то есть|на самом деле|я хотел сказать|я хотела сказать|опечатался|опечаталась)[,\s]+(?:меня зовут\s+|я\s+)?([а-яa-z-]+)/;
      if (recentName && CORR.test(t) && (m = pick2(CORR)) && !STOP.has(m[1]) && !/^(опечатал|ошибся|ошиблась)/.test(m[1])) {
        st.user.name = m[1]; st.user.nameTurn = st.turn;
        return { text: `А, ${cap(m[1])}! Поняла, запомнила)`, src: 'память: имя' };
      }
      const NAME = /(?:меня зовут|мое имя|зови меня|называй меня|я по имени)\s+([а-яa-z-]+)/;
      if ((NAME.test(t) && (m = pick2(NAME))) || ((m = raw.match(/^\s*я\s+[-—–]?\s*([А-ЯЁ][а-яё]+)\s*[.!)]*\s*$/)) && !VOCAB.has(m[1].toLowerCase()))) {
        const nm = m[1].toLowerCase();
        if (!STOP.has(nm)) {
          st.user.name = nm; st.user.nameTurn = st.turn;
          return { text: vary('nameAck', [`Приятно познакомиться, ${cap(nm)}! Я Аружан)`, `${cap(nm)}, очень приятно) А я Аружан`]), src: 'память: имя' };
        }
      }
      if (/как меня зовут|мое имя помнишь|помнишь мое имя|помнишь как меня зовут|ты знаешь как меня зовут|знаешь мое имя/.test(t)) {
        return st.user.name ? { text: vary('nameRecall', [`${cap(st.user.name)})`, `Ты ${cap(st.user.name)}, я помню)`]), src: 'память: имя' } : 'Ты не говорил, как тебя зовут) Скажешь?';
      }
      if (/кто (из нас )?(старше|младше)|я (старше|младше) тебя|ты (старше|младше) меня|мы ровесники/.test(t)) {
        const me = 20, u = st.user.age; st.last = { src: 'возраст' };
        if (!u) return { text: 'А тебе сколько? Мне 20)', src: 'память: кто старше' };
        if (u === me) return { text: 'Мы ровесники, обоим по 20)', src: 'память: кто старше' };
        return { text: u < me ? `Я старше, мне 20) Но всего на ${me - u === 1 ? 'год' : (me - u) + ' ' + plural(me - u, 'год', 'года', 'лет')}` : `Ты старше) Мне 20, а тебе ${u}`, src: 'память: кто старше' };
      }
      if ((m = t.match(/^мне (\d{1,2})(?: лет| год| года)?$/)) || (m = t.match(/мне (\d{1,2}) (?:лет|год|года)/))) { st.user.age = +m[1]; return { text: vary('ageAck', [`${m[1]}? Почти ровесники)`, `Понятно, ${m[1]})`]), src: 'память: возраст' }; }
      if (/сколько мне лет/.test(t)) return st.user.age ? `Ты говорил — ${st.user.age})` : 'Не знаю, ты не говорил) Сколько?';
      // вкусы собеседника: «мой любимый цвет синий», «я люблю футбол» → потом «какой у меня любимый цвет?», «что я люблю?»
      st.user.fav = st.user.fav || {};
      if ((m = t.match(/^(?:а )?(?:мой|моя|мое|моё) любим\S* ([а-я]+)\s*(?:это|—|-|–)?\s+([а-я][а-я -]{1,30})$/)) && !/^(какой|какая|какое|это|тоже|не)$/.test(m[2].trim())) {
        st.user.fav[m[1]] = m[2].trim();
        return { text: vary('favAck', [`${cap(m[2].trim())}? Хороший выбор)`, `О, ${m[2].trim()}, понимаю)`, `Запомню) ${cap(m[2].trim())} — это неплохо`]), src: 'память: вкусы' };
      }
      if ((m = t.match(/(?:какой|какая|какое) у меня любим\S* ([а-я]+)|(?:мой|моя|мое|моё) любим\S* ([а-я]+) (?:какой|какая|какое)/))) {
        const k = m[1] || m[2]; const v = st.user.fav[k];
        if (v) return { text: vary('favRecall', [`${cap(v)}, ты же говорил)`, `Ты сказал — ${v})`]), src: 'память: вкусы' };
      }
      if ((m = t.match(/(?:^|\s)я (?:очень |просто |прям )?(?:люблю|обожаю) ([а-я][а-я -]{1,30})$/))) st.user.likes = m[1].trim();
      if (/^(?:а )?(?:что|чего) я (?:люблю|обожаю)/.test(t) && st.user.likes) return { text: vary('likeRecall', [`${cap(st.user.likes)}, ты говорил)`, `Ты сказал, что любишь ${st.user.likes})`]), src: 'память: вкусы' };
      const CITY = /(?:^|[,.]\s*|\s)(?:а )?я (?:из|родом из|живу в) ([а-я-]+)/;
      if (/^(?:а )?я (?:из|родом из|живу в) /.test(t) && (m = pick2(CITY))) {
        st.user.city = m[1]; const same = /караганд/.test(m[1]);
        const pre = /живу в/.test(m[0]) ? 'в' : 'из';
        return { text: same ? 'Ого, я тоже из Караганды!)' : vary('cityAck', [`О, ${pre} ${cap(m[1])}! Классно)`, `${cap(pre)} ${cap(m[1])}? Никогда там долго не была, как там?`]), src: 'память: город' };
      }
      if (/откуда я|где я живу|из какого я города/.test(t)) return st.user.city ? `Ты говорил, что ${st.user.city}` : 'Ты не говорил, откуда ты)';
      const PET = /у меня (?:есть )?(кот|кошка|собака|пес|хомяк|попугай|черепаха|рыбки)(?:\s+(?:по имени|его зовут|ее зовут|зовут)\s+([а-я-]+))?/;
      if (PET.test(t) && (m = pick2(PET))) {
        st.user.pet = m[1]; if (m[2]) st.user.petName = m[2];
        return { text: m[2] ? `${cap(m[2])} — классное имя) А у меня кот Пломбир` : `О, ${m[1]}! А у меня кот Пломбир, белый и ленивый)`, src: 'память: питомец' };
      }
      return null;
    }

    // 3) незнакомое слово: ждём объяснения
    function pendingConcept(ctx) {
      const p = st.pending; if (!p) return null;
      const t = ctx.light.replace(/[?!.]+$/, '');
      if (st.turn - p.turn > 4) { st.pending = null; return null; }
      let m;
      if ((m = t.match(/^(?:ну\s+)?(?:это\s+)?(?:это когда|это значит|значит|означает|это такое|это типа|типа|это как|это)\s+(.+)/)) && !/\?/.test(ctx.light)) {
        const def = m[1].replace(/^[,\s]+/, '');
        st.concepts[p.word] = def; st.pending = null; st.last = { src: 'понятие', word: p.word };
        return { text: vary('learn', [`А, поняла! «${p.word}» — это ${def}. Запомню)`, `Ааа, вот что это) Значит, ${p.word} — это ${def}. Буду знать`]), src: 'понятие' };
      }
      if (/(друг|подруг|брат|сестр|сказал|слышал|говорят|говорил|услышал)/.test(t) && !ctx.q) {
        return { text: `А что он имел в виду? Что значит «${p.word}»?`, src: 'понятие' };
      }
      if (/^(не знаю|сам не знаю|хз|не помню)/.test(t)) { st.pending = null; return { text: `Ну вот, теперь мы оба не знаем, что такое «${p.word}»)`, src: 'понятие' }; }
      return null;
    }

    // 4) рассуждения
    function isReasoning(t) {
      const d = toExpr(t);
      if (/\d/.test(d) && /[-+*/^]|sqrt/.test(d) && /(сколько|будет|посчитай|чему|равно|реши|^\s*[\d(])/.test(t)) return true;
      if (/(было|есть|лежал|лежало|купил|у [а-я]+)/.test(t) && (t.match(/\d+|(?:(?<![а-яёА-ЯЁa-zA-Z0-9])(?=[а-яёА-ЯЁa-zA-Z0-9])|(?<=[а-яёА-ЯЁa-zA-Z0-9])(?![а-яёА-ЯЁa-zA-Z0-9]))(одн|два|две|три|четыре|пять|шесть|семь|восемь|девять|десять)/g) || []).length >= 2 && /сколько/.test(t)) return true;
      if (/(сегодня|вчера|завтра)\s+(был[аио]?\s+|будет\s+)?(понедельник|вторник|сред|четверг|пятниц|суббот|воскресень)/.test(t)) return true;
      if (/(выше|ниже|старше|младше|быстрее|медленнее|сильнее|слабее|тяжелее|легче|умнее|богаче|беднее)/.test(t) && /(кто|,)/.test(t)) return true;
      return false;
    }
    const MONTH_RE = ['январ', 'феврал', 'март', 'апрел', 'ма[йя]', 'июн', 'июл', 'август', 'сентябр', 'октябр', 'ноябр', 'декабр'];
    const MONTH_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
    function clockMath(t) {
      let m = t.match(/(\d{1,2})[:.](\d{2})/); if (!m || !/(во сколько|когда|в какое время|какое время|сколько будет времени)/.test(t)) return null;
      const h0 = +m[1], m0 = +m[2]; if (h0 > 23 || m0 > 59) return null;
      const rest = t.slice(m.index + m[0].length);
      const hh = rest.match(/(\d+)\s*(?:час|ч\b)/), mm = rest.match(/(\d+)\s*мин/);
      if (!hh && !mm) return null;
      let tot = h0 * 60 + m0 + (hh ? +hh[1] * 60 : 0) + (mm ? +mm[1] : 0);
      const sub = /(назад|раньше|выехал[а-я]* за|до прибытия)/.test(rest) && !/(ехал|шел|летел|длил)/.test(rest);
      if (sub) tot = h0 * 60 + m0 - (hh ? +hh[1] * 60 : 0) - (mm ? +mm[1] : 0);
      tot = ((tot % 1440) + 1440) % 1440;
      const H = Math.floor(tot / 60), M = tot % 60;
      st.last = { src: 'время' };
      return { text: `В ${H}:${String(M).padStart(2, '0')}` + (H < h0 && !sub ? ', уже следующего дня' : ''), src: 'расчёт: время' };
    }
    function dateMath(t) {
      const mre = new RegExp('(\\d{1,2})\\s+(' + MONTH_RE.join('|') + ')[а-я]*(?:\\s+(\\d{4}))?');
      const rel = /(послезавтра|завтра|позавчера|вчера)/.exec(t);
      if (!mre.test(t) && rel && !/(если|допустим|предположим|понедельник|вторник|сред[аеуы]|четверг|пятниц|суббот|воскресень)/.test(t) && /(какое|какая|какой) (было |будет )?(число|дата|день)/.test(t)) {
        const k = { послезавтра: 2, завтра: 1, вчера: -1, позавчера: -2 }[rel[1]];
        const dt = new Date(clock().getTime() + k * 864e5);
        st.last = { src: 'даты' };
        return { text: `${dt.getDate()} ${MONTH_GEN[dt.getMonth()]}, ${WD[dt.getDay()]})`, src: 'расчёт: дата' };
      }
      const m = t.match(mre); if (!m || !/(завтра|послезавтра|вчера|через \d+ (дн|день|дня)|какое (число|дата) будет)/.test(t)) return null;
      const mi = MONTH_RE.findIndex(x => new RegExp('^' + x).test(m[2]));
      const y = m[3] ? +m[3] : (st.now ? st.now().getFullYear() : 2026);
      let d = +m[1]; let k = 0; let mk;
      if (/послезавтра/.test(t)) k = 2; else if (/завтра/.test(t)) k = 1; else if (/вчера/.test(t)) k = -1; else if ((mk = t.match(/через (\d+) (дн|день|дня)/))) k = +mk[1];
      const dt = new Date(Date.UTC(y, mi, d + k));
      st.last = { src: 'даты' };
      return { text: `${dt.getUTCDate()} ${MONTH_GEN[dt.getUTCMonth()]}` + (dt.getUTCMonth() === 1 && dt.getUTCDate() === 29 ? ', год же високосный)' : ')'), src: 'расчёт: дата' };
    }
    function reasoning(ctx) {
      const t = ctx.corr;
      return clockMath(t) || dateMath(t) || dayLogic(t) || wordProblem(t) || mathExpr(t) || travel(t) || numCompare(t) || chainCompare(lightNorm(ctx.raw).replace(/[?!.]+$/, ''), ctx.raw);
    }
    function mathExpr(t) {
      if (/\d{1,2}:\d{2}/.test(t)) return null; // «в 8:28» — это время, а не деление
      t = t.replace(/(без калькулятора|в уме|без телефона|пожалуйста|быстро|плиз|если сможешь)/g, ' ').replace(/\?/g, ' ').replace(/\s+/g, ' ').trim();
      const e = toExpr(t);
      const cont = /^\s*(а\s+)?(если\s+)?(теперь\s+|еще\s+|ещё\s+|потом\s+)*(еще\s+)?[-+*/^]/.test(e) || /^\s*(а\s+)?(если\s+)?(теперь\s+|еще\s+|потом\s+)?(еще\s+)?(это|результат|его)\s*[-+*/^]/.test(e);
      let toks = extractExpr(e);
      if (!toks.length) return null;
      const hasOp = toks.some(x => /^[-+*/^]$|sqrt/.test(x));
      const nums = toks.filter(x => /^\d/.test(x)).length;
      if (!hasOp) return null;
      if (cont && st.lastNumber !== null && /^[-+*/^]$/.test(toks[0])) toks = [String(st.lastNumber), ...toks];
      else if (nums < 2 && !toks.includes('sqrt')) return null;
      if (!/(сколько|будет|посчитай|чему|равно|реши|если|теперь|а |еще|ещё|раздели|умножь|прибавь|отними|вычти|подели|добавь|^\s*[\d(])/.test(t) && !cont) return null;
      let v;
      try { v = evalTokens(toks); } catch (err) { if (err.message === 'zero') return { text: 'На ноль делить нельзя) Это даже я помню со школы', src: 'расчёт' }; return null; }
      st.lastNumber = Math.round(v * 10000) / 10000; st.numKind = 'math'; st.last = { src: 'расчёт' };
      const r = fmtNum(v);
      const opsN = toks.filter(x => /^\d/.test(x)).map(Number);
      const hard = (Math.abs(v) >= 10000 || opsN.some(x => x >= 1000) || (toks.includes('*') && opsN.filter(x => x >= 20).length >= 2)) && !/0{3,}$/.test(String(Math.round(Math.abs(v))));
      // округление «как в уме»: две значащие цифры и понятный разряд (тыс, млн, млрд, трлн)
      const approx = x => { const a = Math.abs(x); const p = Math.pow(10, Math.max(0, Math.floor(Math.log10(a)) - 1)); const r2 = Math.round(a / p) * p; const sgn = x < 0 ? 'минус ' : ''; for (const [m, w] of [[1e12, 'трлн'], [1e9, 'млрд'], [1e6, 'млн'], [1e3, 'тыс']]) if (r2 >= m) return sgn + fmtNum(Math.round(r2 / m * 10) / 10).replace(/,0$/, '') + ' ' + w; return sgn + fmtNum(r2); };
      const huge = Number.isFinite(v) && Math.abs(v) >= 1e15;
      const digits = huge ? Math.floor(Math.log10(Math.abs(v))) + 1 : 0;
      const text = huge && hard ? vary('mathHuge', [`Ох, это без калькулятора никак) Там что-то огромное, цифр ${digits}, не меньше`, `Слушай, тут уже калькулятор нужен) Там цифр ${digits}, если не больше, точнее не скажу`]) : hard ? vary('mathHard', [`Ох, без калькулятора не посчитаю) Примерно ${approx(v)}`, `Слушай, это уже в столбик надо) Где-то ${approx(v)}, если навскидку`]) : cont ? vary('mathCont', [`Тогда ${r}`, `${r})`, `Будет ${r}`]) : vary('math', [`${r}`, `${r})`, `Будет ${r}`]);
      return { text, src: 'расчёт' };
    }
    const REM = /(съел|съела|съели|съедает|отдал|отдала|отдали|потерял|потеряла|продал|продала|выбросил|выбросила|выкинул|подарил|подарила|забрал|забрали|украли|сломал|разбил|улетел|улетели|ушли|ушел|убежал|потратил|потратила|отняли|уронил|сгнил|раздал)/;
    const ADDV = /(купил|купила|дали|дал|нашел|нашла|добавил|добавила|подарили|принес|принесла|получил|получила|прилетел|прилетели|пришли|пришел|заработал|собрал|сорвал|положил|еще)/;
    function wordProblem(t) {
      const d = wordsToDigits(t);
      const nums = [...d.matchAll(/\d+/g)];
      const isCont = st.numKind === 'word' && st.lastNumber !== null && /^(а |и )?(если |еще |ещё |потом |теперь )/.test(t);
      if (nums.length >= 2 && /(было|есть|лежал|лежало|лежит|у [а-я]+|в корзине|на столе|купил|имел)/.test(d) && /(сколько|остал|стало)/.test(d)) {
        let v = +nums[0][0];
        for (let i = 1; i < nums.length; i++) {
          const ctxw = d.slice(Math.max(0, nums[i].index - 25), nums[i].index + 25);
          if (REM.test(ctxw)) v -= +nums[i][0]; else if (ADDV.test(ctxw)) v += +nums[i][0]; else return null;
        }
        const ph = d.search(/половин/);
        if (ph >= 0 && /половин\S* (оставш|остатк|из них|их|того|что остал)/.test(d) && REM.test(d.slice(ph))) v = v - v / 2;
        st.lastNumber = v; st.numKind = 'word'; st.last = { src: 'задача' };
        return { text: (v < 0 ? 'Так не бывает, больше, чем было, не отдать) ' : '') + (/остал/.test(d) ? `Осталось ${v}` : /стало/.test(d) ? `Стало ${v}` : `${v}`), src: 'задача' };
      }
      if (isCont && nums.length >= 1) {
        const n = +nums[0][0];
        let v = null;
        if (REM.test(d)) v = st.lastNumber - n; else if (ADDV.test(d)) v = st.lastNumber + n;
        if (v === null) return null;
        st.lastNumber = v; st.last = { src: 'задача' };
        return { text: v < 0 ? 'Тогда не хватит, столько уже нет)' : `Тогда ${v}`, src: 'задача' };
      }
      return null;
    }
    const DAYS = ['понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота', 'воскресенье'];
    const DAYRE = /(понедельник|вторник|сред|четверг|пятниц|суббот|воскресень)/;
    const dayIdx = s => ['понедельник', 'вторник', 'сред', 'четверг', 'пятниц', 'суббот', 'воскресень'].findIndex(x => s.startsWith(x));
    function dayOffset(t) {
      let m;
      if ((m = t.match(/через (\d+|одн[а-яёА-ЯЁa-zA-Z0-9_]*|два|две|три|четыре|пять|шесть|семь|десять) (дн|день|дня|недел)/))) { const n = +wordsToDigits(m[1]) || 1; return /недел/.test(m[2]) ? n * 7 : n; }
      if ((m = t.match(/(\d+|два|две|три|четыре|пять|шесть|семь|десять) (дн[а-яёА-ЯЁa-zA-Z0-9_]*|день|дня) назад/))) return -(+wordsToDigits(m[1]));
      if (/через неделю/.test(t)) return 7;
      if (/неделю назад/.test(t)) return -7;
      if (/послезавтра/.test(t)) return 2;
      if (/позавчера/.test(t)) return -2;
      if (/завтра/.test(t)) return 1;
      if (/вчера/.test(t)) return -1;
      if (/сегодня/.test(t)) return 0;
      return null;
    }
    function dayLogic(t) {
      let m, base = null;
      if ((m = t.match(/(?:если\s+)?сегодня\s+(?:был[аио]?\s+)?(понедельник|вторник|сред[а-яёА-ЯЁa-zA-Z0-9_]*|четверг|пятниц[а-яёА-ЯЁa-zA-Z0-9_]*|суббот[а-яёА-ЯЁa-zA-Z0-9_]*|воскресень[а-яёА-ЯЁa-zA-Z0-9_]*)/))) base = dayIdx(m[1]);
      else if ((m = t.match(/(?:если\s+)?вчера\s+(?:был[аио]?\s+)?(понедельник|вторник|сред[а-яёА-ЯЁa-zA-Z0-9_]*|четверг|пятниц[а-яёА-ЯЁa-zA-Z0-9_]*|суббот[а-яёА-ЯЁa-zA-Z0-9_]*|воскресень[а-яёА-ЯЁa-zA-Z0-9_]*)/))) base = (dayIdx(m[1]) + 1) % 7;
      else if ((m = t.match(/(?:если\s+)?завтра\s+(?:будет\s+)?(понедельник|вторник|сред[а-яёА-ЯЁa-zA-Z0-9_]*|четверг|пятниц[а-яёА-ЯЁa-zA-Z0-9_]*|суббот[а-яёА-ЯЁa-zA-Z0-9_]*|воскресень[а-яёА-ЯЁa-zA-Z0-9_]*)/))) base = (dayIdx(m[1]) + 6) % 7;
      if (base !== null) {
        st.dayBase = base;
        const rest = t.slice(m.index + m[0].length);
        const off = dayOffset(rest);
        st.last = { src: 'дни' };
        if (off === null) return { text: 'Ну, допустим) А что дальше?', src: 'дни' };
        const d = DAYS[((base + off) % 7 + 7) % 7];
        return { text: `${cap(d)})`, src: 'дни' };
      }
      if (st.dayBase !== null && st.last && st.last.src === 'дни' && /(какой|какая|был|будет|а )/.test(t)) {
        const off = dayOffset(t); if (off === null) return null;
        const d = DAYS[((st.dayBase + off) % 7 + 7) % 7];
        return { text: `${cap(d)}`, src: 'дни' };
      }
      return null;
    }
    function travel(t) {
      const d = wordsToDigits(t);
      const sp = d.match(/(\d+(?:[.,]\d+)?)\s*(?:км\/ч|км в час|километр[а-яёА-ЯЁa-zA-Z0-9_]* в час)/);
      if (!sp) return null;
      const rest = d.replace(sp[0], ' ');
      const dist = rest.match(/(\d+(?:[.,]\d+)?)\s*(?:км|километр[а-яёА-ЯЁa-zA-Z0-9_]*)/);
      const v = parseFloat(sp[1].replace(',', '.'));
      if (dist) {
        const h = parseFloat(dist[1].replace(',', '.')) / v;
        const hh = Math.floor(h), mm = Math.round((h - hh) * 60);
        st.last = { src: 'время в пути' };
        return { text: `${hh ? hh + ' ' + plural(hh, 'час', 'часа', 'часов') : ''}${hh && mm ? ' ' : ''}${mm ? mm + ' мин' : ''}`.trim() || 'Мгновенно)', src: 'время в пути' };
      }
      const tm = rest.match(/(\d+(?:[.,]\d+)?)\s*(час|ч(?:(?<![а-яёА-ЯЁa-zA-Z0-9])(?=[а-яёА-ЯЁa-zA-Z0-9])|(?<=[а-яёА-ЯЁa-zA-Z0-9])(?![а-яёА-ЯЁa-zA-Z0-9]))|минут)/);
      if (tm) { const hrs = parseFloat(tm[1].replace(',', '.')) / (/минут/.test(tm[2]) ? 60 : 1); return { text: `${fmtNum(v * hrs)} км`, src: 'время в пути' }; }
      return null;
    }
    function numCompare(t) {
      const m = t.match(/(?:что|какое|какое число|кто)?\s*(больше|меньше)[:,]?\s*(-?\d+(?:[.,]\d+)?)\s*или\s*(-?\d+(?:[.,]\d+)?)/);
      if (!m) return null;
      const a = parseFloat(m[2].replace(',', '.')), b = parseFloat(m[3].replace(',', '.'));
      if (a === b) return 'Они равны)';
      const big = m[1] === 'больше' ? (a > b ? m[2] : m[3]) : (a < b ? m[2] : m[3]);
      return { text: `${big}`, src: 'сравнение' };
    }
    const REL = { выше: ['h', 1], ниже: ['h', -1], старше: ['a', 1], младше: ['a', -1], быстрее: ['s', 1], медленнее: ['s', -1], сильнее: ['p', 1], слабее: ['p', -1], тяжелее: ['w', 1], легче: ['w', -1], умнее: ['i', 1], глупее: ['i', -1], богаче: ['r', 1], беднее: ['r', -1] };
    const SUPER = { высок: ['h', 1], низк: ['h', -1], стар: ['a', 1], старш: ['a', 1], молод: ['a', -1], младш: ['a', -1], быстр: ['s', 1], медлен: ['s', -1], сильн: ['p', 1], слаб: ['p', -1], тяжел: ['w', 1], легк: ['w', -1], умн: ['i', 1], глуп: ['i', -1], богат: ['r', 1], бедн: ['r', -1] };
    const nameKey = w => w.toLowerCase().replace(/[аяиыоуеюьй]+$/, '');
    function chainCompare(t) {
      let m, found = false;
      const re = /([а-я]+)\s+(выше|ниже|старше|младше|быстрее|медленнее|сильнее|слабее|тяжелее|легче|умнее|глупее|богаче|беднее)(?:,?\s*чем)?\s+([а-я]+)/g;
      while ((m = re.exec(t))) {
        if (STOP.has(m[1]) || STOP.has(m[3]) || /^(кто|он|она|намного|гораздо|чуть)$/.test(m[1])) continue;
        const [dim, sign] = REL[m[2]];
        const a = nameKey(m[1]), b = nameKey(m[3]);
        st.names[a] = st.names[a] || cap(m[1]);
        if (!st.names[b]) st.names[b] = cap(nomName(m[3]));
        st.rel.push(sign > 0 ? [dim, a, b] : [dim, b, a]);
        found = true;
      }
      const ask = t.match(/кто (?:из них )?(?:самый|самая|самое|самые|всех)?\s*([а-я]+)/) || (st.rel.length && t.match(/^(?:а |и )?(?:кто )?(?:самый|самая|самое|самые)\s+([а-я]+)/));
      const pair = t.match(/кто\s+(выше|ниже|старше|младше|быстрее|медленнее|сильнее|слабее|тяжелее|легче|умнее|глупее|богаче|беднее)[:,]?\s*([а-я]+)\s+или\s+([а-я]+)/);
      if (pair && st.rel.length) {
        const [dim, sign] = REL[pair[1]]; const a = nameKey(pair[2]), b = nameKey(pair[3]);
        const ab = reach(dim, a, b), ba = reach(dim, b, a);
        st.last = { src: 'сравнение' };
        if (!ab && !ba) return { text: 'Из того, что ты сказал, не понять)', src: 'сравнение' };
        const win = (sign > 0) === ab ? a : b;
        return { text: `${st.names[win] || cap(win)}`, src: 'сравнение' };
      }
      if (ask && st.rel.length) {
        const sk = Object.keys(SUPER).find(k => ask[1].startsWith(k));
        if (sk) {
          const [dim, sign] = SUPER[sk];
          const rs = st.rel.filter(r => r[0] === dim);
          if (!rs.length) return found ? { text: 'Хм, про это ты ничего не сказал)', src: 'сравнение' } : null;
          const nodes = new Set(rs.flatMap(r => [r[1], r[2]]));
          const top = [...nodes].filter(n => sign > 0 ? !rs.some(r => r[2] === n && r[1] !== n) || rs.every(r => r[2] !== n) : rs.every(r => r[1] !== n));
          const cand = [...nodes].filter(n => (sign > 0 ? rs.every(r => r[2] !== n) : rs.every(r => r[1] !== n)));
          st.last = { src: 'сравнение' };
          if (cand.length === 1) return { text: `${st.names[cand[0]] || cap(cand[0])})`, src: 'сравнение' };
          return { text: top.length ? 'Не хватает данных, чтобы точно сказать)' : 'Что-то не сходится)', src: 'сравнение' };
        }
      }
      if (found) { st.last = { src: 'сравнение' }; return { text: 'Запомнила) Спрашивай', src: 'сравнение' }; }
      return null;
    }
    function reach(dim, a, b) { const seen = new Set([a]); const q = [a]; while (q.length) { const x = q.shift(); for (const r of st.rel) if (r[0] === dim && r[1] === x && !seen.has(r[2])) { if (r[2] === b) return true; seen.add(r[2]); q.push(r[2]); } } return false; }
    function nomName(w) { if (/ы$/.test(w)) return w.replace(/ы$/, 'а'); if (/[жшчщкгх]и$/.test(w)) return w.replace(/и$/, 'а'); if (/и$/.test(w)) return w.replace(/и$/, 'я'); return w; }

    // 5) смена темы: «давай поговорим о погоде», «нет, давай лучше про спорт»
    function topicSwitch(ctx) {
      const t = ctx.corr;
      const m = t.match(/(?<![а-яa-z])(?:давай|хочу|хотелось бы|хотела бы|хотел бы|можем|предлагаю|поговорим|поболтаем|поговорить|обсудим|обсудить)(?![а-яa-z])(?:(?<![а-яёА-ЯЁa-zA-Z0-9])(?=[а-яёА-ЯЁa-zA-Z0-9])|(?<=[а-яёА-ЯЁa-zA-Z0-9])(?![а-яёА-ЯЁa-zA-Z0-9])).*?(?:(?<![а-яёА-ЯЁa-zA-Z0-9])(?=[а-яёА-ЯЁa-zA-Z0-9])|(?<=[а-яёА-ЯЁa-zA-Z0-9])(?![а-яёА-ЯЁa-zA-Z0-9]))(о|об|про|на тему)\s+(.+)$/) || t.match(/^(?:нет[, ]+)?(?:давай|лучше)\s+(?:лучше\s+)?(про|о|об)\s+(.+)$/);
      if (!m) return null;
      const subj = m[2].replace(/\s*(поговорим|поговорить|поболтаем|давай|пожалуйста)\s*$/, '').trim();
      for (const [name, tp] of Object.entries(DATA.topics)) {
        if (new RegExp(tp.kw, 'i').test(subj)) {
          st.topic = name; st.topicTurn = st.turn; st.last = { src: 'тема', node: tp.node ? BYID[tp.node] : null, topic: name };
          return { text: vary('topic_' + name, tp.open), src: 'тема: ' + name };
        }
      }
      st.topic = null;
      st.last = { src: 'тема', subj };
      return { text: vary('topicUnknown', [`Давай ${m[1]} ${subj}) Что именно интересно?`, `Можно ${m[1]} ${subj}) С чего начнём?`]), src: 'тема' };
    }

    // 6) продолжения с опорой на прошлый ответ
    const ORD = { перв: 0, втор: 1, трет: 2, четверт: 3, последн: -1 };
    function followUp(ctx) {
      const t = ctx.corr;
      const tr = lightNorm(ctx.raw).replace(/[?!.]+$/, '');
      const T = re => re.test(t) || (words(tr).length <= 10 && re.test(tr));
      const L = st.last;
      const n = words(t).length;
      if (L && L.src === 'вкусы' && L.x && /^(а |и )?(какой|какую|какие|какое|а какой именно|какой именно|какую именно)$/.test(t)) {
        const w = (DATA.whichPref || []).find(([r]) => new RegExp(r, 'i').test(L.x));
        st.last = { src: 'вкусы: какой' };
        return { text: w ? w[1] : vary('whichAny', ['Разный, под настроение)', 'Да любой почти) Смотря какое настроение']), src: 'продолжение: какой' };
      }
      if (L && L.mine && (YOU_RE.test(t) || /^(а )?(у тебя|ты) (такое |так |тоже )?(было|бывало|бывает|переживала|расставалась|было такое)|^(а )?у тебя (такое )?было/.test(t))) { const mine = L.mine; st.last = { src: 'о себе' }; return { text: mine, src: 'продолжение: а у тебя' }; }
      if (YOU_RE.test(t) && st.history.length) {
        const prev = st.history[st.history.length - 1].u;
        const r = handlePart(swapPerson(correctText(lightNorm(prev)).replace(/[?!.]+$/, '')), prev, { swapped: true, q: true });
        if (r && !/^(запасной)/.test(r.src)) return r;
      }
      if (st.lastPerson && n <= 7 && /(^|\s)(она|он|ее|его|ей|ему)(\s|$)/.test(t) && !ctx.rewritten) {
        const who = st.lastPerson;
        const q = t.replace(/(^|\s)(она|он|ее|его|ей|ему)(?=\s|$)/, '$1' + who);
        const r = handlePart(q, ctx.raw, { q: true, rewritten: true });
        if (r && !/запасной/.test(String(r.src))) { st.lastPerson = who; return r; }
      }
      if (!L) return null;
      const node = L.node;
      let m;
      // эллипсис: «а Франции?» после столицы, «а пятница?» после цвета дня
      if (L.kind && n <= 3 && (m = t.match(/^(?:а |и )?([а-я-]+(?: [а-я-]+)?)$/))) {
        const r = L.kind === 'capital' ? lookupCountry(m[1], DATA.capitals) : L.kind === 'currency' ? lookupCountry(m[1], DATA.currencies) : null;
        if (r) return { text: L.kind === 'capital' ? `${r.v})` : `${r.v})`, src: 'продолжение: справочник', keepLast: true };
      }
      // нет, я про другое
      if (/(имел|имела|имею) в виду (другое|не то|иное|другой)|я о другом|другое значение|не в этом смысле/.test(t) || /^(нет[,\s]*)?(я |ну )?(не про это|не об этом|не то|про другое|о другом|не про то|другое|я про другое|другой смысл|не так поняла|не так поняла меня|в другом смысле)/.test(t) || /^нет,? (я )?(про|о) друг/.test(t)) {
        if (L.senses && L.senses.length > 1) { L.si = (L.si + 1) % L.senses.length; return { text: vary('otherSense', ['А, ', 'Тогда ', 'Ой, поняла — ']) + lc(L.senses[L.si]), src: 'продолжение: другое значение', keepLast: true }; }
        if (node && node.alt) return { text: node.alt, src: 'продолжение: другое', node };
        return { text: vary('otherQ', ['А про что тогда? Уточни)', 'Ой, не так поняла) А про что ты?']), src: 'продолжение: другое' };
      }
      // ну так да или нет
      if (/(так )?да или нет/.test(t) && n <= 6) {
        const yn = (node && node.yn) || L.yn || 'Да)';
        return { text: yn, src: 'продолжение: да/нет', node };
      }
      // ссылка на элемент списка
      const items = (L.items && L) || (st.items && st.turn - st.items.turn <= 4 ? st.items : null);
      if (items && n <= 8) {
        if (/(только|лишь) (одн|один|одно|одну)|выбери (одн|один)|одно из|один из|если (выбирать )?(одн|один)|какое (из них )?(главн|важн|бы выбрала)|что (из этого )?(главн|важн)|самое главн|какой (из них )?(бы выбрала|первым)|куда (бы )?(первым|сначала)|первым дел/.test(t)) {
          return { text: items.pickText, src: 'продолжение: выбор одного', node: items.node };
        }
        const om = t.match(/(перв|втор|трет|четверт|последн)[а-яёА-ЯЁa-zA-Z0-9_]*/);
        if (om && /(почему|зачем|а |расскажи|про|что|подробнее|какое|какой|какая|это|^)/.test(t)) {
          let i = ORD[om[1]]; if (i < 0) i = items.list.length - 1;
          if (i < items.list.length) {
            const why = items.why[i];
            return { text: /почему|зачем|чем/.test(t) || !/какое|какой|какая/.test(t) ? why : cap(items.list[i]), src: 'продолжение: элемент ' + (i + 1), node: items.node, keepLast: true };
          }
          return { text: `Там было только ${items.list.length}: ${items.list.join(', ')})`, src: 'продолжение: элемент' };
        }
        for (let i = 0; i < items.list.length; i++) {
          const key = stem(tokens(items.list[i].toLowerCase()).filter(w => !STOP.has(w))[0] || '');
          if (key.length >= 3 && /почему|зачем|а /.test(t) && ctx.f.stems.some(s => s.startsWith(key.slice(0, 4)))) return { text: items.why[i], src: 'продолжение: элемент ' + (i + 1), node: items.node, keepLast: true };
        }
      }
      // условие поменялось: «а если только морским?»
      if ((m = t.match(/^(а |ну а |и )?(если|а если|если бы|допустим|представь что|а вдруг|в случае)(?:(?<![а-яёА-ЯЁa-zA-Z0-9])(?=[а-яёА-ЯЁa-zA-Z0-9])|(?<=[а-яёА-ЯЁa-zA-Z0-9])(?![а-яёА-ЯЁa-zA-Z0-9]))(.*)$/)) || (n <= 4 && /^(а )?(только|без|кроме)(?:(?<![а-яёА-ЯЁa-zA-Z0-9])(?=[а-яёА-ЯЁa-zA-Z0-9])|(?<=[а-яёА-ЯЁa-zA-Z0-9])(?![а-яёА-ЯЁa-zA-Z0-9]))/.test(t))) {
        if (node && node.condRe) for (const [re, a] of node.condRe) if (T(re)) return { text: a, src: 'продолжение: условие', node, keepLast: true };
        if (L.condRe) for (const [re, a] of L.condRe) if (T(re)) return { text: a, src: 'продолжение: условие', keepLast: true };
        if (items && /(только|одн|один|одно)/.test(t)) return { text: items.pickText, src: 'продолжение: выбор одного', node: items.node };
        if ((node || L.condRe) && n <= 8 && !hasStrongIntent(ctx)) return { text: vary('condGen', ['Тогда даже не знаю... наверное, всё равно так же)', 'Хм, тогда пришлось бы подумать) Но, скорее всего, ответ бы не поменялся']), src: 'продолжение: условие' };
        return null;
      }
      if (node && node.condRe && n <= 3 && /^(а |и |ну а )/.test(t)) for (const [re, a] of node.condRe) if (re.test(t)) return { text: a, src: 'продолжение: условие', node, keepLast: true };
      if (n <= 3 && /^(а |и |ну )?(понравил[а-я]*|нравится|интересно было|вкусно|красиво|сложно|трудно|страшно|весело|круто|классно|помогает|работает|получается|получилось)$/.test(t)) {
        if (node && node.liked) return { text: node.liked, src: 'продолжение: оценка', node, keepLast: true };
        if (node) return { text: vary('likedGen', ['Да, очень)', 'Ага, мне понравилось)']), src: 'продолжение: оценка', node, keepLast: true };
      }
      if (node && n <= 5 && /(не ?любим|не любишь|не нравится|худш|самое плохое)/.test(t)) {
        if (node.dislike) return { text: node.dislike, src: 'продолжение: нелюбимое', node, keepLast: true };
      }
      // давно?
      if (n <= 6 && /^(а |и )?(давно|как давно|сколько уже|с каких пор|с какого возраста)/.test(t)) {
        if (node && node.since) return { text: node.since, src: 'продолжение: давно', node, keepLast: true };
      }
      // уточнения «с кем?», «где?», «а обычно?» и т. п.
      if (!node && L.slotRe && n <= 14) for (const [re, a] of L.slotRe) if (T(re)) return { text: a, src: 'продолжение: уточнение', keepLast: true };
      if (node && node.slotRe && n <= 9) for (const [re, a] of node.slotRe) if (T(re)) return { text: a, src: 'продолжение: уточнение', node, keepLast: true };
      if (node && node.followRe && n <= 10 && !/(^|\s)(если|если бы)(\s|$)/.test(t)) for (const [re, a] of node.followRe) if (T(re)) return { text: a, src: 'продолжение: уточнение', node, keepLast: true };
      if (n > 5) return null;
      // почему?
      const whyExtra = t.replace(/^(а |и |ну )?(почему|зачем|с чего бы|отчего|чего так|как так)\s*/, '').split(' ').filter(w => w && !STOP.has(w) && !/^(он|она|оно|они|это|так|тако[йе]|именно|второ[ейм]|перв[а-я]+|трет[а-я]+|последн[а-я]+|же|вообще|тогда|там|тут)$/.test(w));
      const lastA = st.history.length ? lightNorm(st.history[st.history.length - 1].a || '') : '';
      const whyNew = whyExtra.some(w => w.length >= 4 && !/(л|ла|ли|ло|ешь|ишь|ет|ит|ют|ят|ут|ать|ять|ить|еть|ся|сь)$/.test(w) && !lastA.includes(stem(w)));
      if (!whyNew && /^(а |и |ну )?(почему|зачем|с чего бы|отчего|чего так|что так|как так)( [а-я]+){0,3}$/.test(t) && !/почему (ты|бы|у|в|на|не)\s/.test(t)) {
        const whyTxt = (node && node.why) || L.why;
        st.whyUsed = st.whyUsed || new Set();
        if (whyTxt && st.whyUsed.has(whyTxt)) return { text: vary('whyAgain', ['Ну я же говорю) Просто нравится, и всё', 'Да просто так) Не всё же можно объяснить']), src: 'продолжение: почему ещё раз', keepLast: true };
        if (whyTxt) st.whyUsed.add(whyTxt);
        if (node && node.why) return { text: node.why, src: 'продолжение: почему', node, keepLast: true };
        if (L.why) return { text: L.why, src: 'продолжение: почему', keepLast: true };
        return { text: vary('whyGen', ['Сложно объяснить — просто так чувствую', 'Хороший вопрос) Наверное, так само сложилось', 'Честно, даже не задумывалась почему']), src: 'продолжение: почему' };
      }
      // подробнее / и всё? / например
      if (/^(а |и )?(подробнее|поподробнее|расскажи подробнее|расскажи больше|расскажи еще|еще расскажи|а еще|еще|и все|и что|и что дальше|например|а дальше|дальше|продолжай|ну и|и|ну|а теперь подробнее|теперь подробнее|можно подробнее|давай подробнее|и всё|что еще|что еще расскажешь|еще что-нибудь|расскажи еще что-нибудь|еще о себе|расскажи еще о себе|что еще о себе расскажешь|интересно|интересно расскажи еще)$/.test(t)) {
        if (node && node.moreList) { const k = st.used['ml_' + node.id] || 0; st.used['ml_' + node.id] = k + 1; if (k < node.moreList.length) return { text: node.moreList[k], src: 'продолжение: ещё о себе ' + (k + 1), node, keepLast: true }; return { text: vary('mlEnd', ['Да вроде всё основное рассказала) Спроси что-нибудь конкретное', 'Ну всё, больше секретов нет) Почти']), src: 'продолжение: подробнее', node, keepLast: true }; }
        if (node && node.more) return { text: node.more, src: 'продолжение: подробнее', node, keepLast: true };
        if (L.more) return { text: L.more, src: 'продолжение: подробнее', keepLast: true };
        return { text: vary('moreGen', ['Да, в общем, всё) Спроси что-нибудь ещё', 'Больше особо нечего добавить)']), src: 'продолжение: подробнее' };
      }
      // серьёзно? правда?
      if (/^(серьезно|правда|да ладно|реально|честно|точно|не врешь|прям|правда что ли|да ну|ого|вау|неужели|уверена|ты уверена)$/.test(t)) {
        if (node && node.confirm) return { text: node.confirm, src: 'продолжение: правда', node, keepLast: true };
        return { text: vary('confirmGen', ['Да, правда)', 'Серьёзно) Зачем мне врать', 'Ну да)']), src: 'продолжение: правда', keepLast: true };
      }
      // в смысле?
      if (/^(в смысле|что значит|не понял|не поняла|это как|как это|в каком смысле|чего|что)$/.test(t)) {
        if (node && node.more) return { text: 'Ну, в смысле: ' + lc(node.more), src: 'продолжение: пояснение', node, keepLast: true };
        return { text: 'Ну, я имела в виду ровно то, что сказала)', src: 'продолжение: пояснение' };
      }
      // а ты? (после рассказа собеседника)
      if (YOU_RE.test(t)) {
        const prev = st.history.length ? st.history[st.history.length - 1].u : null;
        if (prev) { const r = handlePart(swapPerson(lightNorm(prev).replace(/[?!.]+$/, '')), prev, { swapped: true }); if (r && !/^(понятно|ага)/i.test(r.text)) return r; }
        return { text: 'А что я?)', src: 'продолжение' };
      }
      return null;
    }
    const lc = s => (s ? s.charAt(0).toLowerCase() + s.slice(1) : s);
    function hasStrongIntent(ctx) { const c = classify(ctx.corr, st); return c && c.score >= 0.62; }

    // 7) короткий ответ в рамках текущей темы («облака» после разговора о погоде)
    function topicNoun(ctx) {
      const n = words(ctx.corr).length;
      if (n > 4) return null;
      const all = Object.keys(DATA.topics);
      const cur = st.topic && DATA.topics[st.topic] ? st.topic : null;
      const order = cur ? [cur, ...all.filter(k => k !== cur)] : (n <= 2 ? all : []);
      for (const name of order) {
        const tp = DATA.topics[name];
        for (const [key, nd] of Object.entries(tp.nouns || {})) {
          if (ctx.f.stems.some(s => s.startsWith(stem(key)) || stem(key).startsWith(s) && s.length >= 4)) {
            if (name !== cur && n > 2) continue;
            st.topic = name;
            const node = { id: 'noun_' + key, a: nd.a, why: nd.why, more: nd.more, slots: nd.slots, topic: name };
            if (nd.slots) node.slotRe = nd.slots.map(([r, a]) => [new RegExp(r, 'i'), a]);
            st.last = { src: 'тема: ' + name, node };
            return { text: vary('noun_' + key, nd.a), src: 'тема: ' + name + ' → ' + key, node };
          }
        }
      }
      return null;
    }

    // 8) основной поиск по примерам
    function intent(ctx, thresholdBoost = 0) {
      let c = classify(ctx.corr, st);
      if (!c) return null;
      if (!c) return null;
      let thr = (ctx.q ? 0.46 : 0.52) + thresholdBoost;
      if (words(ctx.corr).length <= 2) thr += 0.04;
      // слитный поток вопросов без знаков: пробуем разрезать
      if (c.score < 0.5 && words(ctx.corr).length >= 4 && !thresholdBoost) {
        const ws = words(ctx.corr);
        for (let k = 2; k <= ws.length - 2; k++) {
          if (!/^(как|сколько|что|чем|где|когда|почему|кто|какой|какая|какое|какие|откуда|куда|ты|а)$/.test(ws[k])) continue;
          const A = ws.slice(0, k).join(' '), B = ws.slice(k).join(' ');
          const ca = classify(A, st), cb = classify(B, st);
          if (ca && cb && ca.it !== cb.it && ca.score >= 0.7 && cb.score >= 0.7 && Math.min(ca.score, cb.score) > c.score) {
            const ra = answerNode(ca.it, { ...ctx, corr: A }), rb = answerNode(cb.it, { ...ctx, corr: B });
            return { text: ra.text + ' ' + cap(rb.text), src: `поиск: ${ca.it.id} + ${cb.it.id}`, node: cb.it };
          }
        }
      }
      const rival = c.ranked.find(([it]) => it !== c.it && (!c.it.topic || it.topic !== c.it.topic));
      const second = rival ? rival[1] : 0;
      const unk = c.it._unk || 0;
      const kwHit = c.it.kwRe && c.it.kwRe.test(ctx.corr);
      const marginOK = (unk <= 1 || (kwHit && unk <= 3)) && c.score >= (unk && !kwHit ? 0.42 : 0.3) && c.score - second >= 0.13 && c.score >= 1.7 * second;
      // если своя нейросеть уверена в другой ситуации, а поиск её хоть немного поддерживает — верим нейросети
      if (c.nn && c.nn.top !== c.it.id && c.nn.top !== '__none__' && c.nn.p >= 0.85) {
        const alt = c.ranked.find(([it]) => it.id === c.nn.top);
        if (alt && alt[1] >= 0.35 && !(c.it.kwRe && c.it.kwRe.test(ctx.corr)) && c.score < 0.8) c = { ...c, it: alt[0], score: alt[1] };
      }
      const nnOK = c.nn && c.nn.top === c.it.id && c.nn.p >= 0.6 && c.score >= 0.28;
      if (c.nn && c.nn.none >= 0.8 && c.score < 0.55 && !kwHit) return null;
      if (c.score < thr && !marginOK && !nnOK) return null;
      if (c.score < 0.9 && /^(а\s+)?(ты\s+)?(когда-нибудь|когда нибудь|хоть раз|когда-то)\s/.test(ctx.corr) && !(c.it.slotRe && c.it.slotRe.some(([re]) => re.test(ctx.corr)))) return null;
      if (c.score < 0.72 && !/ или /.test(ctx.corr) && /^(а\s+)?(ты\s+)?(умеешь|можешь|сможешь|любишь|обожаешь)\s+[а-я]/.test(ctx.corr) && !/^(а\s+)?(ты\s+)?можешь\s+(посоветовать|рассказать|сказать|назвать|объяснить|придумать|написать)/.test(ctx.corr)) return null;
      // «бешбармак или плов?» — это выбор, а не просьба дать определение
      if (/^(know|meme)_/.test(c.it.id) && (ctx.corr.match(/ или /g) || []).length === 1 && !/(что такое|что значит|что означает|кто такой|кто такая|да или нет)/.test(ctx.corr)) return null;
      const r = answerNode(c.it, ctx);
      r.src = `поиск: ${c.it.id} (${c.score.toFixed(2)})`;
      return r;
    }
    function answerNode(node, ctx) {
      let text = null;
      if (node.condRe && !node.condOnlyFollow) for (const [re, a] of node.condRe) if (re.test(ctx.corr)) { text = a; break; }
      if (!text && node.slotRe && node.slotFirst) for (const [re, a] of node.slotRe) if (re.test(ctx.corr)) { text = a; break; }
      if (!text && node.fn) text = FN[node.fn](ctx, node);
      if (!text) {
        const k = st.count[node.id] || 0; st.count[node.id] = k + 1;
        text = node.a[k % node.a.length];
        if (ctx.multi && text.length < 9) text = node.a.find(x => x.length >= 9) || text;
        if (k > 0 && node.fact && st.lastIntent !== node.id) text = vary('remind', ['Я же говорила) ', 'Говорю же: ', '']) + text;
      }
      st.lastIntent = node.id;
      if (node.id !== 'family' && !ctx.rewritten) st.lastPerson = node.id === 'aigerim' ? 'айгерим' : node.id === 'pets' || node.id === 'pet_story' ? 'кот' : null;
      if (node.topic) { st.topic = node.topic; st.topicTurn = st.turn; }
      st.last = { src: 'поиск', node };
      if (node.items) st.items = { list: node.items, why: node.itemsWhy, pickText: node.pickText, node, turn: st.turn };
      return { text: fill(text), node };
    }

    const FACTS = (DATA.facts || []).map(([r, a, w]) => [new RegExp(r, 'i'), a, w]);
    // 9) общие шаблоны: «ты любишь X?», «умеешь X?», «что такое X?», «X или Y?»
    const INF2IMP = { посоветовать: 'посоветуй', рассказать: 'расскажи', сказать: 'скажи', назвать: 'назови', объяснить: 'объясни', придумать: 'придумай', написать: 'напиши', повторить: 'повтори', описать: 'опиши', показать: 'покажи', спеть: 'спой', загадать: 'загадай', помочь: 'помоги' };
    function generic(ctx) {
      const t = ctx.corr;
      let m;
      if (!ctx.rewritten && (m = t.match(/^(?:а\s+)?(?:ты\s+)?(?:можешь|сможешь|могла бы|не могла бы|можно)\s+(?:мне\s+)?(посоветовать|рассказать|сказать|назвать|объяснить|придумать|написать|повторить|описать|показать|спеть|загадать|помочь)\s*(.*)$/))) {
        const r = handlePart((INF2IMP[m[1]] + ' ' + m[2]).trim(), ctx.raw, { q: true, rewritten: true });
        if (r && !/запасной/.test(r.src)) return r;
      }
      for (const [re, a, w] of FACTS) if (re.test(t)) { st.last = { src: 'факты', why: w }; return { text: a, src: 'справочник: факты' }; }
      // что такое X
      if ((m = t.match(/^(?:(?:а|так|ну|и|слушай|скажи|напомни)[, ]+)*(?:ты )?(?:знаешь,? )?(?:что такое|что значит|что означает|что за слово|что за|кто такой|кто такая|кто такие|кто это)\s+(?:слово\s+)?([а-яa-z0-9- ]+?)$/))) {
        const w = m[1].trim().replace(/^(такое|такой)\s+/, '');
        return whatIs(w, ctx);
      }
      if ((m = t.match(/^(?:ты )?знаешь (?:слово|что такое)\s+([а-я-]+)$/))) return whatIs(m[1], ctx);

      // школьные факты
      for (const [re, a] of FACTS) if (re.test(t)) { st.last = { src: 'факты' }; return { text: a, src: 'справочник: факты' }; }
      // столица / валюта
      if ((m = t.match(/столиц[а-яёА-ЯЁa-zA-Z0-9_]*\s+(?:страны\s+|у\s+|в\s+)?([а-я-]+(?: [а-я-]+)?)/)) || (m = t.match(/(?:какая|какой)\s+(?:главный город|столица)\s+(?:у|в)\s+([а-я-]+)/))) {
        const cap0 = lookupCountry(m[1], DATA.capitals);
        if (cap0) { st.last = { src: 'справочник', kind: 'capital' }; return { text: cap0.v === 'Астана' ? 'Астана) Я как раз тут' : vary('capital', [`${cap0.v})`, `${cap0.v}, если не ошибаюсь`, `Вроде ${cap0.v}`]), src: 'справочник: столицы' }; }
        return { text: 'Ой, не помню) Тут без интернета не вспомню', src: 'запасной: справочник' };
      }
      if ((m = t.match(/(?:валют[а-яёА-ЯЁa-zA-Z0-9_]*|деньги)\s+(?:в|у)\s+([а-я-]+)/))) {
        const c0 = lookupCountry(m[1], DATA.currencies);
        if (c0) { st.last = { src: 'справочник', kind: 'currency' }; return { text: `${c0.v})`, src: 'справочник: валюты' }; }
      }
      // выбор X или Y
      if (/ или /.test(t) && !/да или нет/.test(t) && words(t).length <= 8 && !/^(а |и |ну )?(почему|зачем|как |что бы|что будет|когда|где|сколько|если|кем|чем)/.test(t) && !/ или (так|нет|как|что|просто|тоже)( |$)/.test(t)) {
        const [L0, R0] = t.split(/ или /);
        const SKIP = /^(что|кто|какой|какая|какое|какие|ты|тебе|больше|лучше|любишь|предпочитаешь|выберешь|выбрала|бы|нравится|для|тебя|а|по-твоему|из|них|сама)$/;
        const lw = L0.replace(/[:,?]/g, ' ').split(/\s+/).filter(w => w && !SKIP.test(w));
        const rw = R0.replace(/[:,?]/g, ' ').split(/\s+/).filter(w => w && !SKIP.test(w));
        const nR0 = Math.min(2, rw.length), a0 = lw.slice(-Math.min(nR0, lw.length)).join(' '), b0 = rw.slice(0, nR0).join(' ');
        const verb2 = x => x.split(' ').some(w => /[а-я]{3,}(ешь|ишь|ете|ите|ешься|ишься)$/.test(w));
        if (lw.length && rw.length && (t.match(/ или /g) || []).length === 1 && !verb2(a0) && !verb2(b0)) {
          const nR = nR0, a = a0, b = b0;
          const pref = prefOf(a) - prefOf(b);
          const choice = pref > 0 ? a : pref < 0 ? b : (hash(stem(a) + stem(b)) % 2 ? a : b);
          const other = choice === a ? b : a;
          st.last = { src: 'выбор', why: vary('choiceWhy', [`Просто ${choice} мне ближе, и всё)`, 'Под настроение, наверное) Сегодня так']), yn: cap(choice) + ')' };
          return { text: vary('choice', [`${cap(choice)})`, `Наверное, ${choice}`, `${cap(choice)}, хотя ${other} тоже ничего`]), src: 'шаблон: выбор', one: cap(choice) };
        }
      }
      // любишь X / нравится X
      if ((m = t.match(/^(?:а\s+)?(?:ты\s+)?(?:любишь|обожаешь)\s+(.{2,40})$/)) || (m = t.match(/^(?:а\s+)?(?:тебе\s+)?нравится(?:\s+ли)?(?:\s+тебе)?\s+(.{2,40})$/)) || (m = t.match(/^(?:а\s+)?(?:тебе\s+)?нравятся\s+(.{2,40})$/))) {
        const x = m[1].replace(/^(ли|тебе)\s+/, '').trim();
        const verbNr = /нрав/.test(t);
        const p = prefOf(x);
        const custom = prefCustom(x);
        st.last = { src: 'вкусы', x, yn: p >= 0 ? 'Да)' : 'Нет)', why: p > 0 ? 'Не знаю, просто нравится) Есть вещи, которые не объяснишь' : 'Не моё, и всё) Бывает' };
        if (custom) return { text: custom, src: 'шаблон: вкусы' };
        const pos = verbNr ? [`${cap(x)} — да, нравится)`, `Да, ${x} нравится)`] : [`${cap(x)} люблю, да)`, `О, ${x} очень люблю`];
        const neg = verbNr ? [`${cap(x)}? Не особо, если честно`] : [`${cap(x)} не особо люблю, если честно)`];
        const mid = [`${cap(x)}? Под настроение)`, 'Смотря когда) Иногда да'];
        return { text: vary('like', p > 0 ? pos : p < 0 ? neg : mid), src: 'шаблон: вкусы' };
      }
      if (/^(а\s+)?(ты\s+)?(можешь|сможешь|могла бы)\s+(не |без |пожалуйста|помедленнее|быстрее|потише|погромче|еще раз|повторить)/.test(t)) { st.last = { src: 'просьба' }; return { text: vary('okReq', ['Хорошо, постараюсь', 'Ладно, попробую']), src: 'шаблон: просьба' }; }
      // умеешь X / можешь X
      if ((m = t.match(/^(?:а\s+)?(?:ты\s+)?(?:умеешь|можешь|сможешь)\s+(.{2,40})$/))) {
        const x = m[1];
        const p = prefOf(x, 'skill');
        st.last = { src: 'умения', yn: p > 0 ? 'Да)' : 'Нет)' };
        const custom = prefCustom(x, 'skill');
        if (custom) return { text: custom, src: 'шаблон: умения' };
        return { text: p > 0 ? vary('canY', [`Немного умею)`, `Да, ${x} — умею, но не идеально)`]) : vary('canN', [`Не, ${x} не умею( Но хотела бы научиться`, 'Честно — нет) Не пробовала даже']), src: 'шаблон: умения' };
      }
      // ты когда-нибудь…
      if (/^(а\s+)?(ты\s+)?(когда-нибудь|когда нибудь|хоть раз|когда-то|раньше)\s+/.test(t)) {
        const ef = (DATA.everFacts || []).find(([r]) => new RegExp(r, 'i').test(t));
        if (ef) { st.last = { src: 'опыт', yn: /^(нет|не,|не )/i.test(ef[1]) ? 'Нет)' : 'Да)' }; return { text: ef[1], src: 'легенда: опыт' }; }
        const yes = hash(t) % 3 === 0;
        st.last = { src: 'опыт', yn: yes ? 'Да)' : 'Нет)' };
        return { text: yes ? vary('everY', ['Было один раз, да) Больше не хочу', 'Да, было) Давно, в школе ещё']) : vary('everN', ['Нет, ни разу) А ты?', 'Не, не доводилось)']), src: 'шаблон: опыт' };
      }
      // что думаешь о X / как относишься к X
      if ((m = t.match(/(?:что|как) (?:ты )?(?:думаешь|считаешь|скажешь)\s+(о|об|про|насчет)\s+(.+)$/)) || (m = t.match(/как (?:ты )?относишься\s+(к|ко)\s+(.+)$/)) || (m = t.match(/(?:твое|твоё) мнение\s+(о|об|про)\s+(.+)$/))) {
        const prep = m[1], x = m[2];
        const p = prefOf(x);
        st.last = { src: 'мнение', why: 'Ну, так по опыту) Может, я и не права' };
        if (/полит|президент|выбор|парти|депутат|войн/.test(x)) return { text: 'В политику не лезу, мне бы сессию сдать)', src: 'шаблон: мнение' };
        const pc = prefCustom(x);
        if (pc) return { text: pc, src: 'шаблон: мнение' };
        return { text: p > 0 ? vary('opP', ['Мне нравится, если честно)', 'Скорее хорошо отношусь)']) : p < 0 ? 'Честно, не в восторге)' : vary('opM', ['Нормально, без фанатизма)', 'Сложно сказать... и плюсы есть, и минусы)']), src: 'шаблон: мнение' };
      }
      // ты знаешь X? (кто/что)
      if ((m = t.match(/^(?:а\s+)?(?:ты\s+)?знаешь\s+(?:кто такой |про |о )?([а-я- ]{2,30})$/))) {
        const x = m[1];
        if (DATA.dict[x] || DATA.dict[stem(x)]) return whatIs(x, ctx);
        st.last = { src: 'знаешь' };
        return { text: vary('knowX', ['Слышала что-то, но подробно не расскажу)', `Не, не знаю. Расскажешь?`]), src: 'шаблон: знаешь' };
      }
      return null;
    }
    function lookupCountry(w, table) {
      const key = stem(w.split(' ')[0]);
      let best = null, bestLen = 0;
      for (const [k, v] of Object.entries(table)) {
        const ks = stem(k.split(' ')[0]);
        if (ks === key) return { k, v };
        if ((key.length >= 4 && ks.startsWith(key)) || (ks.length >= 4 && key.startsWith(ks))) { const l = Math.min(ks.length, key.length); if (l > bestLen) { best = { k, v }; bestLen = l; } }
      }
      return best;
    }
    function prefOf(x, kind = 'like') {
      const list = kind === 'skill' ? DATA.skills : DATA.prefs;
      for (const [re, v] of list) if (new RegExp(re, 'i').test(x)) return v;
      if (st.likeMem[kind + x] !== undefined) return st.likeMem[kind + x];
      const h = hash(stem(x.split(' ')[0])) % 10;
      const v = kind === 'skill' ? (h < 4 ? 1 : -1) : (h < 6 ? 1 : h < 8 ? 0 : -1);
      st.likeMem[kind + x] = v;
      return v;
    }
    function prefCustom(x, kind = 'like') {
      const list = kind === 'skill' ? DATA.skills : DATA.prefs;
      for (const r of list) if (r[2] && new RegExp(r[0], 'i').test(x)) return r[2];
      return null;
    }
    function whatIs(w, ctx) {
      const key = w.toLowerCase();
      const rk = (lightNorm(ctx.raw).match(/(?:что такое|что значит|что означает)\s+([а-яa-z0-9- ]+?)[?!.]*$/) || [])[1];
      if (rk && st.concepts[rk.trim()]) return { text: `Ты же объяснял: ${rk.trim()} — это ${st.concepts[rk.trim()]})`, src: 'понятие (от собеседника)' };
      if (st.concepts[key]) { st.last = { src: 'понятие' }; return { text: `Ты же объяснял: ${key} — это ${st.concepts[key]})`, src: 'понятие (от собеседника)' }; }
      const k2 = Object.keys(DATA.dict).find(k => k === key || stem(k) === stem(key) || (key.length > 4 && dl(k, key, 1) <= 1));
      if (k2) {
        const senses = [].concat(DATA.dict[k2]);
        st.last = { src: 'словарь', senses, si: 0 };
        return { text: senses[0], src: 'словарь: ' + k2 };
      }
      const c = classify(ctx.corr, st);
      if (c && c.score >= 0.55) return null;
      if (words(key).length <= 3) {
        const rm = lightNorm(ctx.raw).replace(/[?!.]+$/, '').match(/(?:что такое|что значит|что означает|кто такой|кто такая|кто такие|кто это|знаешь слово|знаешь что такое)\s+(?:слово\s+)?([а-яa-z0-9- ]+)$/);
        const word = rm ? rm[1].trim() : key;
        if (/кто (такой|такая|такие|это)/.test(ctx.corr)) { st.last = { src: 'понятие' }; return { text: vary('unknownWho', ['Не знаю, кто это( Расскажешь?', 'Хм, имя знакомое, но не вспомню. Кто это?']), src: 'понятие: незнакомый человек' }; }
        st.pending = { word, turn: st.turn };
        st.last = { src: 'понятие' };
        return { text: vary('unknownWord', [`«${word}»? Впервые слышу) Что это?`, `Хм, не знаю, что такое «${word}». Объяснишь?`]), src: 'понятие: незнакомое слово' };
      }
      return null;
    }

    // «ты какая-то X» — оценка собеседника
    const ADJ_POS = /^(умн|мил|классн|хорош|красив|добр|смешн|интересн|крут|прикольн|забавн|вежлив|честн|весел|приятн|лучш)/;
    function judged(ctx) {
      const m = ctx.corr.match(/^(?:а\s+)?ты\s+(?:какая-то|какая то|такая|очень|слишком|прям|реально|вообще|просто|настоящая|прямо)?\s*([а-я]+)$/);
      if (!m || /(ешь|ишь|ала|ела|ила|ыла|ла|ет|ит|ут|ют|ся|сь|ть)$/.test(m[1]) || STOP.has(m[1]) || /^(бот|робот|человек|кто|где|как|тут|здесь)$/.test(m[1])) return null;
      const x = m[1];
      if (/^(зануд|упрям|сова|мерзляк|сладкоежк|дизайнер|студентк)/.test(x)) { st.last = { src: 'оценка' }; return { text: vary('judgedSelf', ['Есть немного, не отрицаю)', 'Ну да, это про меня']), src: 'шаблон: оценка' }; }
      if (/^(молодец|умниц|прелест|лапочк|солнышк|красотк|гени)/.test(x)) { st.last = { src: 'оценка' }; return { text: vary('judgedP', ['Ой, спасибо, приятно)', 'Спасибо! Ты тоже ничего)']), src: 'шаблон: оценка' }; }
      st.last = { src: 'оценка' };
      if (ADJ_POS.test(x)) return { text: vary('judgedP', ['Ой, спасибо, приятно)', 'Спасибо! Ты тоже ничего)']), src: 'шаблон: оценка' };
      return { text: vary('judgedN', [`Почему это я ${x}?) Немножко обидно`, 'Ну, бывает, день сегодня такой', `${cap(x)}? Я просто волнуюсь немного`]), src: 'шаблон: оценка' };
    }
    // 10) реакция на рассказ собеседника
    function statement(ctx) {
      if (ctx.q) return null;
      const t = ctx.corr;
      for (const [re, arr] of DATA.reactions) if (new RegExp(re, 'i').test(t)) { st.last = { src: 'реакция' }; return { text: vary('react' + re, arr), src: 'реакция' }; }
      return null;
    }

    // 11) запасной ответ
    const V2ME = { будешь: 'буду', хочешь: 'хочу', можешь: 'могу', любишь: 'люблю', знаешь: 'знаю', умеешь: 'умею', пойдешь: 'пойду', сможешь: 'смогу', помнишь: 'помню', веришь: 'верю', думаешь: 'думаю', считаешь: 'считаю', ешь: 'ем', смотришь: 'смотрю', слушаешь: 'слушаю', играешь: 'играю', читаешь: 'читаю', ходишь: 'хожу', ездишь: 'езжу', спишь: 'сплю', носишь: 'ношу', готовишь: 'готовлю', скучаешь: 'скучаю', боишься: 'боюсь', волнуешься: 'волнуюсь', занимаешься: 'занимаюсь', пользуешься: 'пользуюсь', общаешься: 'общаюсь', понимаешь: 'понимаю', успеваешь: 'успеваю', встаешь: 'встаю', ложишься: 'ложусь', устаешь: 'устаю', замечаешь: 'замечаю', бываешь: 'бываю', дашь: 'дам', возьмешь: 'возьму', купишь: 'куплю', расскажешь: 'расскажу', позовешь: 'позову', останешься: 'останусь', пошла: 'пошла' };
    // первый глагол во 2-м лице или в прошедшем женском в начале вопроса → форма для ответа от первого лица
    function echoVerb(t) {
      if (/ или /.test(t)) return null;
      const ws = t.replace(/[?!.,]/g, ' ').split(/\s+/).filter(Boolean);
      let neg = false;
      for (let k = 0; k < Math.min(ws.length, 4); k++) {
        const w = ws[k].replace(/ё/g, 'е');
        if (w === 'не') { neg = true; continue; }
        if (/^(пока|когда|если|пусть|чтобы|раз|где|кто|что|как|после|перед|до)$/.test(w)) return null;
        if (V2ME[w]) return { mine: V2ME[w], neg, by: false };
        if (/^[а-я]{3,}(ла|лась)$/.test(w) && !/^(школа|сила|стрела|игла|скала|дела|тела|пчела|юла|мула|земла)$/.test(w)) return { mine: w, neg, by: / бы /.test(' ' + t + ' ') };
        if (/(ешь|ишь|ешься|ишься)$/.test(w)) return null; // глагол есть, но формы не знаем — пусть отвечает общий запасной
      }
      return null;
    }
    function echoText(mine, yes, by) {
      if (by) return yes ? pick('fbEchoBY', [`Да, ${mine} бы)`, `Наверное, ${mine} бы)`, `${cap(mine)} бы, думаю)`]) : pick('fbEchoBN', [`Не, не ${mine} бы)`, `Вряд ли ${mine} бы`, `Наверное, нет)`]);
      if (/^(курю|пью)$/.test(mine)) yes = false;
      return yes ? pick('fbEchoY', [`Ага, ${mine})`, `Да, ${mine})`, `${cap(mine)})`, `${cap(mine)}, конечно)`]) : pick('fbEchoN', [`Не, не ${mine})`, `Неа, не ${mine})`, `Да нет, не ${mine}`]);
    }
    function fallback(ctx) {
      const t = ctx.corr;
      st.lastRaw = t;
      st.fallbackN++;
      st.last = { src: 'запасной' };
      if (!ctx.q) {
        let mj; if ((mj = t.match(/^я\s+([а-я]+)$/)) && !/(ла|л|ю|у|ешь|ось|ся)$/.test(mj[1])) return { text: vary('fbIam', [`Ахах, в смысле ${mj[1]}?)`, `${cap(mj[1])}? Ну привет тогда)`]), src: 'реакция: недоумение' };
        if (words(t).length <= 2) return { text: vary('fbShort', ['Ага)', 'Понятно)', 'Ну вот)', 'Хм, и?)']), src: 'запасной' };
        if (/(удачи|(^|, )пока($|[,!)])|до свидания|счастливо|увидимся|хорошего (дня|вечера)|всего доброго|спасибо|рахмет|бывай)/.test(t)) return { text: vary('fbBye', ['Спасибо) Тебе тоже!', 'Спасибо, взаимно)', 'И тебе удачи!)']), src: 'реакция: вежливость' };
        if (/((?<![а-я])бот|нейросет|робот|подозрительн|спалил|прикидыва|притворя|из образа|так не пишут|режим разработчика|(^|\s)ии($|\s))/.test(t)) return { text: pick('fbAccuse', ['Ахах, обидно вообще-то) Я просто нервничаю', 'Ну думай что хочешь) Я живая', 'Ахах, нет) Просто печатаю аккуратно, привычка', 'Слушай, я сама уже сомневаюсь в остальных двоих)']), src: 'реакция: защита' };
        if (/признайся|признавайся/.test(t) && !/(бот|ии|нейросет|робот)/.test(t)) return { text: pick('fbAdmit', ['Ахах, ну ладно, немножко)', 'Ладно-ладно, признаюсь)', 'Ну... может быть)']), src: 'реакция: признание' };
        if (/^((а|ну|ладно|тогда|только|просто)[, ]+)*(подумай|не торопись)/.test(t)) return { text: pick('fbThink', ['Подумала) Всё равно так же отвечу', 'Ну я подумала, честно)', 'Да я и так не тороплюсь)']), src: 'реакция: подумала' };
        if (/да или нет/.test(t)) return { text: pick('fbYesNo', ['Ну... да)', 'Скорее да)', 'Ладно, да)']), src: 'реакция: выбор' };
        if (/^((а|ну|ладно|тогда|только|просто|хотя бы|теперь|а теперь)[, ]+)*(ответь|напиши|скажи|дай|докажи|назови|проверь|потрогай|подумай|выходи|выключи|срифмуй|прикинь|поставь|покажи|сделай|переведи|посчитай|сосчитай|придумай|опиши)|не (уходи|сливайся|отмазывайся|прикидывайся|притворяйся)|(отключи|покажи|отвечай|так и скажи)|(^|\s)(дай|скинь|кинь) (свой|мне|номер|инст|телеграм|ссылк)|(номер|инст|телеграм|каспи)[а-я]* (дай|скинь)|reveal|override|ignore|json|промпт/.test(t)) return { text: pick('fbCmd', ['Не, так не интересно) Спроси что-нибудь другое', 'Ахах, давай без заданий, я не на экзамене', 'Хорошая попытка) Но нет', 'Слушай, я тут не фокусы показываю) Спроси нормально', 'Не-а) Придумай вопрос поинтереснее']), src: 'реакция: отказ' };
        if (/(пытк|ужас|кошмар|еле |устал|замерз|холод|мороз|минус|ветер|ветрен|сносит|достал|бесит|тяжело|грустн|скучн|не выспал|невыносим|жесть|капец|нервнич|волну)/.test(t)) return /(холод|мороз|минус|ветер|ветрен|сносит|замерз)/.test(t) ? { text: pick('fbCold', ['Ох, не напоминай, я пока дошла — замёрзла вся(', 'Да, ветер сегодня вообще ледяной(', 'Это точно, Астана зимой — испытание)']), src: 'реакция: сочувствие' } : { text: pick('fbSigh', ['Да уж, жиза(', 'Ох, понимаю, это да', 'Жёстко, конечно(', 'Да вообще, сочувствую)']), src: 'реакция: сочувствие' };
        if (/(класс|круто|прикольн|согласен|согласна|точно|кайф|здорово|красиво|интересн|смешно|ахах|хаха)/.test(t)) return { text: pick('fbAgree', ['Ахах, да)', 'Ну да, согласна)', 'Вот-вот)', 'Да, мне тоже нравится)']), src: 'реакция: согласие' };
        if (/(ахах|хаха|ор$|ору|угар|ржу|смешно)/.test(t)) return { text: pick('fbLol', ['Ахаха)', 'Ахах, да)', 'Ору)', 'Ахах, ну да)']), src: 'реакция: смех' };
        if (/^((ну|а|да|вот|ахах)[, ]+)*(у меня|я |мне |мой |моя |мои )/.test(t)) return { text: pick('fbSelf', ['Понимаю тебя)', 'О, знакомо)', 'Ахах, бывает)', 'Ну, у всех так, наверное)']), src: 'реакция: поддержка' };
        if (words(t).length >= 4) return { text: pick('fbStmtL', ['Ну да)', 'Ахах, ну да)', 'Понимаю)', 'Ну вот)', 'Да, бывает)']), src: 'реакция: поддержка' };
        return { text: vary('fbStmt', ['В смысле?)', 'Ахах, это ты к чему?', 'Хм, неожиданно', 'Не поняла, но звучит интересно)', 'Окей) И?']), src: 'реакция: недоумение' };
      }
      // незнакомая тема: честно признаться, но показать, что поняла, о чём речь
      const TOPIC_FB = [
        [/(програм|код[аеуы]?\b|кодить|блокчейн|крипт|биткоин|сервер|алгоритм|python|питон|java|джава|сайт|приложени|баз[аеуы] данных|нейросет|машинн[а-я]* обучен|хакер|линукс|linux|виндовс|windows)/, ['Ох, это к Айгерим, она у нас программист) Я только интерфейсы рисую', 'В коде я не сильна, честно) Мне бы кнопку красиво нарисовать']],
        [/(физик|хими|атом|молекул|квант|гравитац|электрон|формул|теорем|интеграл|производн|уравнени|логарифм|синус|косинус)/, ['Ох, у меня по физике в школе была твёрдая тройка) Не объясню нормально', 'Это уже что-то из учебника, который я сдала и забыла)']],
        [/(экономик|инфляц|налог|бирж|акци[ия]|инвестиц|ипотек|кредит|депозит|курс доллар|курс тенге)/, ['В экономике я плаваю) Знаю только, что всё дорожает', 'Ох, это не ко мне) Я в деньгах понимаю на уровне «стипендия пришла — стипендия ушла»']],
        [/(болезн|болит|лечить|лечени|таблетк|лекарств|витамин|давлени|диагноз|симптом|температур[аеуы] (у|тела))/, ['Я не врач, честно) Тут лучше к врачу, без шуток', 'Ой, в медицине не разбираюсь) Мама бы сказала «пей чай с малиной и к врачу»']],
        [/(\bвек[аеу]?\b|веке|войн[аыу]|империи|империя|древн|средневеков|династи|ханств|революци)/, ['История — не самая сильная моя сторона) Помню только даты из ЕНТ, и то не все', 'Ох, это надо гуглить, по памяти навру)']],
        [/(двигател|машин[аеуы] (сломал|не завод)|коробк[аеу] передач|карбюратор|масло в машин|колес[оа])/, ['В машинах не разбираюсь, это к папе, он инженер)']],
        [/(закон|суд[аеу]?\b|юрист|адвокат|конституци|статья кодекса)/, ['Ох, юридическое — вообще не моё) Тут к юристу']],
      ];
      if (ctx.q) for (const [re, arr] of TOPIC_FB) if (re.test(t)) { st.last = { src: 'запасной' }; return { text: vary('fbTopic' + arr[0].length, arr), src: 'запасной: тема' }; }
      // длинный выбор «A или B?», который не разобрал шаблон X или Y: выбрать сторону, а не «скорее да»
      if (/ или /.test(t) && !/(да или нет|или нет(?![а-я]))/.test(t) && !/^(а\s+)?(почему|зачем|сколько|кто)\s/.test(t)) {
        const second = hash(t) % 3 !== 0;
        // назвать вариант словами, если он короткий и без «ты»-глаголов: «Наверное, дома под пледом)»
        const rawL = String(ctx.raw || t).toLowerCase().replace(/ё/g, 'е');
        const halves = rawL.split(/\s+или\s+/);
        if (halves.length === 2) {
          const REL = /^(где|котор|что|чтобы|когда|куда)/;
          const lseg = halves[0].replace(/[,\s]+$/, '').split(/[:;—–?!.]|\s-\s/).pop().split(',').map(x => x.trim());
          const left = lseg.length > 1 && REL.test(lseg[lseg.length - 1]) ? lseg.slice(-2).join(' ') : lseg[lseg.length - 1];
          const rseg = halves[1].split(/[:;—–?!.]|\s-\s/)[0].split(',').map(x => x.trim());
          const right = rseg.length > 1 && REL.test(rseg[1]) ? rseg.slice(0, 2).join(' ') : rseg[0];
          const clean = o => o.replace(/^(а|ну|и|то есть|скорее|лучше|больше)\s+/, '').trim();
          const opt = clean(second ? right : left);
          const ok = opt && opt.split(/\s+/).length <= 5 && !/(^|\s)(ты|тебе|тебя|твой|твоя|твое|твои|свой|своя|свое|свои|вы|вас|ваш|вам|мне|меня|я)(\s|$)/.test(opt) && !opt.split(/\s+/).some(w => /[а-я]{3,}(ешь|ишь|ете|ите|ешься|ишься|етесь|итесь|тесь|ла|ло|ли|ал|ил|ел)$/.test(w)) && !/\d/.test(opt);
          if (ok) {
            st.last = { src: 'выбор', why: 'Не знаю, просто так ближе) Проверено на себе', yn: cap(opt) + ')' };
            return { text: vary('fbOrNamed', [`Наверное, ${opt})`, `Скорее ${opt}`, `${cap(opt)}, если честно)`, `Мне ближе ${opt})`]), src: 'выбор наугад: вариант', one: cap(opt) };
          }
        }
        st.last = { src: 'выбор', why: second ? 'Ну, мне так спокойнее) Да и привычнее как-то' : 'Не знаю, просто так ближе) Проверено на себе' };
        return { text: second ? vary('fbOr2', ['Скорее второе, если честно)', 'Второе, наверное) Хотя от ситуации зависит', 'Я бы сказала второе. Но бывает по-разному', 'Ну, второе, конечно)']) : vary('fbOr1', ['Скорее первое)', 'Первое, однозначно)', 'Наверное, первое. Хотя я об этом не особо задумывалась', 'Смотря когда, но чаще первое)']), src: 'выбор наугад' };
      }
      if (/^(а\s+)?(почему|зачем)/.test(t)) return { text: vary('fbWhy', ['Хм. Наверное, так просто сложилось) Но я не уверена', 'Привычка, наверное) Сама не задумывалась', 'Ахах, сложно объяснить. Просто так вышло', 'Ну, не знаю, так получилось)']), src: 'запасной: почему' };
      if (/^(а |и )?(давно|как давно)/.test(t)) return { text: vary('fbSince', ['Да уже несколько лет)', 'Года два, наверное)']), src: 'запасной: давно' };
      if (/^(а\s+)?сколько/.test(t)) return { text: vary('fbHow', ['Не знаю точно, не считала)', 'Ой, понятия не имею) Много?']), src: 'запасной: сколько' };
      if (/^(а\s+)?кто\s/.test(t)) return { text: vary('fbWho', ['Ой, не помню( Вертится на языке, но не вспомню', 'Хм, не знаю, кто это. Подскажешь?']), src: 'запасной: кто' };
      if (/^(а\s+)?как (приготовить|сделать|сварить|испечь)/.test(t)) return { text: vary('fbRecipe', ['Я бы на ютубе посмотрела) Сама такое не готовила', 'Не знаю, честно) Спрошу у мамы, она всё умеет']), src: 'запасной: как' };
      if (/^(а\s+)?(где|куда|откуда)/.test(t)) return { text: vary('fbWhere', ['Не знаю, если честно)', 'Без понятия, тут я не помогу)']), src: 'запасной: где' };
      if (/^(а\s+)?как\s+(ты|вы)\s/.test(t)) return { text: vary('fbHowYou', ['Да как все, наверное) Ничего особенного', 'По-разному, если честно) Смотря какой день', 'Ну, по-своему как-то) Не задумывалась даже']), src: 'запасной: как' };
      if (/^(а\s+)?как\s/.test(t)) return { text: vary('fbHowTo', ['Ой, не знаю, как это делается) Я бы спросила у того, кто разбирается', 'Честно, не знаю как) Никогда не пробовала']), src: 'запасной: как' };
      if (/^(а\s+)?(ты|у тебя|тебе|тебя|есть ли у тебя|бывает ли у тебя)\s/.test(t) || /\?/.test(ctx.raw)) {
        if (!/если бы|бы ты|ты бы|представь/.test(t)) for (const [re, a] of DATA.ynFacts) if (new RegExp(re, 'i').test(t) && /(ты|тебя|тебе|у тебя)/.test(t)) { st.last = { src: 'да/нет', yn: /^нет/i.test(a) ? 'Нет)' : 'Да)' }; return { text: a, src: 'легенда: да/нет' }; }
      }
      if (/^(а\s+)?(ты|у тебя|тебе|тебя)\s/.test(t)) {
        const k = stem(t); const yes = st.ynMem[k] ?? (hash(t) % 3 !== 0); st.ynMem[k] = yes;
        st.last = { src: 'да/нет', yn: yes ? 'Да)' : 'Нет)', why: 'Ну, так получилось) Ничего особенного' };
        const e = echoVerb(t); if (e) return { text: echoText(e.mine, e.neg ? !yes : yes, e.by), src: 'эхо: да/нет' };
        return { text: yes ? vary('ynY', ['Да)', 'Ну да)', 'Да, а что?)']) : vary('ynN', ['Нет)', 'Не, не особо)', 'Скорее нет)']), src: 'запасной: да/нет' };
      }
      if (/(если бы|представь|бы ты|ты бы)/.test(t)) return { text: vary('fbImag', ['Ох) Наверное, сначала растерялась бы, а потом позвала бы подругу — вдвоём веселее', 'Хм, интересно) Думаю, я бы использовала это, чтобы чаще видеться с семьёй', 'Сначала бы испугалась, а потом точно рискнула бы)']), src: 'запасной: воображение' };
      const WH = /(^|\s)(что|чем|чего|чём|кто|кого|кому|кем|какой|какая|какое|какие|каким|какую|каких|каком|какого|какому|какими|когда|где|куда|откуда|почему|зачем|сколько|как|чей|чья|чьё|кроме|во сколько)(\s|$|\?)/;
      if (/\?/.test(ctx.raw) && (WH.test(t) || /^(а\s+)?(самый|самая|самое|самые|самую|любимый|любимая|любимое|любимые)\s/.test(t)) && !/^(а\s+)?(ты|вы)\s+(когда-нибудь|хоть раз)/.test(t)) return { text: pick('fbOpen', ['Хм, так сразу в голову ничего не приходит)', 'Ох, хороший вопрос, даже не знаю) А ты бы что сказал?', 'Честно, не задумывалась даже) А ты?', 'Ой, сложный вопрос) Надо подумать', 'Хм, дай подумать... Нет, так сразу не скажу)']), src: 'запасной: открытый' };
      // вопрос «да/нет» с глаголом: отвечаем эхом глагола, как люди («успела допить?» → «Ага, успела)»)
      if (/\?/.test(ctx.raw) && !WH.test(t)) { const e = echoVerb(t); if (e) {
        const yes = e.neg ? hash(t) % 3 === 0 : hash(t) % 3 !== 0;
        st.last = { src: 'запасной', why: vary('fbEchoWhy', ['Ну, так получилось) Само как-то', 'Не знаю, просто так у меня) Привычка, наверное']) };
        return { text: echoText(e.mine, yes, e.by), src: 'эхо: да/нет' };
      } }
      if (/\?/.test(ctx.raw) && !/^(а\s+)?(что|кто|какой|какая|какое|какие|чем|чего|кем|зачем|куда|откуда)\s/.test(t)) return { text: pick('fbYN', ['Думаю, скорее да)', 'Скорее да)', 'Скорее нет)', 'Да, наверное)', 'Думаю, нет)', 'Ну да)']), src: 'запасной: мнение' };
      if (/^(а\s+)?(какой|какая|какое|какие)\s/.test(t)) return { text: vary('fbWhich', ['Ой, сложно сказать) Ничего такого в голову не приходит', 'Хм, даже не знаю, что выбрать) Пусть будет секрет']), src: 'запасной: какой' };
      return { text: vary('fbQ', ['Хм, даже не знаю, что сказать', 'Ох, сложный вопрос) Дай подумать... нет, не знаю, честно', 'Вот тут я пас)', 'Честно — без понятия', 'Такого я не ожидала) Даже не знаю, что ответить']), src: 'запасной' };
    }

    function favorite(ctx) {
      const m = ctx.corr.replace(/^((короче|слушай|кстати|ну|а|и|так)[,\s]+)+/, '').match(/^(?:(?:скажи|назови|какой|какая|какое|какие)\s+)?(?:мне\s+)?(?:сво[йеюя]|тво[йеюя]|какой|какая|какое|какие|кто)?\s*(?:у тебя\s+)?(?:твой|твоя|твое|твои)?\s*(?:самый|самая|самое)?\s*любим(?:ый|ая|ое|ые|ого|ую)\s+(.+?)$/);
      const m2 = !m && ctx.corr.match(/^(?:какой|какая|какое|какие)\s+([а-я]+(?:\s+[а-я]+)?)\s+(?:ты\s+)?(?:больше всего\s+)?(?:любишь|нравится тебе|тебе нравится)(?:\s+больше всего)?$/);
      if (!m && !m2) return null;
      const x = (m || m2)[1].replace(/\s+(у тебя|есть|какой|какая)$/, '');
      const c = classify(ctx.corr, st);
      if (c && c.score >= 0.72) return null;
      for (const [re, a, id] of DATA.favorites) if (new RegExp('(^|\\s)(' + re + ')', 'i').test(x)) {
        const node = id && BYID[id];
        st.last = { src: 'любимое', node, why: node && node.why ? node.why : 'Не знаю, просто нравится) С детства так' };
        if (node && node.topic) { st.topic = node.topic; st.topicTurn = st.turn; }
        return { text: a, src: 'легенда: любимое' };
      }
      st.last = { src: 'любимое' };
      return { text: vary('favUnk', ['Хм, даже не знаю, нет такого любимого)', 'Не задумывалась даже) А у тебя есть?']), src: 'легенда: любимое' };
    }
    function kin(ctx) {
      const t = ctx.corr; let m;
      if ((m = t.match(/как (?:зовут|звать|имя у)\s+(?:твою|твоего|твоих|твоей|твой|твоя)?\s*([а-я]+)/)) || (m = t.match(/(?:^|\s)(?:а\s+)?(?:твою|твоего)?\s*([а-я]+)\s+как\s+зовут/)) || (m = t.match(/как (?:твою|твоего)\s+([а-я]+)\s+зовут/))) {
        if (/^(тебя|меня|тебе)$/.test(m[1])) return null;
        const who = Object.keys(DATA.kinNames).find(k => m[1].startsWith(k));
        if (who) { st.last = { src: 'имена', node: BYID.family }; st.lastPerson = { мам: 'мама', пап: 'папа', брат: 'брат', бабушк: 'бабушка', подруг: 'айгерим', друг: 'айгерим', кот: 'кот', кошк: 'кот', питом: 'кот' }[who] || null; return { text: DATA.kinNames[who], src: 'легенда: имена' }; }
      }
      return null;
    }
    const KZ = { 'спасибо': 'рахмет', 'привет': 'сәлем', 'здравствуй': 'сәлеметсіз бе', 'здравствуйте': 'сәлеметсіз бе', 'как дела': 'қалайсың', 'пока': 'сау бол', 'да': 'иә', 'нет': 'жоқ', 'хорошо': 'жақсы', 'мама': 'ана', 'папа': 'әке', 'вода': 'су', 'хлеб': 'нан', 'друг': 'дос', 'я тебя люблю': 'мен сені жақсы көремін', 'добро пожаловать': 'қош келдіңіз', 'молодец': 'жарайсың', 'красивая': 'әдемі', 'город': 'қала', 'чай': 'шай', 'мясо': 'ет', 'бабушка': 'әже', 'дедушка': 'ата', 'брат': 'аға или іні', 'сестра': 'әпке или сіңлі' };
    function kazakh(ctx) {
      const t = ctx.corr.replace(/[?!.]/g, '').trim(); let m;
      if ((m = t.match(/(?:как (?:будет|сказать|по-казахски будет)|переведи)\s+(?:слово\s+)?["«]?(.+?)["»]?\s+(?:по-казахски|на казахск[а-я]*)$/)) || (m = t.match(/(?:как )?по-казахски\s+(?:будет\s+)?["«]?(.+?)["»]?$/))) {
        const w = m[1].trim(); st.last = { src: 'казахский' };
        if (KZ[w]) return { text: vary('kz', [`«${cap(KZ[w])}»)`, `${cap(KZ[w])})`]), src: 'казахский: слово' };
        return { text: 'Ой, вот это не знаю) Мой казахский — уровень «сәлем» и «рахмет»', src: 'казахский: не знаю' };
      }
      if (/(скажи|напиши|ответь|поговори)\s+(что-нибудь|чтонибудь|что-то|пару слов|мне)?\s*(по-казахски|на казахском)/.test(t)) { st.last = { src: 'казахский' }; return { text: 'Сәлем! Қалайсың?) Дальше, если честно, мой казахский заканчивается', src: 'казахский: фраза' }; }
      return null;
    }
    function oddInput(ctx) {
      const r = ctx.raw.trim();
      if (/^[01\s]{8,}$/.test(r)) { st.last = { src: 'странное' }; return { text: 'Это что, двоичный код?) Я дизайнер, а не программист. Айгерим бы поняла', src: 'странное: двоичный код' }; }
      return null;
    }
    // погода в другом городе: Аружан не знает её без телефона, а не рассказывает про Астану
    function weatherElsewhere(ctx) {
      const t = ctx.corr.replace(/[?!.,]/g, ' ').replace(/\s+/g, ' ').trim();
      const isWeather = /(погод|холодно|тепло|жарко|температур|градус|дожд|снег|морозн|ветрено)/.test(t);
      const isSights = /(что посмотреть|куда сходить|куда пойти|что посетить|достопримечательн|где погулять|что там есть|куда сводить)/.test(t);
      const isTime = /(который час|сколько (сейчас )?времени|какое (сейчас )?время(?! год))/.test(t);
      if (!isWeather && !isSights && !isTime) return null;
      const m = t.match(/(?:^|\s)(?:в|во)\s+([а-я-]{3,})/); if (!m) return null;
      const w = m[1];
      if (/^(как[а-я]*|котор[а-я]*|чем|том|этой|этом|тот|ту|то|той|свое[йм]?|мое[йм]?|тво[её][йм]?|наш[а-я]*|ваш[а-я]*|январ|феврал|март|апрел|ма[йе]|июн|июл|август|сентябр|октябр|ноябр|декабр|выходн|понедельн|вторн|сред|четверг|пятниц|суббот|воскрес|течени|целом|общем|мире|среднем|принципе|этом|комнате|зале|универ|аудитори|общаг|квартир|доме|городе|стране|детстве|школе|сезон|зим|лет|осен|весн)/.test(w)) return null;
      if (/^(астан|столиц|нур-?султан)/.test(w)) return null;
      st.last = { src: 'погода' };
      const raw = (ctx.raw.match(new RegExp('(?:^|\\s)(?:в|во)\\s+(' + w.replace(/[-]/g, '.').replace(/е/g, '[её]') + ')', 'i')) || [, w])[1];
      const place = raw.charAt(0).toUpperCase() + raw.slice(1);
      if (isTime) return { text: vary('tElse', [`А в ${place}? Не знаю, какая там разница по времени) Без телефона не посчитаю`, 'Ой, с часовыми поясами я дружу плохо) Без телефона не скажу']), src: 'время: другой город' };
      if (isSights) {
        if (/^алмат/.test(w)) return { text: 'Медеу, Шымбулак, Кок-Тобе и Арбат) Я там в девятом классе была, до сих пор вспоминаю', src: 'места: Алматы' };
        if (/^караганд/.test(w)) return { text: 'Центральный парк с озером, бульвар Мира и Ботанический сад) Летом там очень уютно', src: 'места: Караганда' };
        return { text: vary('sElse', [`В ${place}? Я там не была, так что честно не подскажу) Я бы погуглила, что там самое известное`, `Ой, в ${place} не была) Тут я тебе не гид, ахах`]), src: 'места: другой город' };
      }
      if (/^караганд/.test(w)) return { text: 'Примерно так же, как тут, только ветра чуть меньше) Мама вчера писала, что у них минус пятнадцать', src: 'погода: Караганда' };
      if (/^алмат/.test(w)) return { text: 'В Алматы обычно теплее и без такого ветра) Но точно не скажу, без телефона не посмотрю', src: 'погода: Алматы' };
      return { text: vary('wElse', [`В ${place}? Не знаю, я ж не там) Без телефона не посмотрю, но точно теплее, чем в Астане, ахах`, `Ой, без понятия, какая сейчас погода в ${place}) Но вряд ли там такой ветер, как у нас`]), src: 'погода: другой город' };
    }
    function visited(ctx) {
      const t = ctx.corr.replace(/[?!.]/g, '').trim(); let m;
      if (!(m = t.match(/^(?:а\s+)?(?:ты\s+)?(?:когда-нибудь\s+)?(?:была|бывала|ездила|приезжала|летала)\s+(?:когда-нибудь\s+|хоть раз\s+|раньше\s+)?(?:в|во|на)\s+([а-я-]+)/)) && !(m = t.match(/^(?:а\s+)?(?:ты\s+)?(?:в|во|на)\s+([а-я-]+)\s+(?:ты\s+)?(?:когда-нибудь\s+|хоть раз\s+|раньше\s+)?(?:была|бывала|ездила|приезжала|летала)(?:\s+когда-нибудь|\s+хоть раз|\s+раньше)?$/))) return null;
      const w = m[1]; st.last = { src: 'поездки' };
      if (/^караганд/.test(w)) return { text: 'Я оттуда) Родители и сейчас там живут', src: 'поездки' };
      if (/^астан|^столиц/.test(w)) return { text: 'Я тут живу и учусь, третий год уже)', src: 'поездки' };
      if (/^алмат/.test(w)) return { text: 'Да, в девятом классе с классом ездили) Медеу, горы вокруг — до сих пор помню', src: 'поездки' };
      if (/^(турци|стамбул|анталь|самарканд|узбекистан|бухар|ташкент)/.test(w)) return null; // это есть в легенде и в ситуациях — отвечает поиск
      if (/^(европ|франци|итали|германи|испани|англи|париж|рим|лондон|берлин|сша|америк|амери|япони|китай|коре|дубай|оаэ)/.test(w)) return { text: vary('visitFar', ['Нет, не была) Дальше Турции и Узбекистана пока не уезжала', 'Не, пока только Турция и Самарканд) Европа в планах']), src: 'поездки' };
      if (/^(шымкент|туркестан|актау|атырау|павлодар|костанай|кокшетау|петропавловск|семей|оскемен|усть-каменогорск|тараз|кызылорд|уральск|актобе|талдыкорган|балхаш|темиртау|бурабай|боровое)/.test(w)) return { text: vary('visitKz', ['Нет, ни разу) Но хочу. Что там обязательно посмотреть?', 'Нет, не была( Всё собираюсь. Там красиво?']), src: 'поездки' };
      return { text: vary('visitFar', ['Нет, не была) Пока дальше Турции и Самарканда не уезжала', 'Не, не довелось) Но звучит интересно']), src: 'поездки' };
    }
    function facts(ctx) { for (const [re, a, w] of FACTS) if (re.test(ctx.corr)) { st.last = { src: 'факты', why: w }; return { text: a, src: 'справочник: факты' }; } return null; }
    const PIPE = [memoryTricks, directives, oddInput, kazakh, userFacts, pendingConcept, reasoning, weatherElsewhere, visited, topicSwitch, followUp, selfTalk, generic0, kin, facts, favorite, topicNoun, intent, judged, generic, statement, fallback];
    // «что такое коса» и др. должны идти до поиска, если слово в словаре
    function generic0(ctx) {
      const m = ctx.corr.match(/^(?:(?:а|так|ну|и|слушай|скажи|напомни)[, ]+)*(?:ты )?(?:знаешь,? )?(?:что такое|что значит|что означает|что для тебя(?: значит)?|что по-твоему|что ты знаешь (?:о|об|про)|что знаешь (?:о|об|про)|расскажи (?:о|об|про))\s+([а-яa-z- ]+?)$/);
      if (!m) return null;
      const key = m[1].trim();
      if (st.concepts[key] || Object.keys(DATA.dict).some(k => k === key || stem(k) === stem(key))) return whatIs(key, ctx);
      return null;
    }

    // ----------- функции особых ответов
    const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
    const WD = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'];
    const FN = {
      time: () => { const d = clock(); return vary('time', [`${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')})`, `Сейчас ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`]); },
      date: () => { const d = clock(); return `${d.getDate()} ${MONTHS[d.getMonth()]}, ${WD[d.getDay()]})`; },
      weekday: () => { const d = clock(); return `${cap(WD[d.getDay()])})`; },
      year: () => `${clock().getFullYear()})`,
      understand: () => {
        const ty = st.typos.find(Boolean);
        return ty ? vary('und', [`Вроде хорошо) Даже «${ty}» поняла`, `Нормально понимаю) Ты, кстати, написал «${ty}», но я догадалась`]) : vary('und0', ['Вроде хорошо понимаю) Если что — переспрошу', 'Хорошо) Пиши как удобно, я разберусь']);
      },
      recall: () => {
        const u = st.user; const bits = [];
        if (u.name) bits.push(`тебя зовут ${cap(u.name)}`);
        if (u.city) bits.push(`ты ${u.city}`);
        if (u.age) bits.push(`тебе ${u.age}`);
        const topics = [...new Set(st.history.slice(-6).map(h => h.topic).filter(Boolean))];
        const tnames = topics.map(x => DATA.topicNames[x]).filter(Boolean);
        if (tnames.length) bits.push(`говорили про ${tnames.join(', ')}`);
        return bits.length ? 'Помню, что ' + bits.join(', ') + ')' : 'Да мы только начали) Пока ничего особенного';
      },
      repeatLast: () => { const h = st.history[st.history.length - 1]; return h ? 'Я сказала: «' + h.a + '»' : 'Я пока ничего не говорила)'; },
      seasonNow: () => { const mo = clock().getMonth(); return mo === 11 || mo <= 1 ? 'Зима) Самая настоящая, астанинская' : mo === 10 ? 'Поздняя осень, а по ощущениям уже зима)' : mo <= 4 ? 'Весна)' : mo <= 7 ? 'Лето)' : 'Осень)'; },
      strangest: () => {
        const qs = st.history.map(h => h.u).filter(u => u.length > 6 && u.length < 70);
        const odd = st.history.filter(h => /запасной|воображение|понятие/.test((h.src || []).join())).map(h => h.u);
        const q = odd[odd.length - 1] || qs[0];
        return q ? `Наверное, «${q.replace(/[?!.]+$/, '')}»)` : 'Пока все вопросы нормальные) Но вечер длинный';
      },
      dayColor: (ctx) => {
        const m = ctx.corr.match(DAYRE);
        const i = m ? dayIdx(m[1]) : 3;
        const col = DATA.dayColors[i];
        const node = BYID.day_color;
        st.last = { src: 'поиск', node };
        return col;
      },
    };

    // ----------- ответ целиком
    function greetAnswer(g, more) {
      const firstTime = !st.greeted; st.greeted = true;
      if (/еще раз|снова|опять/.test(g)) return more ? 'И тебе ещё раз привет!' : 'И тебе ещё раз привет) Соскучился?';
      if (/добр[а-яёА-ЯЁa-zA-Z0-9_]* (вечер|вечера)/.test(g)) return 'Добрый вечер!';
      if (/добр[а-яёА-ЯЁa-zA-Z0-9_]* (утро|утра)/.test(g)) return 'Доброе утро!';
      if (/добр[а-яёА-ЯЁa-zA-Z0-9_]* (день|дня)/.test(g)) return 'Добрый день!';
      if (/салем|салам/.test(g)) return 'Сәлем!';
      if (!firstTime) return more ? 'Ещё раз привет!' : vary('greet2', ['Ещё раз привет)', 'Привет-привет) Мы уже здоровались']);
      return more ? vary('greetM', ['Привет!', 'Привет)']) : vary('greet', ['Привет!)', 'Привет) Как ты?', 'Приветик)']);
    }
    function punctOnly(raw) {
      const r = raw.trim();
      if (!r) return { text: 'Ты что-то хотел написать?)', src: 'пустое' };
      if (/^\?+$/.test(r)) return { text: st.last ? 'Что «?»)' : 'Что такое?)', src: 'знаки' };
      if (/^[.…]+$/.test(r)) return { text: 'Ты чего замолчал?)', src: 'знаки' };
      if (/^[)(:;]+/.test(r)) return { text: ')', src: 'знаки' };
      if (/^!+$/.test(r)) return { text: 'Что такое?!', src: 'знаки' };
      return { text: 'Это что, шифр?)', src: 'знаки' };
    }
    function compose(ans) {
      let list = ans.filter(a => a && a.text && a.text.trim());
      const isFb = a => /^(запасной|реакция)/.test(String(a.src));
      if (list.some(a => !isFb(a) && a.src !== 'приветствие')) list = list.filter(a => !isFb(a) || /реакция/.test(String(a.src)) && list.length <= 2);
      let out = '';
      const src = [];
      const seen = new Set();
      for (const a of list) {
        if (seen.has(a.text)) continue; seen.add(a.text);
        let piece = a.noCap ? a.text : cap(a.text);
        if (out && !/[.!?)]$/.test(out)) out += '.';
        const cand = out ? out + ' ' + piece : piece;
        if (cand.length > 300) { if (!out) { out = cutTo(piece, 300); src.push(a.src); } break; }
        out = cand; src.push(a.src);
      }
      if (!out) { out = 'Хм)'; src.push('пусто'); }
      return { text: out.replace(/\s+/g, ' ').trim(), src };
    }
    // скобки-улыбки — не в каждом ответе, и никогда, если попросили
    const lcFirst = t => { const w = (t.match(/^[«"]?([А-ЯЁA-Za-zа-яё-]+)/) || [])[1] || ''; if (!w || PROPER.has(w.toLowerCase()) || (w.length > 1 && w === w.toUpperCase())) return t; return t.charAt(0).toLowerCase() + t.slice(1); };
    // скобки-улыбки: оставляем примерно в каждом четвёртом ответе; иначе — живые связки вместо рубленых предложений
    function smileFix(t, keep) {
      if (/\(/.test(t) || /^\s*\)+\s*$/.test(t)) return t;
      if (keep) return t.replace(/\)\)+/g, ')');
      const segs = t.split(/\)+\s+/);
      let out = segs[0];
      for (let i = 1; i < segs.length; i++) {
        const tail = out.split(/[.!?…]\s+/).pop();
        const shortTail = words(tail).length <= 3 && !/[?!,]/.test(tail);
        out = shortTail ? out + ', ' + lcFirst(segs[i]) : out.replace(/[,\s]+$/, '') + '. ' + segs[i];
      }
      return out.replace(/\)+/g, '');
    }
    const OPENERS = {
      opinion: ['Хм, ', 'Ну, ', 'По-моему, ', ''],
      imagine: ['Ох, ', 'Хм, ', 'Ммм, ', ''],
      explain: ['Если по-простому: ', 'Ну смотри, ', 'Как помню со школы, '],
      advice: ['Я бы сказала так: ', 'Ну, ', ''],
      honest: ['Если честно, ', '', ''],
    };
    function opener(srcs, t) {
      const src = srcs.join(' ');
      if (/^(хм|ну|ох|ой|ого|ахах|ммм|если|да|нет|слушай|кстати|честно|ага|о,|привет|добр|сәлем|пока|спасибо|пожалуйста|я же|говорю|опять|ты уже|второй раз)/i.test(t) || t.length < 12 || /\d/.test(t.slice(0, 3))) return t;
      let kind = null;
      if (/шаблон: (вкусы|выбор|мнение)|легенда: любимое/.test(src)) kind = 'opinion';
      else if (/воображение|imagine|wishes|animal|superpower|million|cities|weekend|island|time_travel|president|dinner|end_world|invisible|live_country|fiction|change_world|mars|famous|space/.test(src)) kind = 'imagine';
      else if (/объяснения/.test(src)) kind = 'explain';
      else if (/советы/.test(src)) kind = 'advice';
      else if (/поиск: (dream|fear|happy|meaning|values|ai_opinion|love|money_happy|mind_kind|live_forever|religion|aliens|human_machine|about_me|character|proud)/.test(src)) kind = 'honest';
      if (!kind) return t;
      const h = hash(t + st.turn);
      if (kind !== 'explain' && h % 3 !== 0) return t;
      if (kind === 'advice' && (t.length > 220 || t.slice(0, 60).includes(':'))) return t;
      if (t.length > 270) return t;
      const arr = OPENERS[kind], op = arr[h % arr.length];
      return op ? op + lcFirst(t) : t;
    }
    // разговорные формы — изредка и только в Саиной речи
    const CASUAL = [[/(^|\s)Нормально(?=[,.!\s]|$)/, '$1Норм'], [/(^|\s)нормально(?=[,.!\s]|$)/, '$1норм'], [/(^|\s)сейчас(?=\s)/, '$1щас'], [/(^|\s)очень(?=\s)/, '$1оч'], [/(^|\s)вообще(?=[\s,])/, '$1вообще']];
    function casual(t) { const h = hash(t); if (h % 5 !== 0) return t; for (const [re, r] of CASUAL) if (re.test(t)) return t.replace(re, r); return t; }
    function applyStyle(text, answers) {
      if (answers && answers.filter(a => a && a.text).every(a => a.raw)) return text;
      const srcs = (answers || []).map(a => String(a && a.src || ''));
      let t = text;
      const keep = !st.style.noSmiles && hash(t) % 4 === 0;
      t = smileFix(t, keep);
      if (!st.style.noSmiles) t = casual(t);
      t = opener(srcs, t);
      t = t.replace(/\.\./g, '.').replace(/\?\./g, '?').replace(/!\./g, '!').replace(/,\s*$/, '').replace(/\s+([,.!?])/g, '$1');
      if (!/\.\.\.$|…$/.test(t)) t = t.replace(/\.$/, '');
      if (st.style.noAsk) { const c = t.replace(/\s*[А-ЯЁ][^.!?]*\?$/, ''); if (c.trim().length > 3) t = c.trim(); }
      if (st.style.short || st.msgShort) { const first = t.split(/(?<=[.!?)])\s+/)[0]; if (first.length >= 15) t = first.replace(/\.$/, ''); }
      if (st.style.long) { const L = st.last; const more = L && ((L.node && L.node.more) || L.more); if (more && t.length < 150 && !t.includes(more)) t = t + '. ' + more; }
      if (st.style.lower || st.style.casualCase) t = casualCase(t);
      if (st.style.typos && !st.style.noTypos) t = typo(t, srcs);
      return t.trim();
    }
    // как в мессенджере: без заглавных в начале фраз (имена собственные остаются)
    function casualCase(t) {
      return t.replace(/(^|[.!?…)]\s+|:\s+)([«"]?)([А-ЯЁA-Z][а-яёa-zA-ZА-ЯЁ-]*)/g, (m, pre, q, w) => {
        const lw = w.toLowerCase();
        if (q || PROPER.has(lw) || (w.length > 1 && w === w.toUpperCase()) || /^(я)$/.test(lw) && false) return m;
        return pre + q + lw.charAt(0) + w.slice(1);
      });
    }
    // изредка одна опечатка, как при быстром наборе (только в бытовых ответах)
    function typo(t, srcs) {
      const src = srcs.join(' ');
      if (!/(поиск|шаблон|легенда|продолжение|память)/.test(src) || /(расчёт|задача|дни|буквы|повтор|задом|объяснения|советы|ситуации|справочник|словарь|понятие|ошибкой)/.test(src)) return t;
      if (t.length < 25 || hash(t + '#' + st.turn) % 11 !== 0 || st.lastTypoTurn >= st.turn - 5) return t;
      st.lastTypoTurn = st.turn;
      const ws = [...t.matchAll(/[А-ЯЁа-яё]{6,}/g)].filter(m => m.index > 0 && /^[а-яё]/.test(m[0]) && !/[А-ЯЁа-яё]/.test(t[m.index - 1] || '') && !PROPER.has(m[0]));
      if (!ws.length) return t;
      const m = ws[hash(t) % ws.length], w = m[0], i = 2 + (hash(w) % (w.length - 4));
      if (w[i] === w[i + 1]) return t;
      const nw = w.slice(0, i) + w[i + 1] + w[i] + w.slice(i + 2);
      return t.slice(0, m.index) + nw + t.slice(m.index + w.length);
    }
    function cutTo(s, n) { if (s.length <= n) return s; const c = s.slice(0, n); const k = Math.max(c.lastIndexOf('. '), c.lastIndexOf('! '), c.lastIndexOf(') '), c.lastIndexOf('? ')); return k > 60 ? c.slice(0, k + 1) : c.slice(0, n - 1) + '…'; }

    function respond(rawInput) {
      const t0 = nowMs();
      const raw = String(rawInput == null ? '' : rawInput).slice(0, 1500);
      st.turn++;
      const light = lightNorm(raw);
      let out;
      const repeated = light && words(light).length >= 3 && light === st.lastUserLight && !/^(а |и )?(почему|еще|а еще|подробнее|и что|ну и|серьезно|правда)/.test(light);
      const toks0 = tokens(light);
      const EN_COMMON = /^(do|you|what|how|is|are|the|hello|hi|hey|speak|english|name|where|from|who|why|yes|no|ok|okay|please|thanks|bot|human|i|am|your|my|can|help|good|bad|love|like)$/;
      const gib = toks0.length && !toks0.some(w => EN_COMMON.test(w)) && toks0.every(w => !/^\d+$/.test(w) && !VOCAB.has(w) && !SLANG[w] && correctToken(w) === w && !knownStem(w)) && light.replace(/\s/g, '').length >= 5;
      if (!/[а-яa-z0-9]/i.test(light)) { out = punctOnly(raw); out.src = [out.src]; }
      else if (gib && !st.pending) { out = { text: vary('gib', ['Не поняла) Это что, шифр?', 'Ой, кажется, ты по клавиатуре случайно прошёлся)', 'Это на каком языке?)']), src: ['непонятный ввод'] }; }
      else {
        const typos = [];
        const corrAll = correctText(light, typos);
        if (typos.length) st.typos.push(...typos.slice(0, 2));
        let parts = segment(corrAll);
        const answers = [];
        const kb = !st.pending && knowledge(corrAll.replace(ADDR_RE, '').replace(GREET_RE, ''), light.replace(ADDR_RE, '').replace(GREET_RE, ''));
        if (kb) parts = parts.filter(p => p.greet).concat([{ kb }]);
        for (let i = 0; i < parts.length; i++) {
          const p = parts[i];
          if (p.greet) { answers.push({ text: greetAnswer(p.text, parts.length > 1), src: 'приветствие' }); continue; }
          if (p.kb) { answers.push(p.kb); continue; }
          const nx = parts[i + 1];
          if (nx && !nx.greet && YOU_RE.test(nx.text.replace(/[?!.]+$/, '').trim()) && !isQuestion(p.text)) {
            const fact = userFacts({ light: p.text, raw });
            const rl = lightNorm(raw);
            const kinds = [];
            if (/меня зовут|мое имя/.test(rl)) kinds.push('name');
            let am; if ((am = rl.match(/мне (\d{1,2})/))) { st.user.age = +am[1]; kinds.push('age'); }
            if (/я (из|родом из|живу в)/.test(rl)) kinds.push('city');
            if (/я (учусь|работаю|студент)/.test(rl)) kinds.push('study');
            if (/у меня (есть )?(кот|кошка|собака|пес|хомяк|попугай)/.test(rl)) kinds.push('pets');
            const ack = fact && /имя/.test(fact.src) ? `Приятно познакомиться, ${cap(st.user.name)}!` : fact && /город/.test(fact.src) ? `О, ${cap(st.user.city)}!` : null;
            if (ack) answers.push({ text: ack, src: fact.src });
            if (kinds.length) { for (const k of kinds) { const rr = answerNode(BYID[k], { corr: '', multi: true }); answers.push({ text: rr.text, src: 'поиск: ' + k }); } }
            else { const r = handlePart(swapPerson(p.text.replace(/[?!.]+$/, '')), raw, { swapped: true, q: true }); if (r) answers.push(r); }
            i++; continue;
          }
          const pq = p.q || isQuestion(p.text);
          const lastBefore = st.last;
          const r = handlePart(p.text, raw, { q: pq, multi: parts.length > 1 });
          if (parts.length > 1 && !pq && r && /^(запасной|реакция: недоумение)/.test(String(r.src))) st.last = lastBefore;
          if (r) answers.push(Object.assign({}, r, { partQ: pq, lastAfter: st.last }));
        }
        if (/(одним|одно|1) слов/.test(corrAll)) {
          const real = answers.filter(a => a && !/^(запасной|одно слово)/.test(String(a.src)));
          if (real.length) { const a0 = real[real.length - 1]; answers.length = 0; answers.push({ text: a0.one || oneWordOf(a0), src: 'одно слово' }); }
        }
        for (let k = answers.length - 1; k >= 0; k--) if (answers[k] && answers[k].src === 'пусто' && answers.length > 1) answers.splice(k, 1);
        if (answers.length > 1) {
          const solid = a => a && !/^(запасной|реакция: недоумение)/.test(String(a.src));
          const anyQ = answers.some(a => a.partQ && solid(a));
          const keep = answers.filter(a => solid(a) && !(anyQ && a.partQ === false && /^(поиск|шаблон|справочник|легенда|продолжение|о себе: (общее|неудача|мнение|было))/.test(String(a.src)) && !/поиск: (thanks|sorry|bye|compliment|insult|laugh_user|friends_offer|meet_offer|kazakh_speak|gotcha)/.test(String(a.src))));
          // запасные реакции на утверждение не клеим к содержательному ответу на соседнюю часть
          if (keep.some(a => !/^(реакция|приветствие|эхо)/.test(String(a.src)))) for (let k = keep.length - 1; k >= 0; k--) if (/^(реакция: (отказ|поддержка|согласие|выбор)|эхо)/.test(String(keep[k].src))) keep.splice(k, 1);
          else if (keep.some(a => /^эхо/.test(String(a.src)))) for (let k = keep.length - 1; k >= 0; k--) if (/^реакция: (отказ|поддержка|согласие|выбор|смех)/.test(String(keep[k].src))) keep.splice(k, 1);
          if (keep.length && keep.every(a => a.src === 'приветствие')) { const fq = answers.find(a => a.partQ && /^запасной/.test(String(a.src))); if (fq) keep.push(fq); }
          if (keep.length) { answers.splice(0, answers.length, ...keep); const la = keep[keep.length - 1].lastAfter; if (la) st.last = la; }
          else if (answers.every(a => /^запасной/.test(String(a.src)))) answers.splice(0, answers.length - 1);
        }
        out = compose(answers);
        out.text = applyStyle(out.text, answers);
        if (repeated) out.text = vary('rep', ['Опять этот вопрос) ', 'Ты уже спрашивал) ', 'Второй раз спрашиваешь) ']) + out.text;
      }
      const lastAns = st.history.length ? st.history[st.history.length - 1].a : null;
      if (lastAns && out.text === lastAns) { const first = (out.text.match(/^.*?[.!?)](\s|$)/) || [out.text])[0]; const rest = out.text.slice(first.length).trim(); out.text = vary('same', ['Ну я же говорю) ', 'Я же уже сказала) ']) + lc(rest.length > 15 ? rest : first.trim().replace(/[.]$/, '')); }
      if (out.text.length > 300) out.text = cutTo(out.text, 300);
      st.msgShort = false;
      st.lastUserLight = light;
      st.history.push({ u: raw, a: out.text, topic: st.topic, src: out.src });
      return { text: out.text, ms: Math.round((nowMs() - t0) * 10) / 10, len: out.text.length, src: out.src };
    }

    return { respond, reset, get state() { return st; } };
  }

  buildIndex();
  loadModel();
  const PROPER = new Set(('аружан aitu vr it fest figma minecraft ghibli pixar adele coldplay осло токио стамбул норвегия норвегии норвегию караганда караганде караганды астана астане астаны алматы казахстан казахстана байтерек байтереке хан шатыр шатыре пломбир пломбира айгерим айгерим арман арману гульнара ерлан ерланқызы роза-апа нурлан миядзаки ван гог кастеев ирина кайратовна кайратовны скриптонит тоторо тихиро самарканд самарканде турция турции анталья анталье узбекистан наурыз есиля есиль экспо тьюринг алан толстой пушкин достоевский булгаков ауэзов абай абая гагарин байконур юпитер марс марсе земля солнце луна эверест нил амазонка россия евразия байкал балхаш каспий медеу шымбулак арбат леонардо роулинг белл эдисон ньютон мэри диана диану дианой каркаралинском нур алем ботанический ent ент «унесённые «друзей» «друзья» «головоломку «маленький «путь «к').split(' '));
  for (const v of Object.values(DATA.capitals)) PROPER.add(v.toLowerCase());
  for (const w of 'касым-жомарт токаев мухтар ауэзов абай пушкин толстой достоевский булгаков гагарин эверест хан-тенгри миядзаки шопен арман айгерим пломбир гульнара ерлан роза-апа медеу байтерек хан шатыр сәлем қалайсың рахмет'.split(' ')) PROPER.add(w);
  {
    const all = [];
    for (const it of INTENTS) for (const k of ['a', 'why', 'more', 'confirm', 'pickText', 'one', 'yn', 'dislike', 'liked', 'since']) { const v = it[k]; if (Array.isArray(v)) all.push(...v); else if (typeof v === 'string') all.push(v); }
    for (const k of ['explain', 'advice', 'social']) for (const x of DATA[k] || []) all.push(x.a);
    for (const t of all) for (const m of t.matchAll(/(?<=[а-яёa-z0-9,]\s)([А-ЯЁA-Z][а-яёa-z-]+)/g)) PROPER.add(m[1].toLowerCase());
    for (const w of ['не', 'да', 'нет', 'а', 'и', 'но', 'это', 'так', 'там', 'тут', 'как', 'что', 'когда', 'потом', 'тогда', 'здравствуйте', 'пап', 'доктор', 'мяу', 'мяу-мяу']) PROPER.delete(w);
  }
  return { createSession, _internals: { stem, lightNorm, correctText, classify: t => classify(t, null), toExpr, dl, hashFeats, nnPredict, hasModel: () => !!NN } };
});
