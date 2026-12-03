#!/usr/bin/env python3
"""Сборка двух производных файлов из исходников репозитория.

  python3 tools/build.py

1. dist/saya.html — вся Аружан одним файлом: index.html, в который вписаны
   saya-words.js, saya-data.js, saya-model.js и saya-engine.js. Открывается
   двойным щелчком, офлайн, удобно переслать или положить на флешку.
2. docs/presentation/presentation.html — слайды защиты одной страницей
   (стрелки ← → или пробел листают, P — печать в PDF) и
   docs/presentation/README.md — текст слайдов с заметками докладчика.

Скрипт использует только стандартную библиотеку Python.
"""
import html
import json
import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parent.parent


def build_single():
    src = (ROOT / "index.html").read_text(encoding="utf-8")

    def inline(m):
        code = (ROOT / m.group(1)).read_text(encoding="utf-8")
        code = code.replace("</script", "<\\/script")
        return "<script>\n" + code + "\n</script>"

    out = re.sub(r'<script src="([^"]+)"></script>', inline, src)
    if re.search(r'<script src="[^"]+"></script>', out):
        raise SystemExit("остались внешние <script src>")
    dest = ROOT / "dist" / "saya.html"
    dest.parent.mkdir(exist_ok=True)
    dest.write_text(out, encoding="utf-8")
    print(f"dist/saya.html: {dest.stat().st_size // 1024} КБ")


def strip_tags(s):
    s = re.sub(r"<br\s*/?>", " ", s)
    s = re.sub(r"<[^>]+>", "", s)
    return re.sub(r"\s+", " ", html.unescape(s)).strip()


def build_presentation():
    pdir = ROOT / "docs" / "presentation"
    deck = json.loads((pdir / "deck.json").read_text(encoding="utf-8"))
    css = (pdir / "deck.css").read_text(encoding="utf-8")
    fonts = "".join(
        f'<link rel="stylesheet" href="{f["href"]}">' for f in deck.get("faces", {}).values()
    )
    slides, outline = [], [f"# {deck['title']}", "",
                           "Исходники слайдов — `slides/*.html` и `deck.css`; одной страницей — "
                           "`presentation.html` (собирается `python3 tools/build.py`). "
                           "Ниже — заголовки и заметки докладчика (тайминг около 5 минут).", ""]
    for i, name in enumerate(deck["order"], 1):
        frag = (pdir / "slides" / f"{name}.html").read_text(encoding="utf-8")
        note = re.search(r"<aside>(.*?)</aside>", frag, re.S)
        title = re.search(r"<h[12][^>]*>(.*?)</h[12]>", frag, re.S)
        outline += [f"## {i}. {strip_tags(title.group(1)) if title else name}", ""]
        if note:
            outline += ["> " + strip_tags(note.group(1)), ""]
        slides.append(re.sub(r"<aside>.*?</aside>", "", frag, flags=re.S))

    page = f"""<!DOCTYPE html>
<html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{html.escape(deck['title'])}</title>
{fonts}
<style>
{css}
html,body{{margin:0;background:#0c0f1c;}}
.stage{{width:1920px;height:1080px;transform-origin:0 0;position:relative;overflow:hidden;margin:0 auto;}}
.stage>section{{width:1920px;height:1080px;position:absolute;inset:0;display:none;}}
.stage>section.on{{display:flex;}}
.hint{{position:fixed;right:16px;bottom:12px;color:#B9C3D6;font:14px Inter,Arial,sans-serif;opacity:.7}}
@media print{{
  @page{{size:1920px 1080px;margin:0}}
  .stage{{transform:none!important;width:auto;height:auto}}
  .stage>section{{display:flex!important;position:relative;page-break-after:always}}
  .hint{{display:none}}
}}
</style></head><body>
<div class="stage" id="stage">
{"".join(slides)}
</div>
<div class="hint">← → листать · P — печать в PDF</div>
<script>
const st=document.getElementById('stage'),ss=[...st.querySelectorAll(':scope>section')];
let i=Math.max(0,Math.min(ss.length-1,(parseInt(location.hash.slice(1))||1)-1));
function show(){{ss.forEach((s,k)=>s.classList.toggle('on',k===i));location.hash=i+1;}}
function fit(){{const k=Math.min(innerWidth/1920,innerHeight/1080);st.style.transform='scale('+k+')';
  st.style.marginLeft=((innerWidth-1920*k)/2)+'px';st.style.marginTop=((innerHeight-1080*k)/2)+'px';st.style.marginRight='0';}}
addEventListener('keydown',e=>{{if(['ArrowRight','PageDown',' '].includes(e.key))i=Math.min(ss.length-1,i+1);
  else if(['ArrowLeft','PageUp'].includes(e.key))i=Math.max(0,i-1);else if(e.key==='p'||e.key==='P')print();else return;
  e.preventDefault();show();}});
addEventListener('click',()=>{{i=Math.min(ss.length-1,i+1);show();}});
addEventListener('hashchange',()=>{{const n=(parseInt(location.hash.slice(1))||1)-1;if(n!==i&&ss[n]){{i=n;show();}}}});
addEventListener('resize',fit);fit();show();
</script>
</body></html>
"""
    (pdir / "presentation.html").write_text(page, encoding="utf-8")
    (pdir / "README.md").write_text("\n".join(outline), encoding="utf-8")
    print(f"docs/presentation/presentation.html: {len(slides)} слайдов")


if __name__ == "__main__":
    build_single()
    build_presentation()
