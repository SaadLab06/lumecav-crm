# -*- coding: utf-8 -*-
"""Assemble the end-to-end test guide: GUIDE.md and guide.html. Run: python docs/test-e2e/build.py"""
import re, os, io, sys, html as H, markdown
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8')

HERE = os.path.dirname(os.path.abspath(__file__))
os.chdir(HERE)
PARTS = [
    ("intro", "00-intro.md",              "Start here",      "Setup, files, diagrams"),
    ("p1",    "parts/01-steps-1-70.md",   "Steps 1 to 70",   "Order, payment, reception, naming"),
    ("p2",    "parts/02-steps-71-116.md", "Steps 71 to 116", "Page, prices, stock, sales"),
]


def md2html(text):
    """Markdown to HTML with mermaid fences kept as <pre class=mermaid> (same as docs/build.py)."""
    blocks = []
    def stash(m):
        blocks.append(m.group(1))
        return f"\n\nMERMAIDPLACEHOLDER{len(blocks)-1}\n\n"
    text = re.sub(r'```mermaid\n(.*?)```', stash, text, flags=re.S)
    out = markdown.markdown(text, extensions=['tables', 'fenced_code', 'sane_lists', 'toc'])
    for i, b in enumerate(blocks):
        out = out.replace(f'<p>MERMAIDPLACEHOLDER{i}</p>',
                          '<div class="graphwrap"><div class="graphbar"><span>Diagram</span>'
                          '<button class="zoom" onclick="fs(this)">Fullscreen</button></div>'
                          f'<pre class="mermaid">{H.escape(b)}</pre></div>')
    return out


def checkboxes(out, key):
    """Turn '[ ] ...' list items into saved checkboxes, and 'Notes: ____' into a saved text field.
    Ids are section + heading id + running index under that heading, so they survive rebuilds
    as long as the step headings do not change."""
    res, head, n = [], 'top', 0
    # Python-Markdown folds "- [ ] Pass" into the previous bullet when that bullet wraps, so the
    # box also appears inline as "\n- [ ] ": convert both forms.
    for tok in re.split(r'(<h[2-4][^>]*>|<li>\[ \] |\n- \[ \] )', out):
        m = re.match(r'<h[2-4][^>]*id="([^"]+)"', tok)
        if m:
            head, n = m.group(1), 0
        if tok in ('<li>[ ] ', '\n- [ ] '):
            n += 1
            box = f'<input type="checkbox" data-k="{key}/{head}/{n}"> '
            tok = f'<li class="chk">{box}' if tok.startswith('<li>') else f'<br>{box}'
        res.append(tok)
    out = ''.join(res)
    return re.sub(r'Notes:\s*_+', lambda m: '<input class="note" placeholder="Notes">', out)


md_all, nav, sections = [], [], []
for key, fn, title, sub in PARTS:
    if not os.path.exists(fn):
        print("missing", fn); continue
    body = open(fn, encoding='utf-8').read()
    md_all.append(body)
    nav.append(f'<a href="#s{key}"><b>{title}</b><span>{sub}</span></a>')
    body = re.sub(r'\A\s*#(?!#) .*?\n', '', body)   # the section h2 replaces the file's own title
    sections.append(f'<section id="s{key}"><h2>{title}</h2>{checkboxes(md2html(body), key)}</section>')

open('GUIDE.md', 'w', encoding='utf-8').write('\n\n---\n\n'.join(md_all))

tpl = open('../template.html', encoding='utf-8').read()
head = tpl[:tpl.index('<body>')].replace('<title>LUMECAV CRM Brief</title>', '<title>LUMECAV Test Guide</title>')
head = head.replace('</style>', """
li.chk{list-style:none;margin-left:-22px}
li.chk input[type=checkbox]{transform:scale(1.3);margin-right:8px;accent-color:#2e7d4f}
input.note{width:min(420px,70%);font:inherit;padding:3px 8px;border:1px solid var(--line);border-radius:6px;background:var(--card);color:var(--ink)}
#prog{margin:10px 0 0;font-size:13px;color:var(--muted)} #prog b{color:var(--green)}
#prog button{margin-top:6px;font:inherit;font-size:12px;background:none;border:1px solid var(--line);border-radius:6px;padding:2px 8px;cursor:pointer;color:var(--muted)}
</style>""")
tail = tpl[tpl.index('<script src="https://cdn.jsdelivr.net/npm/mermaid'):]
tail = tail.replace('</body>', """<script>
// ponytail: ticks live in this browser's localStorage only; export by copying notes if they must be shared.
(function(){
  var K='lumecav-e2e:', boxes=[].slice.call(document.querySelectorAll('input[data-k]'));
  function get(k){try{return localStorage.getItem(K+k)}catch(e){return null}}
  function put(k,v){try{v==null?localStorage.removeItem(K+k):localStorage.setItem(K+k,v)}catch(e){}}
  function prog(){var d=boxes.filter(function(b){return b.checked}).length;
    document.getElementById('pn').textContent=d+' / '+boxes.length;}
  boxes.forEach(function(b){
    var note=b.parentNode.querySelector('input.note');
    b.checked=get(b.dataset.k)==='1';
    b.onchange=function(){put(b.dataset.k,b.checked?'1':null);prog();};
    if(note){note.value=get(b.dataset.k+'#n')||'';note.oninput=function(){put(b.dataset.k+'#n',note.value||null);};}
  });
  document.getElementById('pr').onclick=function(){
    if(!confirm('Clear every tick and note on this page?'))return;
    boxes.forEach(function(b){put(b.dataset.k,null);put(b.dataset.k+'#n',null);b.checked=false;
      var n=b.parentNode.querySelector('input.note');if(n)n.value='';});prog();};
  prog();
})();
</script>
</body>""")

page = (head + '<body>\n<div class="shell">\n<aside>\n'
        '<h1>LUMECAV CRM<span>End-to-end test guide</span></h1>\n'
        '<div id="prog">Passed: <b id="pn">0</b><br><button id="pr">Reset ticks</button></div>\n'
        '<nav id="nav">\n' + '\n'.join(nav) + '\n</nav>\n</aside>\n<main>\n'
        + '\n'.join(sections) + '\n</main>\n</div>\n\n' + tail)
open('guide.html', 'w', encoding='utf-8').write(page)
print("wrote GUIDE.md and guide.html,", len(sections), "sections,",
      page.count('data-k='), "checkboxes,", page.count('class="mermaid"'), "diagrams")
