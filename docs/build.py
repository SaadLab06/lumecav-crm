# -*- coding: utf-8 -*-
import re, os, io, sys, html as H, markdown
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8')

HERE = os.path.dirname(os.path.abspath(__file__))
os.chdir(HERE)
P = "phases/"
SLICES = [
    ("A",  P+"phase-A-order-and-payment.md",          "Phase A",   "Order and payment",                   "Steps 1-25"),
    ("B1", P+"phase-B1-reception-and-qc.md",          "Phase B1",  "Reception and QC, existing products",  "Steps 26-52"),
    ("B2", P+"phase-B2-new-products-and-naming.md",   "Phase B2",  "New products, naming, labels",         "Steps 53-80"),
    ("CD", P+"phase-CD-publishing-and-stock.md",      "Phase C+D", "Publishing and stock placement",       "Steps 81-99"),
    ("E",  P+"phase-E-sales-and-stockouts.md",        "Phase E",   "Sales, movements, stockouts",          "Steps 100-116"),
    ("MK", P+"mockup-maquette-31.md",                 "Mockup",    "The clickable prototype",              "21 screens A-U"),
]

def md2html(text):
    """Convert markdown to HTML, pulling mermaid fences out first."""
    blocks = []
    def stash(m):
        blocks.append(m.group(1))
        return f"\n\nMERMAIDPLACEHOLDER{len(blocks)-1}\n\n"
    text = re.sub(r'```mermaid\n(.*?)```', stash, text, flags=re.S)
    out = markdown.markdown(text, extensions=['tables', 'fenced_code', 'sane_lists'])
    for i, b in enumerate(blocks):
        out = out.replace(f'<p>MERMAIDPLACEHOLDER{i}</p>',
                          f'<div class="graphwrap"><div class="graphbar">'
                          f'<span>Flow graph</span>'
                          f'<button class="zoom" onclick="fs(this)">Fullscreen</button></div>'
                          f'<pre class="mermaid">{H.escape(b)}</pre></div>')
    return out

parts, nav = [], []
for key, fn, phase, subtitle, rng in SLICES:
    if not os.path.exists(fn):
        continue
    body = open(fn, encoding='utf-8').read()
    # demote headings one level so the section h2 is the phase itself
    body = re.sub(r'^## ', '### ', body, flags=re.M)
    # drop the agent's own top-level title: the section h2 already states phase and range
    body = re.sub(r'\A\s*#(?!#) .*?\n', '', body)
    # keep the provenance line but mark it up small instead of as body copy
    body = re.sub(r'^(\*\*)?Source(\*\*)?\s*:(.*)$', r'<p class="prov">Source:\3</p>',
                  body, count=1, flags=re.M)
    nav.append(f'<a href="#s{key}"><b>{phase}</b><span>{subtitle}</span><em>{rng}</em></a>')
    parts.append(
        f'<section id="s{key}"><h2>{phase}<small>{rng}</small></h2>'
        f'<p class="lede">{subtitle}</p>{md2html(body)}</section>')

dict_html = md2html(open('dictionary.md', encoding='utf-8').read()) if os.path.exists('dictionary.md') else ''
if dict_html:
    nav.append('<a href="#sDICT"><b>Data dictionary</b><span>Numbered fields, reconstructed</span><em>41 fields</em></a>')
    parts.append(f'<section id="sDICT">{re.sub(r"^<h1", "<h2", dict_html)}</section>')

tpl = open('template.html', encoding='utf-8').read()
out = tpl.replace('<!--NAV-->', '\n'.join(nav)).replace('<!--BODY-->', '\n'.join(parts))
dest = "brief.html"   # written next to this script, which chdir'd to its own folder
open(dest, 'w', encoding='utf-8').write(out)
print("wrote", dest, os.path.getsize(dest), "bytes;", len(parts), "sections")
