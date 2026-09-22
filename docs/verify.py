# -*- coding: utf-8 -*-
import re,io,sys,html,glob,os
sys.stdout=io.TextIOWrapper(sys.stdout.buffer,encoding='utf-8')
h=open(r"E:\Saad\Lumecav\docs\brief.html",encoding='utf-8').read()
ok=True
def c(l,v,e=""):
    global ok; ok&=bool(v); print(("PASS " if v else "FAIL ")+l+(f" :: {e}" if e!="" else ""))
c("no placeholders","MERMAIDPLACEHOLDER" not in h)
c("no template slots","<!--NAV-->" not in h and "<!--BODY-->" not in h)
g=re.findall(r'<pre class="mermaid">(.*?)</pre>',h,re.S)
c("6 graphs",len(g)==6,len(g))
secs=re.findall(r'<section id="(\w+)"',h); navs=re.findall(r'<a href="#(\w+)"',h)
c("8 sections",len(secs)==8,secs)
c("nav matches sections",set(navs)==set(secs),set(navs)^set(secs))
c("exactly 1 h1",len(re.findall(r'<h1>',h))==1,len(re.findall(r'<h1>',h)))
c("no em dash in brief",h.count('\u2014')==0,h.count('\u2014'))
for t in ['section','table','div','pre']:
    o=len(re.findall(r'<'+t+r'[ >]',h)); cl=h.count('</'+t+'>')
    c(f"<{t}> balanced",o==cl,f"{o}/{cl}")
for stale,label in [('v2-56-2','old spec filename'),('maquette-25','old mockup filename'),
                    ('117 numbered steps','old step count')]:
    c(f"no stale ref: {label}", stale not in h, stale)
c("mentions v58",'v2-58-2' in h)
c("mentions maquette 31",'maquette-31' in h)
c("116 steps stated",'116</b><span>numbered steps' in h)
c("new step 79 called out",'Échantillons évalués' in h)
print("\n--- mermaid lint ---")
for i,x in enumerate(g,1):
    s=html.unescape(x); errs=[]
    if not re.match(r'\s*flowchart\s+(LR|TD|TB)',s): errs.append("no header")
    for a,b in [('[',']'),('{','}'),('(',')')]:
        if s.count(a)!=s.count(b): errs.append(f"unbalanced {a}{b} {s.count(a)}/{s.count(b)}")
    for lbl in re.findall(r'\[([^\]]*)\]',s):
        if ('(' in lbl or ')' in lbl) and not (lbl.startswith('"') and lbl.endswith('"')):
            errs.append(f"unquoted parens: {lbl[:40]}")
    nodes=len(set(re.findall(r'\b([A-Za-z]\w*)\s*[\[\{\(]',s)))
    if errs: ok=False
    print(("PASS " if not errs else "FAIL ")+f"graph {i}: {nodes} nodes"+("" if not errs else " :: "+"; ".join(errs[:2])))
files=glob.glob('slice-*.md')+[r"E:\Saad\Lumecav\CLAUDE.md",r"E:\Saad\Lumecav\docs\changelog.md",r"E:\Saad\Lumecav\docs\dictionary.md"]
for f in files:
    n=open(f,encoding='utf-8').read().count('\u2014')
    c("no em dash in "+os.path.basename(f),n==0,n)
print(f"\nsize {len(h.encode()):,} bytes")
print("FINAL:","OK" if ok else "NEEDS FIX")
