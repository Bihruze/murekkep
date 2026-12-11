#!/usr/bin/env python3
# Windows sürümünün internetsiz sözlük verisini üretir → windows/resources/dict/
#
# Girdiler (indirip yolu ver):
#   --freedict  FreeDict eng-tur 0.3 kaynak klasörü (ingtur-ing.utf8 + ingtur-tur.utf8)
#               https://download.freedict.org/dictionaries/eng-tur/0.3/freedict-eng-tur-0.3.src.tar.xz   (GPL-2.0+)
#   --wikdict   WikDict SQLite klasörü (en-tr.sqlite3, tr-en.sqlite3)
#               https://download.wikdict.com/dictionaries/sqlite/2/en-tr.sqlite3 ve tr-en.sqlite3        (CC BY-SA)
#   --kaikki    Türkçe Vikisözlük çıkarımı (wiktextract, kaikki.org) JSONL
#               https://kaikki.org/trwiktionary/Türkçe/kaikki.org-dictionary-Türkçe.jsonl                (CC BY-SA)
#
# Çıktılar:
#   freedict-eng-tur.json.gz : {"en": {başsözcük: metin}, "tr": {türkçe: "house, home, …"}}   (GPL-2.0+)
#   vikisozluk.json.gz       : {"trdef": {sözcük: tanım}, "forms": {çekimli: [kök…]},
#                               "tren": {sözcük: "house, home"}, "entr": {headword: "ev, hane (human abode) · …"}}  (CC BY-SA)
#
# Kullanım: python3 -I build-dict.py --freedict DİZİN --wikdict DİZİN --kaikki DOSYA --out ../resources/dict
import argparse, collections, gzip, json, os, re, sqlite3

ap = argparse.ArgumentParser()
ap.add_argument('--freedict', required=True)
ap.add_argument('--wikdict', required=True)
ap.add_argument('--kaikki', required=True)
ap.add_argument('--out', required=True)
a = ap.parse_args()

def tr_lower(s):
    return s.replace('I', 'ı').replace('İ', 'i').lower()

def ws(s):
    return re.sub(r'\s+', ' ', s).strip()

def dump(path, obj):
    raw = json.dumps(obj, ensure_ascii=False, separators=(',', ':'), sort_keys=True).encode('utf-8')
    with open(path, 'wb') as f:
        with gzip.GzipFile(fileobj=f, mode='wb', compresslevel=9, mtime=0) as g:
            g.write(raw)
    print(os.path.basename(path), len(raw), '→', os.path.getsize(path))

# ---------- FreeDict eng-tur (gtksozluk2, Mehmet Ali Vardar) ----------
def read_lines(p):
    with open(p, encoding='utf-8', newline='') as f:
        return [l.replace('﻿', '').rstrip('\r\n') for l in f.read().split('\n')]

ing = read_lines(os.path.join(a.freedict, 'ingtur-ing.utf8'))
tur = read_lines(os.path.join(a.freedict, 'ingtur-tur.utf8'))
assert abs(len(ing) - len(tur)) <= 1, (len(ing), len(tur))
en = collections.OrderedDict()
for e, t in zip(ing, tur):
    e = ws(e); t = ws(t.replace('\x95', "'"))
    if not e or not t:
        continue
    en.setdefault(e.lower(), [])
    if t not in en[e.lower()]:
        en[e.lower()].append(t)
en_txt = {k: ' ◆ '.join(v) for k, v in en.items()}

# Ters dizin: Türkçe karşılık → İngilizce başsözcükler (yalnızca kısa, temiz karşılıklar)
rev = collections.defaultdict(dict)
for k, v in en.items():
    if not re.fullmatch(r"[a-z][a-z' -]*", k):
        continue
    for hi, t in enumerate(v):
        for si, sense in enumerate(t.split(';')):
            for ii, item in enumerate(sense.split(',')):
                item = re.sub(r'\([^)]*\)', ' ', item)
                item = ws(item).strip(' .:!?')
                if not item or len(item) < 2 or len(item.split()) > 3 or re.search(r'[^\w\sçğıöşüâîû\'-]', item):
                    continue
                key = tr_lower(item)
                score = hi * 100 + si * 10 + ii + len(k) / 100
                if k not in rev[key] or rev[key][k] > score:
                    rev[key][k] = score
rev_txt = {}
for key, m in rev.items():
    words = sorted(m, key=lambda w: m[w])[:8]
    rev_txt[key] = ', '.join(words)
dump(os.path.join(a.out, 'freedict-eng-tur.json.gz'), {'en': en_txt, 'tr': rev_txt})

