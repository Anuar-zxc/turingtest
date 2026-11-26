// быстрый ручной прогон: node try.cjs "реплика 1" "реплика 2" ...
const E = require('../saya-engine.js');
const s = E.createSession({ now: () => new Date('2026-12-04T15:20:00+05:00') });
for (const q of process.argv.slice(2)) { const r = s.respond(q); console.log(`> ${q}\n  ${r.text}   [${r.src.join(' | ')}; ${r.ms}мс]`); }