# ---------- WikDict (Vikisözlük çeviri tabloları) ----------
entr = {}
tren = collections.defaultdict(dict)   # tr → {en: puan}
con = sqlite3.connect('file:' + os.path.join(a.wikdict, 'en-tr.sqlite3') + '?mode=ro', uri=True)
rows = con.execute('SELECT written_rep, sense, trans_list, coalesce(score,0), coalesce(importance,0) FROM translation '
                   'ORDER BY written_rep, importance DESC, score DESC').fetchall()
groups = collections.OrderedDict()
for w, sense, tl, score, imp in rows:
    if not w or not tl:
        continue
    trans = [ws(x) for x in str(tl).split('|') if ws(x)]
    g = groups.setdefault(w.lower(), [])
    g.append((float(score or 0), ws(sense or ''), trans))
    for i, t in enumerate(trans):
        if len(t.split()) <= 3 and not t.startswith('-'):
            k = tr_lower(t)
            s = float(score or 0) * (float(imp or 0) + 0.01) / (i + 1)
            tren[k][w] = max(tren[k].get(w, 0), s)
for w, g in groups.items():
    g.sort(key=lambda x: -x[0])
    by = collections.OrderedDict()   # aynı karşılıklar → anlamlar tek parçada
    for _, sense, trans in g:
        ss = by.setdefault(', '.join(trans), [])
        if sense and sense not in ss:
            ss.append(sense)
    parts = [t + (f' ({"; ".join(ss[:3])})' if ss else '') for t, ss in list(by.items())[:8]]
    entr[w] = ' · '.join(parts)
con.close()

tren_txt = {}
con = sqlite3.connect('file:' + os.path.join(a.wikdict, 'tr-en.sqlite3') + '?mode=ro', uri=True)
direct = collections.defaultdict(list)
for w, tl in con.execute('SELECT written_rep, trans_list FROM translation ORDER BY written_rep, importance DESC'):
    if not w or not tl:
        continue
    for t in str(tl).split('|'):
        t = ws(t)
        if t and t not in direct[tr_lower(w)]:
            direct[tr_lower(w)].append(t)
con.close()
for k in set(direct) | set(tren):
    out = list(direct.get(k, []))
    for e in sorted(tren.get(k, {}), key=lambda e: -tren[k][e]):
        if e not in out and e.lower() not in [o.lower() for o in out]:
            out.append(e)
    tren_txt[k] = ', '.join(out[:10])

# ---------- Türkçe Vikisözlük (tek dilli tanımlar + çekimli biçim → kök) ----------
POS = {'noun': 'ad', 'verb': 'fiil', 'adj': 'sıfat', 'adv': 'zarf', 'name': 'özel ad', 'pron': 'zamir',
       'phrase': 'deyim', 'proverb': 'atasözü', 'abbrev': 'kısaltma', 'intj': 'ünlem', 'suffix': 'sonek',
       'prefix': 'önek', 'conj': 'bağlaç', 'postp': 'edat', 'num': 'sayı', 'det': 'belirleyici', 'particle': 'edat'}
defs = collections.defaultdict(list)    # sözcük → [(tür, [tanım])]
forms = collections.defaultdict(list)
with open(a.kaikki, encoding='utf-8') as f:
    for line in f:
        o = json.loads(line)
        w = o.get('word') or ''
        if not w or len(w) > 60:
            continue
        key = tr_lower(w)
        gl = []
        for s in o.get('senses', []):
            tags = s.get('tags') or []
            if 'form-of' in tags:
                for fo in s.get('form_of') or []:
                    lem = tr_lower(fo.get('word') or '')
                    if lem and lem != key and lem not in forms[key]:
                        forms[key].append(lem)
                continue
            g = [ws(x) for x in (s.get('glosses') or []) if ws(x)]
            if not g or 'no-gloss' in tags:
                continue
            t = ': '.join(g).rstrip(' :')
            if t and t not in gl:
                gl.append(t)
        if gl:
            defs[key].append((POS.get(o.get('pos'), ''), gl))

trdef = {}
for k, groups_ in defs.items():
    # birden çok sözcük türü: en çok anlamı olan önce
    groups_ = sorted(groups_, key=lambda x: -len(x[1]))
    out, total = [], 0
    for gi, (pos, gl) in enumerate(groups_):
        gl = gl[:6]
        body = gl[0] if len(gl) == 1 else ' '.join(f'{i + 1} {x}' for i, x in enumerate(gl))
        out.append((f'{pos}: ' if gi and pos else '') + body)
        total += len(body)
        if total > 700 or gi == 3:
            break
    trdef[k] = ' ◆ '.join(out)
forms = {k: v[:3] for k, v in forms.items()}
dump(os.path.join(a.out, 'vikisozluk.json.gz'), {'trdef': trdef, 'forms': forms, 'tren': tren_txt, 'entr': entr})
print('en', len(en_txt), 'rev', len(rev_txt), 'entr', len(entr), 'tren', len(tren_txt), 'trdef', len(trdef), 'forms', len(forms))
