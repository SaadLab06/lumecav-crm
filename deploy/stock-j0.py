#!/usr/bin/env python3
"""
J0 stock import tool for LUMECAV CRM.

Reads Lukasz's label workbook (B2-stock-etiquettes-v3.xlsx, or the copy he returns) and
generates ONE SQL file that, in a single transaction:
  1. refuses if J0 already ran or if any of its label IDs already exists;
  2. upserts public.reference for each product;
  3. inserts one public.sachet row per label of the "Étiquettes" sheet, Au box, with its
     Emplacement (which names Box 1 or Box 2) and plan_id 'J0', so the first box plan never
     lists them as "à déposer";
  4. prints four listings: what it inserted, per place (to compare with the dry run); the
     bags already in the CRM that J0 counts too; the validated lines J0 counts without bags;
     the names that differ only by case or spacing from a Réf. CBDOO already in the CRM;
  5. then EITHER (rehearsal, the default) rolls everything back, OR (psql -v executer_j0=1)
     calls app.j0_stock(<date>, 'Lukasz') and commits. Both runs print the same listings,
     so the import's output records what J0 counted.

The "Par produit" sheet is the cross-check: per product row, its Premier ID..Dernier ID range,
its count and how many bags sit at Box 1 and Box 2 must match the "Étiquettes" rows. Its
"Ramenés au local, hors liste" bags carry no label: J0 cannot count them (stock pipeline v10,
column 20: J0 is the sum of the labelled bags), so they are reported and nothing is written.

Optionally reads a 'Sacs à part' sheet for separately weighed bags (small bud, trim, or
remainder bags, and the labels printed without a weight).

Label IDs from S-1401 up belong to the CRM (supabase/migrations/0738_sachet_numero.sql,
counter public._compteur 'sachet'): a workbook that reaches them is refused.

Usage (deploy/stock-j0.md is the runbook):
  python deploy/stock-j0.py [WORKBOOK] --date 2026-10-20 --dry-run
  python deploy/stock-j0.py [WORKBOOK] --date 2026-10-20 --expect-bags 889 --expect-grams 265000
  python deploy/stock-j0.py [WORKBOOK] --date 2026-10-20 --taux taux.csv
  python deploy/stock-j0.py --selftest
WORKBOOK defaults to docs/reference/sources/B2-stock-etiquettes-v3.xlsx.
"""

import argparse
import csv
import hashlib
import re
import shutil
import sys
import tempfile
import unicodedata
from datetime import date, datetime
from pathlib import Path

try:
    import openpyxl
except ImportError:
    print("ERROR: openpyxl not installed. Run: pip install openpyxl", file=sys.stderr)
    sys.exit(1)

DEFAULT_XLSX = (
    Path(__file__).parent.parent
    / "docs" / "reference" / "sources" / "B2-stock-etiquettes-v3.xlsx"
)
DEFAULT_SQL = Path(__file__).parent / "stock-j0.sql"
DEFAULT_SQL_LOCAL = Path(__file__).parent / "stock-j0-local.sql"

# First bag number the CRM hands out (0738_sachet_numero.sql: public._compteur 'sachet'
# starts at 1400, so the first new bag is S-1401). Pre-printed labels must stay below it.
CRM_FLOOR = 1401
# plan_id of the bags J0 puts at the box: already in place, never "à déposer" (0739).
PLAN_J0 = "J0"

ID_RE = re.compile(r"^S-(\d{4,})$")
# A line break (Alt+Enter in a cell) or any other control character.
CONTROLE_RE = re.compile(r"[\x00-\x1f\x7f-\x9f]")
VALID_SAP_TYPES = {"small bud", "trim", "reste"}
# sachet.special column values
SPECIAL_COL = {"small bud": "smallbud", "trim": "trim"}
BOXES = (1, 2)


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def id_to_int(s: str) -> int:
    m = ID_RE.match(s or "")
    if not m:
        raise ValueError(f"not a label ID: {s!r}")
    return int(m.group(1))


def int_to_id(n: int) -> str:
    return f"S-{n:04d}"


def sql_lit(v) -> str:
    if v is None:
        return "NULL"
    return "'" + str(v).replace("'", "''") + "'"


def commentaire(texte) -> str:
    """Workbook text for a `--` comment line: a line break there would end the comment."""
    return CONTROLE_RE.sub(" ", str(texte))


def norm(texte) -> str:
    """Lower case, no accents, single spaces: for headers and Sacs à part types."""
    t = unicodedata.normalize("NFKD", str(texte or ""))
    t = "".join(c for c in t if not unicodedata.combining(c))
    return " ".join(t.lower().replace("_", " ").replace("-", " ").split())


def texte(v):
    """A cell as trimmed text, None when empty. 4446.0 typed as a number reads '4446'."""
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    s = str(v).strip() if v is not None else ""
    return s or None


def to_int(v):
    """(value, problem). None and '' are empty (value None, no problem); '12' is 12."""
    if v is None or (isinstance(v, str) and not v.strip()):
        return None, None
    if isinstance(v, bool):
        return None, f"{v!r} is not a number"
    if isinstance(v, (int, float)):
        if float(v) != int(v):
            return None, f"{v!r} is not a whole number"
        return int(v), None
    try:
        f = float(str(v).strip().replace(",", "."))
    except ValueError:
        return None, f"{v!r} is not a number"
    if f != int(f):
        return None, f"{v!r} is not a whole number"
    return int(f), None


def sha256_of(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


# ---------------------------------------------------------------------------
# Data loading
# ---------------------------------------------------------------------------

def _sheet(wb, name):
    """The sheet whose name reads `name` once accents and case are dropped, or None."""
    return next((wb[n] for n in wb.sheetnames if norm(n) == name), None)


# Columns are found by their header, so a column moved or inserted by hand is still read
# right. A header missing, or matched by two columns, is refused. {key: words the header
# must hold, as whole words once accents and case are dropped}
ET_COLS = {"id": ("id",), "qr": ("qr",), "produit": ("produit",), "batch": ("batch",),
           "grammage": ("grammage",), "box": ("box",), "emplacement": ("emplacement",)}
PP_COLS = {"produit": ("produit",), "batch": ("batch",), "grammage": ("grammage",), "nb": ("nb", "etiquettes"),
           "premier_id": ("premier", "id"), "dernier_id": ("dernier", "id"),
           "box1": ("coller", "box", "1"), "box2": ("coller", "box", "2"),
           "local": ("ramenes", "local")}
SAP_COLS = {"id": ("id",), "type": ("type",), "poids": ("poids",)}


def find_columns(sheet_name, header, wanted):
    """({key: column index}, problems) for the header row of a sheet."""
    tokens = [set(re.findall(r"[a-z0-9]+", norm(h))) for h in (header or ())]
    cols, problems = {}, []
    for key, words in wanted.items():
        hits = [i for i, t in enumerate(tokens) if set(words) <= t]
        if len(hits) == 1:
            cols[key] = hits[0]
            continue
        problems.append(
            f"  {sheet_name}: {'no column header' if not hits else 'more than one column header'}"
            f" with {' and '.join(repr(w) for w in words)}"
            + (f" (columns {', '.join(chr(65 + i) for i in hits)})" if hits else "")
        )
    return cols, problems


def _rows(ws, wanted):
    """(rows as {key: value} with their sheet row number, header problems)."""
    rows = list(ws.iter_rows(values_only=True))
    cols, problems = find_columns(ws.title, rows[0] if rows else (), wanted)
    out = []
    for numero, row in enumerate(rows[1:], start=2):
        row = tuple(row or ())
        out.append((numero, {k: (row[i] if i < len(row) else None) for k, i in cols.items()}))
    return out, problems


def load_workbook_data(xlsx_path: Path):
    """
    Returns (etiquettes, produits, sacs_a_part, problems).

    etiquettes:  {id -> {id, row, qr, produit, batch, grammage, box, emplacement}}
    produits:    the "Par produit" rows above its Total row, in sheet order
    sacs_a_part: {id -> {type, poids, poids_err}}  from the optional 'Sacs à part' sheet
    problems:    header and cell errors found while reading. A header problem stops the
                 reading there: nothing is returned but the problems.
    """
    wb = openpyxl.load_workbook(str(xlsx_path), read_only=True, data_only=True)
    try:
        sheets = {}
        for name, wanted in (("etiquettes", ET_COLS), ("par produit", PP_COLS), ("sacs a part", SAP_COLS)):
            ws = _sheet(wb, name)
            if ws is None and name != "sacs a part":
                return {}, [], {}, [f"  Sheet {name!r} not found (sheets: {', '.join(wb.sheetnames)})"]
            sheets[name] = _rows(ws, wanted) if ws is not None else ([], [])
    finally:
        wb.close()
    header_problems = [p for _, probs in sheets.values() for p in probs]
    if header_problems:
        return {}, [], {}, header_problems

    problems = []
    etiquettes = {}
    for numero, r in sheets["etiquettes"][0]:
        sid = texte(r["id"])
        if not sid:
            continue
        g, err = to_int(r["grammage"])
        if err:
            problems.append(f"  Étiquettes: {sid} Grammage {err}")
        box, err = to_int(r["box"])
        if err:
            problems.append(f"  Étiquettes: {sid} Box {err}")
        if sid in etiquettes:
            problems.append(f"  Étiquettes: {sid} is on rows {etiquettes[sid]['row']} and {numero}")
        etiquettes[sid] = {
            "id": sid, "row": numero, "qr": texte(r["qr"]), "produit": texte(r["produit"]),
            "batch": texte(r["batch"]), "grammage": g, "box": box,
            "emplacement": texte(r["emplacement"]),
        }

    produits = []
    for numero, r in sheets["par produit"][0]:
        name = texte(r["produit"])
        if name and name.upper() == "TOTAL" and not texte(r["premier_id"]):
            break  # Lukasz's notes follow the Total row (a product named Total has IDs)
        if not name:
            continue
        values = {}
        for key, header in (("grammage", "Grammage (g)"), ("nb", "Nb étiquettes"), ("box1", "À coller Box 1"),
                            ("box2", "À coller Box 2"), ("local", "Ramenés au local, hors liste")):
            v, err = to_int(r[key])
            if err:
                problems.append(f"  {name} (row {numero}): {header} {err}")
            values[key] = v
        produits.append({
            "row": numero, "produit": name, "batch": texte(r["batch"]),
            "premier_id": texte(r["premier_id"]), "dernier_id": texte(r["dernier_id"]),
            **values,
        })

    sacs_a_part = {}
    for _, r in sheets["sacs a part"][0]:
        sid = texte(r["id"])
        if not sid:
            continue
        typ = norm(r["type"]) if r["type"] is not None else None
        if typ == "smallbud":
            typ = "small bud"
        poids, err = to_int(r["poids"])
        if sid in sacs_a_part:
            problems.append(f"  Sacs a part: {sid} is listed twice")
        sacs_a_part[sid] = {"type": typ, "poids": poids, "poids_err": err}

    return etiquettes, produits, sacs_a_part, problems


def load_taux_csv(taux_path: Path) -> dict:
    """
    Load a semicolon-separated CSV with columns Produit;Taux.
    Returns {produit: float}.
    """
    taux = {}
    with taux_path.open(encoding="utf-8-sig") as f:
        reader = csv.DictReader(f, delimiter=";")
        for row in reader:
            produit = row.get("Produit", "").strip()
            taux_raw = row.get("Taux", "").strip().replace(",", ".")
            if not produit or not taux_raw:
                continue
            try:
                taux[produit] = float(taux_raw)
            except ValueError:
                raise ValueError(
                    f"Invalid Taux value for {produit!r}: {taux_raw!r}"
                )
    return taux


# ---------------------------------------------------------------------------
# Validation
# ---------------------------------------------------------------------------

def range_overlap_errors(produits):
    """Two rows whose Premier ID..Dernier ID ranges share a label ID (any names)."""
    spans = []
    for p in produits:
        try:
            start, end = id_to_int(p["premier_id"]), id_to_int(p["dernier_id"])
        except (TypeError, ValueError):
            continue  # reported by validate() with the row's other checks
        if start <= end:
            spans.append((start, end, p))
    errors = []
    for i, (s1, e1, p1) in enumerate(spans):
        for s2, e2, p2 in spans[i + 1:]:
            if s1 <= e2 and s2 <= e1:
                errors.append(
                    f"  {p2['produit']} (row {p2['row']}): range {p2['premier_id']}..{p2['dernier_id']}"
                    f" overlaps {p1['produit']} (row {p1['row']}) {p1['premier_id']}..{p1['dernier_id']}"
                    f" (a label ID belongs to one row only)"
                )
    return errors


def validate(produits, etiquettes, sacs_a_part, taux=None, crm_floor=CRM_FLOOR):
    """
    Returns a list of error strings.
    Every row of Par produit and of Étiquettes is in scope (all-or-nothing, no filter).
    """
    errors = []
    known_products = {p["produit"] for p in produits}
    counted = set()
    errors += range_overlap_errors(produits)

    for p in produits:
        name = p["produit"]
        where = f"{name} (row {p['row']})"

        # The name becomes a Réf. CBDOO: an Alt+Enter line break in the cell is refused.
        if CONTROLE_RE.search(name):
            errors.append(
                f"  {name!r} (row {p['row']}): the product name holds a line break or a control"
                f" character (Alt+Enter in the cell?)"
            )
            continue

        # None = not filled, 0 = valid (no bag there)
        if p["nb"] is None or p["box1"] is None or p["box2"] is None:
            # In v3 these three are COUNTIFS formulas over Étiquettes: a copy saved by a
            # program that does not recalculate keeps no value for them.
            errors.append(
                f"  {where}: Nb étiquettes, À coller Box 1 or À coller Box 2 is empty"
                f" (0 is a valid value; a formula with no saved value reads empty: open the"
                f" file in Excel and save it again)"
            )
            continue
        if min(p["nb"], p["box1"], p["box2"], p["local"] or 0) < 0:
            errors.append(f"  {where}: a count cannot be negative")
            continue
        if p["box1"] + p["box2"] != p["nb"]:
            errors.append(
                f"  {where}: À coller Box 1 ({p['box1']}) + À coller Box 2 ({p['box2']})"
                f" = {p['box1'] + p['box2']}, not Nb étiquettes ({p['nb']})"
            )

        if not p["premier_id"] or not p["dernier_id"]:
            errors.append(f"  {where}: Premier ID or Dernier ID is empty")
            continue
        try:
            start = id_to_int(p["premier_id"])
            end = id_to_int(p["dernier_id"])
        except ValueError as exc:
            errors.append(f"  {where}: {exc} (Premier ID and Dernier ID look like S-0001)")
            continue

        # S-1401 upward is the CRM's own numbering (0738): a pre-printed label there would
        # clash with a bag the CRM prints.
        if end >= crm_floor or start >= crm_floor:
            errors.append(
                f"  {where}: range {p['premier_id']}..{p['dernier_id']} reaches"
                f" {int_to_id(crm_floor)}, the first ID the CRM prints itself"
                f" (label IDs from {int_to_id(crm_floor)} up are reserved)"
            )
            continue

        if end - start + 1 != p["nb"]:
            errors.append(
                f"  {where}: ID range {p['premier_id']}..{p['dernier_id']}"
                f" = {end - start + 1} IDs, expected {p['nb']} (Nb étiquettes)"
            )

        par_box = dict.fromkeys(BOXES, 0)
        special_counts = {"small bud": 0, "trim": 0}

        for n in range(start, end + 1):
            sid = int_to_id(n)
            # One label, one bag: a label counted by two rows would be two bags.
            if sid in counted:
                errors.append(f"  {where}: sachet {sid} is already counted by another row")
                continue
            counted.add(sid)

            et = etiquettes.get(sid)
            if et is None:
                errors.append(f"  {where}: sachet {sid} is not in the Étiquettes sheet")
                continue

            if et["produit"] != name:
                errors.append(
                    f"  {where}: sachet {sid} is listed under {et['produit']!r}"
                    f" in Étiquettes (expected {name!r})"
                )
            # Two rows with one name differ by batch (Fruity Jack 4479 and 4398).
            if et["batch"] != p["batch"]:
                errors.append(
                    f"  {where}: sachet {sid} has Batch {et['batch']!r} in Étiquettes,"
                    f" {p['batch']!r} in Par produit"
                )
            if et["batch"] and CONTROLE_RE.search(et["batch"]):
                errors.append(
                    f"  {where}: sachet {sid} has a line break or a control character"
                    f" in its Batch {et['batch']!r} (Étiquettes)"
                )
            # The QR holds the ID alone (v10 column 19): the scan finds the bag by it.
            if et["qr"] != sid:
                errors.append(f"  {where}: sachet {sid} has Contenu QR {et['qr']!r}, not its ID")

            if et["box"] in BOXES:
                par_box[et["box"]] += 1
                empl = et["emplacement"]
                if empl and not re.match(rf"box {et['box']}\b", norm(empl)):
                    errors.append(
                        f"  {where}: sachet {sid} is at Box {et['box']} but its Emplacement"
                        f" reads {empl!r}"
                    )
            else:
                errors.append(f"  {where}: sachet {sid} has Box {et['box']!r} (must be 1 or 2)")

            # Weight: from Étiquettes, or weighed in Sacs a part
            grammage = et["grammage"]
            sap = sacs_a_part.get(sid)
            if grammage is not None and grammage <= 0:
                errors.append(
                    f"  {where}: sachet {sid} has Grammage {grammage} in Étiquettes"
                    f" (must be more than 0; if unknown, leave it empty and weigh the bag"
                    f" in 'Sacs a part')"
                )
            if grammage is None and sap is None:
                errors.append(
                    f"  {where}: sachet {sid} has no Grammage in Étiquettes"
                    f" and no entry in 'Sacs a part'"
                    f" (weigh it and list it there, type reste)"
                )

            # Sacs a part entry validation. A bag listed there is weighed: its Poids pese is
            # required even when the label has a printed Grammage, never replaced by it.
            if sap is not None:
                typ = sap.get("type")
                if sap.get("poids_err"):
                    errors.append(f"  {where}: sachet {sid} in 'Sacs a part': Poids pese {sap['poids_err']}")
                elif sap.get("poids") is None:
                    errors.append(
                        f"  {where}: sachet {sid} is in 'Sacs a part' but Poids pese is empty"
                        f" (weigh the bag: the printed Grammage is not used for a bag listed there)"
                    )
                elif sap["poids"] <= 0:
                    errors.append(f"  {where}: sachet {sid} in 'Sacs a part': Poids pese must be more than 0")
                if typ not in VALID_SAP_TYPES:
                    errors.append(
                        f"  {where}: sachet {sid} in 'Sacs a part' has type {typ!r}"
                        f"; must be one of: {', '.join(sorted(VALID_SAP_TYPES))}"
                    )
                elif typ in special_counts:
                    special_counts[typ] += 1
                    if special_counts[typ] > 1:
                        errors.append(
                            f"  {where}: more than one '{typ}' bag in 'Sacs a part'"
                            f" (at most one per variety and kind)"
                        )

        if (par_box[1], par_box[2]) != (p["box1"], p["box2"]):
            errors.append(
                f"  {where}: Étiquettes puts {par_box[1]} bag(s) at Box 1 and {par_box[2]} at Box 2,"
                f" Par produit says {p['box1']} and {p['box2']}"
            )

    # A label outside every range would silently stay out of the stock.
    for sid in etiquettes:
        if sid not in counted:
            errors.append(f"  Étiquettes: {sid} is in no Par produit range (Premier ID..Dernier ID)")

    for sid in sacs_a_part:
        if sid not in counted:
            errors.append(f"  Sacs a part: sachet {sid} is not a label of any Par produit range")

    if taux:
        for produit in taux:
            if produit not in known_products:
                errors.append(f"  --taux: product {produit!r} not found in Par produit")

    return errors


# ---------------------------------------------------------------------------
# Warnings (dry run and generation): nothing refused, everything shown
# ---------------------------------------------------------------------------

def case_spacing_warnings(produits):
    """Return warning lines for names that differ only by case or whitespace."""
    normalized = {}
    warnings = []
    for p in produits:
        name = p["produit"]
        n = " ".join(name.lower().split())
        if n in normalized and normalized[n] != name:
            warnings.append(
                f"  WARNING: {name!r} and {normalized[n]!r}"
                f" differ only by case or spacing"
            )
        else:
            normalized[n] = name
    return warnings


def duplicate_name_warnings(produits):
    """The same product name on two rows: both become one variety (one Réf. CBDOO)."""
    by_name = {}
    for p in produits:
        by_name.setdefault(p["produit"], []).append(p)
    warnings = []
    for name, rows in by_name.items():
        if len(rows) < 2:
            continue
        parts = [
            f"row {p['row']} {p['premier_id']}..{p['dernier_id']}"
            f" (batch {p['batch'] or 'none'}, Box 1 {p['box1']} + Box 2 {p['box2']})"
            for p in rows
        ]
        warnings.append(
            f"  WARNING: {name!r} is on {len(rows)} rows: {'; '.join(parts)}."
            f" Their bags merge into one variety."
        )
    return warnings


def leave_out(produits, etiquettes, sacs_a_part, names):
    """
    --sans: whole Par produit rows left out of this J0, with their labels (Trim CTF Heaven on
    2026-10-16: no weight, and no invented weight goes into the ledger). Explicit by name, so a
    weight missing anywhere else is still refused.
    Returns (kept rows, kept etiquettes, kept sacs_a_part, rows left out, errors).
    """
    names = set(names or ())
    errors = [f"  --sans {n!r}: no Par produit row has this Produit"
              for n in sorted(names - {p["produit"] for p in produits})]
    out, ids = [p for p in produits if p["produit"] in names], set()
    for p in out:
        try:
            ids |= {int_to_id(n) for n in range(id_to_int(p["premier_id"]), id_to_int(p["dernier_id"]) + 1)}
        except ValueError as exc:
            errors.append(f"  --sans {p['produit']!r} (row {p['row']}): {exc}")
    return ([p for p in produits if p["produit"] not in names],
            {k: v for k, v in etiquettes.items() if k not in ids},
            {k: v for k, v in sacs_a_part.items() if k not in ids}, out, errors)


def left_out_lines(out):
    return [f"Left out of this J0 (--sans): {p['produit']} (row {p['row']})"
            f" {p['premier_id']}..{p['dernier_id']}, {p['nb']} label(s). Follow-up: add them after J0."
            for p in out]


def psql_echo(line):
    """A psql \\echo of workbook text: one line, quotes doubled."""
    return "\\echo '" + commentaire(line).replace("'", "''") + "'"


def hors_liste(produits):
    """[(product row, count)] of the "Ramenés au local, hors liste" bags: no label, not imported."""
    return [(p, p["local"]) for p in produits if p["local"]]


# ---------------------------------------------------------------------------
# What will be inserted
# ---------------------------------------------------------------------------

def planned_bags(produits, etiquettes, sacs_a_part):
    """One dict per bag to insert, in sheet order."""
    bags = []
    for p in produits:
        for n in range(id_to_int(p["premier_id"]), id_to_int(p["dernier_id"]) + 1):
            sid = int_to_id(n)
            sap = sacs_a_part.get(sid)
            et = etiquettes.get(sid, {})
            poids = (
                sap["poids"] if sap and sap.get("poids") is not None
                else et.get("grammage") or 0
            )
            special = SPECIAL_COL.get(sap.get("type")) if sap else None
            au_box = special is None
            box = et.get("box") if au_box else None
            bags.append({
                "id": sid,
                "row": p["row"],
                "produit": p["produit"],
                "batch": et.get("batch"),
                "poids": poids,
                "lieu": "Au box" if au_box else "En stock local",
                "box": box,
                # The bag's slot. An empty Emplacement still keeps the box, which has no
                # column of its own.
                "emplacement": (et.get("emplacement") or f"Box {box}") if au_box else None,
                "special": special,
                "plan_id": PLAN_J0 if au_box else None,
            })
    return bags


def totals(bags):
    t = {"bags": len(bags), "grams": sum(b["poids"] for b in bags), "box1": 0, "box2": 0, "special": 0}
    for b in bags:
        if b["special"]:
            t["special"] += 1
        else:
            t[f"box{b['box']}"] += 1
    return t


def expectation_errors(t, expect_bags=None, expect_grams=None):
    errors = []
    if expect_bags is not None and t["bags"] != expect_bags:
        errors.append(f"  --expect-bags {expect_bags}: the workbook gives {t['bags']} bags")
    if expect_grams is not None and t["grams"] != expect_grams:
        errors.append(f"  --expect-grams {expect_grams}: the workbook gives {t['grams']} g")
    return errors


def totals_line(t):
    return (f"Bags: {t['bags']} (Box 1 {t['box1']}, Box 2 {t['box2']}, special {t['special']}),"
            f" {t['grams']} g ({t['grams'] / 1000:.3f} kg)")


def hors_liste_lines(produits):
    rows = hors_liste(produits)
    if not rows:
        return []
    detail = ", ".join(f"{p['produit']} {n}" for p, n in rows)
    return [f"Not imported, no label: {sum(n for _, n in rows)} bag(s) 'Ramenés au local, hors liste'"
            f" ({detail}). J0 counts labelled bags only: see deploy/stock-j0.md, questions for Lukasz."]


# ---------------------------------------------------------------------------
# Dry-run summary
# ---------------------------------------------------------------------------

def dry_run_summary(produits, etiquettes, sacs_a_part, j0_date: date,
                    sql_path: str, taux=None, left_out=()):
    bags = planned_bags(produits, etiquettes, sacs_a_part)
    print(f"DRY RUN: J0 date {j0_date.isoformat()}, {len(produits)} product row(s)")
    for line in left_out_lines(left_out):
        print(f"  {line}")
    for w in case_spacing_warnings(produits) + duplicate_name_warnings(produits):
        print(w)
    print()

    rows_per_name = {}
    for p in produits:
        rows_per_name[p["produit"]] = rows_per_name.get(p["produit"], 0) + 1
    for p in produits:
        mine = [b for b in bags if b["row"] == p["row"]]
        boxed = [b for b in mine if not b["special"]]
        specials = [f"{b['special']} {b['id']} {b['poids']} g" for b in mine if b["special"]]
        label = p["produit"] + (f" (row {p['row']})" if rows_per_name[p["produit"]] > 1 else "")
        line = (
            f"  {label}: Box 1 {sum(1 for b in boxed if b['box'] == 1)} bags"
            f" | Box 2 {sum(1 for b in boxed if b['box'] == 2)} bags"
            f" | {sum(b['poids'] for b in mine)} g"
        )
        if specials:
            line += f" | special: {', '.join(specials)}"
        if p["local"]:
            line += f" | not imported: {p['local']} at the local without a label"
        print(line)

    t = totals(bags)
    print()
    for line in left_out_lines(left_out) + hors_liste_lines(produits):
        print(line)
    print(totals_line(t))
    if taux:
        print(f"Taux rates: {len(taux)} product(s)")
    print(f"SQL would be written to: {sql_path}")
    print(f"To generate it with these totals checked: --expect-bags {t['bags']} --expect-grams {t['grams']}")


# ---------------------------------------------------------------------------
# SQL generation
# ---------------------------------------------------------------------------

def build_sql(produits, etiquettes, sacs_a_part, j0_date: date, taux=None,
              source=None, crm_floor=CRM_FLOOR, left_out=()) -> str:
    """
    One file, two runs. Without psql variables it is a rehearsal that ends in ROLLBACK;
    with `-v executer_j0=1` it calls app.j0_stock and commits. A misspelt variable, or
    executer_j0=0, therefore rehearses: it never imports.
    """
    date_str = j0_date.isoformat()
    bags = planned_bags(produits, etiquettes, sacs_a_part)
    t = totals(bags)
    out = []

    out.append("-- J0 stock import for LUMECAV CRM (generated by deploy/stock-j0.py)")
    out.append(f"-- Generated: {datetime.now().strftime('%Y-%m-%d %H:%M')}")
    if source:
        out.append(f"-- Workbook: {commentaire(source[0])}  sha256 {source[1]}")
    out.append(f"-- J0 date: {date_str}")
    out.append(f"-- {totals_line(t)}")
    not_imported = left_out_lines(left_out) + hors_liste_lines(produits)
    for line in not_imported:
        out.append(f"-- {commentaire(line)}")
    out.append("--")
    out.append("-- On the VPS (deploy/stock-j0.md), the same file twice:")
    out.append("--   1. rehearsal, writes nothing, ends in ROLLBACK (Lukasz approves its listing):")
    out.append("--        docker exec -i supabase-db psql -U postgres -P pager=off < /tmp/stock-j0.sql")
    out.append("--   2. the import, ONCE, after that approval:")
    out.append("--        docker exec -i supabase-db psql -U postgres -v executer_j0=1 < /tmp/stock-j0.sql")
    out.append("")
    out.append("\\set ON_ERROR_STOP on")
    out.append("begin;")
    out.append("")

    # The label IDs of this import, once, for the guards and the summary.
    out.append("create temp table j0_ids (id text primary key) on commit drop;")
    if bags:
        values = ",\n  ".join(f"({sql_lit(b['id'])})" for b in bags)
        out.append(f"insert into j0_ids (id) values\n  {values};")
    out.append("")

    out.append("-- Guards: nothing is written unless all of them pass.")
    out.append("do $$")
    out.append("declare")
    out.append("  n integer;")
    out.append("  premier text;")
    out.append("begin")
    out.append("  if exists (select 1 from public.mouvement where reference like 'J0 %') then")
    out.append("    raise exception 'J0 import refused: J0 was already written (mouvement rows \"J0 ...\" exist).';")
    out.append("  end if;")
    out.append("  select count(*), min(s.id) into n, premier")
    out.append("    from public.sachet s")
    out.append("   where s.id in (select id from j0_ids) or s.qr in (select id from j0_ids);")
    out.append("  if n > 0 then")
    out.append("    raise exception 'J0 import refused: % of its label IDs already exist (first: %). "
               "Either J0 already ran, or the CRM numbered bags in the J0 range "
               "(check public._compteur ''sachet'').', n, premier;")
    out.append("  end if;")
    out.append("  if exists (select 1 from j0_ids")
    out.append(f"             where substring(id from '^S-([0-9]+)$')::integer >= {int(crm_floor)}) then")
    out.append(f"    raise exception 'J0 import refused: label IDs from {int_to_id(crm_floor)} up belong to the CRM.';")
    out.append("  end if;")
    out.append("end $$;")
    out.append("")

    # Upsert reference rows (a name on two rows is upserted once).
    out.append("-- One reference row per product")
    for name in dict.fromkeys(p["produit"] for p in produits):
        out.append(
            f"insert into public.reference (ref_cbdoo)"
            f" values ({sql_lit(name)})"
            f" on conflict (ref_cbdoo) do nothing;"
        )
    out.append("")

    out.append("-- One bag per label. Columns n and total stay null. Bags Au box carry plan_id")
    out.append(f"-- '{PLAN_J0}' (already in place, the first box plan does not list them as to drop) and")
    out.append("-- their Emplacement, which names Box 1 or Box 2. Special bags (Sacs a part small bud /")
    out.append("-- trim) are En stock local, without either.")
    for p in produits:
        note = f", {p['local']} at the local without a label (not imported)" if p["local"] else ""
        out.append(
            f"-- {commentaire(p['produit'])} (row {p['row']}): {p['box1']} at Box 1,"
            f" {p['box2']} at Box 2{note}"
        )
        for b in bags:
            if b["row"] != p["row"]:
                continue
            out.append(
                "insert into public.sachet"
                " (id, qr, ref_cbdoo, batch, poids_g, imprime_le, lieu, emplacement, special, plan_id)"
                " values"
                f" ({sql_lit(b['id'])}, {sql_lit(b['id'])}, {sql_lit(b['produit'])},"
                f" {sql_lit(b['batch'])}, {b['poids']},"
                f" {sql_lit(date_str)}::date, {sql_lit(b['lieu'])}, {sql_lit(b['emplacement'])},"
                f" {sql_lit(b['special'])}, {sql_lit(b['plan_id'])});"
            )
        out.append("")

    if taux:
        out.append("-- taux_recommande per product (--taux)")
        for produit, tval in sorted(taux.items()):
            out.append(
                f"update public.reference"
                f" set taux_recommande = {tval:g}"
                f" where ref_cbdoo = {sql_lit(produit)};"
            )
        out.append("")

    # The listings are printed by both runs, so the import's output records exactly what
    # app.j0_stock counted, to compare with what Lukasz approved at the rehearsal.
    for line in not_imported:
        out.append(psql_echo(line))
    out.append("-- 1. What this import holds, per place: must equal the dry run's totals.")
    out.append("\\echo '1. Bags of this import, per place (must equal the dry run):'")
    out.append("select s.lieu, coalesce(split_part(s.emplacement, ',', 1), '') as box,")
    out.append("       coalesce(s.special, '') as special, count(*) as sachets, sum(s.poids_g) as grammes")
    out.append("  from public.sachet s where s.id in (select id from j0_ids)")
    out.append(" group by 1, 2, 3 order by 1, 2, 3;")
    out.append("")
    out.append("-- 2. The bags already in the CRM that J0 counts too: the sacs rule of app.j0_stock (0729),")
    out.append("--    every bag with a Réf. CBDOO that is not Vide, a special bag only when labelled on J0.")
    out.append("\\echo '2. Bags already in the CRM that J0 counts too (Lukasz approves this list):'")
    out.append("select coalesce(s.ref_cbdoo, l.ref_cbdoo) as ref_cbdoo, s.batch, s.lieu,")
    out.append("       coalesce(s.special, '') as special, count(*) as sachets, sum(s.poids_g) as grammes")
    out.append("  from public.sachet s")
    out.append("  left join public.ligne l on l.id = s.ligne_id")
    out.append(" where s.id not in (select id from j0_ids)")
    out.append("   and coalesce(s.ref_cbdoo, l.ref_cbdoo) is not null and s.lieu <> 'Vide'")
    out.append(f"   and (s.special is null or s.imprime_le = {sql_lit(date_str)}::date)")
    out.append(" group by 1, 2, 3, 4 order by 1, 2, 3, 4;")
    out.append("")
    out.append("-- 3. The validated lines J0 counts on top of the bags (app.lignes_sans_sac, the rule")
    out.append("--    app.j0_stock reads). Lukasz approves this list line by line.")
    out.append("\\echo '3. Validated lines J0 counts without bags (Lukasz approves this list):'")
    out.append("select cmd_id as commande, reception_id as reception, ref_cbdoo, batch,")
    out.append("       quantite_recue_kg as kg, grammes, reception_ecrite")
    out.append("  from app.lignes_sans_sac();")
    out.append("")
    out.append("-- 4. A name of this import that differs only by case or spacing from a Réf. CBDOO the")
    out.append("--    CRM already holds would split one variety in two (v3 writes names in title case).")
    out.append("\\echo '4. Names of this import that differ only by case or spacing from the CRM (must be empty):'")
    out.append("with j0 as (select distinct ref_cbdoo from public.sachet where id in (select id from j0_ids)),")
    out.append("     crm as (select ref_cbdoo from public.reference")
    out.append("             union select ref_cbdoo from public.ligne where ref_cbdoo is not null)")
    out.append("select j0.ref_cbdoo as j0, crm.ref_cbdoo as deja_dans_le_crm")
    out.append("  from j0 join crm")
    out.append("    on lower(regexp_replace(btrim(crm.ref_cbdoo), '\\s+', ' ', 'g'))")
    out.append("     = lower(regexp_replace(btrim(j0.ref_cbdoo), '\\s+', ' ', 'g'))")
    out.append(" where crm.ref_cbdoo <> j0.ref_cbdoo order by 1, 2;")
    out.append("")

    # Unset means off, so only a true value (1, on, true, yes) imports: -v executer_j0=0
    # rehearses, and a value psql cannot read as a boolean is an error, never an import.
    out.append("\\if :{?executer_j0}")
    out.append("\\else")
    out.append("\\set executer_j0 off")
    out.append("\\endif")
    out.append("\\if :executer_j0")
    out.append("-- The import: one Inventaire row per reference and forme, then COMMIT.")
    out.append(f"select app.j0_stock({sql_lit(date_str)}::date, 'Lukasz'::public.acteur) as lignes_j0;")
    out.append("commit;")
    out.append("\\echo 'J0 imported and committed. Compare listings 1 to 4 above with the approved rehearsal.'")
    out.append("\\else")
    out.append("-- Rehearsal: nothing is kept.")
    out.append("rollback;")
    out.append("\\echo 'Rehearsal only: everything was rolled back. Run again with -v executer_j0=1 to import.'")
    out.append("\\endif")
    out.append("")
    return "\n".join(out)


# ---------------------------------------------------------------------------
# --ramenes-local: the "Ramenés au local, hors liste" bags, after J0
# ---------------------------------------------------------------------------
# Saad, 2026-10-16: each one is a full bag at its Par produit row's Grammage, name and batch,
# En stock local, numbered by the CRM's own counter from S-1401 in row order. Their grams go
# into the ledger the way app.j0_stock writes its rows (one Inventaire row per variety, the
# J0 date, reference and author): they are starting stock that J0 missed.

def sachets_ramenes(produits, premier=CRM_FLOOR):
    """One bag per "Ramenés au local, hors liste" count, in row order, from S-<premier>.
    rang (n/N, printed on the label) is the bag's place among its row's local bags."""
    bags, n = [], premier
    for p in produits:
        for k in range(1, max(p["local"] or 0, 0) + 1):
            bags.append({"id": int_to_id(n), "row": p["row"], "produit": p["produit"], "batch": p["batch"],
                         "grammage": p["grammage"], "rang": f"{k}/{p['local']}"})
            n += 1
    return bags


def ramenes_errors(produits, premier):
    errors = []
    if premier < CRM_FLOOR:
        errors.append(f"  --premier {premier}: the CRM numbers its bags from {int_to_id(CRM_FLOOR)}")
    for p in produits:
        if not p["local"]:
            continue
        where = f"{p['produit']} (row {p['row']})"
        if p["local"] < 0:
            errors.append(f"  {where}: Ramenés au local, hors liste cannot be negative")
        if CONTROLE_RE.search(p["produit"]) or (p["batch"] and CONTROLE_RE.search(p["batch"])):
            errors.append(f"  {where}: a line break or a control character in the name or the batch")
        if not p["grammage"] or p["grammage"] <= 0:
            errors.append(f"  {where}: {p['local']} bag(s) at the local but no Grammage on the row")
    return errors


def par_ref(bags):
    """{name: [its bags]} in first-ID order (one Inventaire row per variety)."""
    out = {}
    for b in bags:
        out.setdefault(b["produit"], []).append(b)
    return out


def plages(ids):
    """'S-1401 à S-1404, S-1410' for IDs in increasing order."""
    nums, out = [id_to_int(i) for i in ids], []
    debut = prec = nums[0]
    for n in nums[1:] + [None]:
        if n is None or n != prec + 1:
            out.append(int_to_id(debut) if debut == prec else f"{int_to_id(debut)} à {int_to_id(prec)}")
            debut = n
        prec = n
    return ", ".join(out)


def dry_run_ramenes(bags, j0_date, sql_path):
    refs = par_ref(bags)
    total = sum(b["grammage"] for b in bags)
    print(f"DRY RUN --ramenes-local: date {j0_date.isoformat()}, {len(bags)} bag(s), {len(refs)} variety(ies)")
    for name, mine in refs.items():
        print(f"  {name}: {len(mine)} bag(s) {plages([b['id'] for b in mine])},"
              f" {sum(b['grammage'] for b in mine)} g (batch {mine[0]['batch'] or 'none'})")
    print()
    print(f"Bags: {len(bags)} En stock local, {bags[0]['id']} to {bags[-1]['id']}, {total} g")
    print(f"Counter public._compteur 'sachet': {id_to_int(bags[0]['id']) - 1} before,"
          f" {id_to_int(bags[-1]['id'])} after")
    quittent = [n for n, mine in refs.items() if len(mine) >= 2]
    print(f"Leave 'À ramener' (2 bags or more at the local): {len(quittent)}: {', '.join(quittent)}")
    print(f"SQL would be written to: {sql_path}")
    print(f"To generate it with these totals checked: --expect-bags {len(bags)} --expect-grams {total}")


def build_sql_ramenes(bags, j0_date: date, source=None) -> str:
    """Same shape as build_sql: guards, the writes, listings, ROLLBACK unless
    `-v executer_local=1` (its own switch: a J0 command run by habit only rehearses)."""
    date_str = j0_date.isoformat()
    ref_j0 = "J0 " + j0_date.strftime("%d/%m/%Y")
    premier, dernier = id_to_int(bags[0]["id"]), id_to_int(bags[-1]["id"])
    refs = par_ref(bags)
    total = sum(b["grammage"] for b in bags)
    journal = (f"{len(bags)} sachet(s) {bags[0]['id']} à {bags[-1]['id']} · {total} g · {ref_j0}"
               f" · décision Saad")
    out = [
        "-- The bags 'Ramenés au local, hors liste', after J0 (deploy/stock-j0.py --ramenes-local)",
        f"-- Generated: {datetime.now().strftime('%Y-%m-%d %H:%M')}",
    ]
    if source:
        out.append(f"-- Workbook: {commentaire(source[0])}  sha256 {source[1]}")
    out += [
        f"-- Date {date_str}. {len(bags)} bag(s) En stock local, {bags[0]['id']} to {bags[-1]['id']},"
        f" {total} g, {len(refs)} variety(ies). Counter 'sachet' {premier - 1} -> {dernier}.",
        "--",
        "-- On the VPS (deploy/stock-j0.md), the same file twice: without variables it rehearses",
        "-- and ends in ROLLBACK; with -v executer_local=1 it commits.",
        "",
        "\\set ON_ERROR_STOP on",
        "begin;",
        "",
        "create temp table local_ids (id text primary key) on commit drop;",
        "insert into local_ids (id) values\n  " + ",\n  ".join(f"({sql_lit(b['id'])})" for b in bags) + ";",
        "create temp table local_refs (ordre integer, ref_cbdoo text primary key, sachets integer,"
        " grammes integer, ids text) on commit drop;",
        "insert into local_refs (ordre, ref_cbdoo, sachets, grammes, ids) values\n  " + ",\n  ".join(
            f"({k}, {sql_lit(name)}, {len(mine)}, {sum(b['grammage'] for b in mine)},"
            f" {sql_lit(plages([b['id'] for b in mine]))})"
            for k, (name, mine) in enumerate(refs.items(), start=1)) + ";",
        "",
        "\\echo '0. Before: the bag counter and the varieties À ramener (v_stock.a_ramener, 0739):'",
        "select (select valeur from public._compteur where cle = 'sachet') as compteur_avant,",
        "       (select count(*) from public.v_stock where a_ramener) as a_ramener_avant,",
        "       (select string_agg(ref_cbdoo, ' | ' order by ref_cbdoo) from public.v_stock where a_ramener)"
        " as liste_avant;",
        "",
        "-- Guards: nothing is written unless all of them pass.",
        "do $$",
        "declare",
        "  v integer;",
        "  n integer;",
        "  t text;",
        "begin",
        "  -- The counter's row lock also holds a label print (j_imprimer) until COMMIT or ROLLBACK.",
        "  select valeur into v from public._compteur where cle = 'sachet' for update;",
        f"  if v is distinct from {premier - 1} then",
        f"    raise exception 'Refused: the bag counter is %, expected {premier - 1}. The CRM numbered bags "
        f"since: regenerate with --premier <counter + 1> and print the labels again.', v;",
        "  end if;",
        "  if not exists (select 1 from public.mouvement where reference like 'J0 %') then",
        "    raise exception 'Refused: J0 is not written; these bags complete it.';",
        "  end if;",
        "  select count(*), min(s.id) into n, t from public.sachet s",
        "   where s.id in (select id from local_ids) or s.qr in (select id from local_ids);",
        "  if n > 0 then",
        "    raise exception 'Refused: % of these bag IDs already exist (first: %). Did this file run already?', n, t;",
        "  end if;",
        "  select string_agg(l.ref_cbdoo, ' | ') into t from local_refs l",
        "   where not exists (select 1 from public.reference r where r.ref_cbdoo = l.ref_cbdoo);",
        "  if t is not null then",
        "    raise exception 'Refused: no such Réf. CBDOO in the CRM (J0 created them): %', t;",
        "  end if;",
        "  select string_agg(r.ref_cbdoo || ' / ' || l.ref_cbdoo, ' | ') into t",
        "    from public.reference r join local_refs l",
        "      on lower(regexp_replace(btrim(r.ref_cbdoo), '\\s+', ' ', 'g'))",
        "       = lower(regexp_replace(btrim(l.ref_cbdoo), '\\s+', ' ', 'g'))",
        "   where r.ref_cbdoo <> l.ref_cbdoo;",
        "  if t is not null then",
        "    raise exception 'Refused: names that differ only by case or spacing in the CRM: %', t;",
        "  end if;",
        "end $$;",
        "",
        "-- The bags, shaped like a bag at the local (l_sac_entame, 0726): En stock local, the",
        "-- variety's local slot, no plan_id. n and total stay null, as for the J0 bags.",
    ]
    for name, mine in refs.items():
        out.append(f"-- {commentaire(name)}: {len(mine)} bag(s) {plages([b['id'] for b in mine])}")
        for b in mine:
            out.append(
                "insert into public.sachet (id, qr, ref_cbdoo, batch, poids_g, imprime_le, lieu, emplacement) values"
                f" ({sql_lit(b['id'])}, {sql_lit(b['id'])}, {sql_lit(name)}, {sql_lit(b['batch'])}, {b['grammage']},"
                f" {sql_lit(date_str)}::date, 'En stock local',"
                f" (select emplacement from public.reference where ref_cbdoo = {sql_lit(name)}));"
            )
    out += [
        "",
        "-- One Inventaire row per variety, as app.j0_stock writes its rows (0729): its date,",
        "-- reference and author, the forme from the name, through the ledger's one writer.",
        f"select count(app.ecrire_mouvement({sql_lit(date_str)}::date, l.ref_cbdoo, app.forme_produit(l.ref_cbdoo),",
        f"         l.grammes, 'Inventaire', 'Inventaire', {sql_lit(ref_j0)}, 'Lukasz'::public.acteur,",
        "         'stock de départ, sachets ramenés au local étiquetés après J0 : ' || l.ids)) as lignes_inventaire",
        "  from (select * from local_refs order by ordre) l;",
        "",
        "-- The counter ends on the last ID, so the next label print gives the next number.",
        f"update public._compteur set valeur = {dernier} where cle = 'sachet';",
        "insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)",
        f"values ('Lukasz', {sql_lit(date_str)}::date, (clock_timestamp())::time, 'Stock',",
        f"        'J0 : sachets ramenés au local', '', {sql_lit(journal)}, '104');",
        "",
        "\\echo '1. Bags added, per variety:'",
        "select s.ref_cbdoo, s.batch, s.lieu, count(*) as sachets, sum(s.poids_g) as grammes,",
        "       min(s.id) as premier, max(s.id) as dernier",
        "  from public.sachet s where s.id in (select id from local_ids)",
        " group by 1, 2, 3 order by min(s.id);",
        "",
        "\\echo '2. Total of the bags added:'",
        "select count(*) as sachets, sum(poids_g) as grammes from public.sachet where id in (select id from local_ids);",
        "",
        "\\echo '3. Inventaire rows written:'",
        "select m.n, m.ref_cbdoo, m.forme, m.quantite_g, m.reference, m.auteur from public.mouvement m",
        " where m.commentaire like 'stock de départ, sachets ramenés au local%' order by m.n;",
        "",
        "\\echo '4. After: the bag counter and the varieties À ramener:'",
        "select (select valeur from public._compteur where cle = 'sachet') as compteur_apres,",
        "       (select count(*) from public.v_stock where a_ramener) as a_ramener_apres,",
        "       (select string_agg(ref_cbdoo, ' | ' order by ref_cbdoo) from public.v_stock where a_ramener)"
        " as liste_apres;",
        "",
        "\\if :{?executer_local}",
        "\\else",
        "\\set executer_local off",
        "\\endif",
        "\\if :executer_local",
        "commit;",
        "\\echo 'Bags added and committed. Compare listings 0 to 4 with the rehearsal.'",
        "\\else",
        "rollback;",
        "\\echo 'Rehearsal only: everything was rolled back. Run again with -v executer_local=1 to add them.'",
        "\\endif",
        "",
    ]
    return "\n".join(out)


# ---------------------------------------------------------------------------
# Self-test
# ---------------------------------------------------------------------------

ET_HEADER = ["ID", "Contenu QR", "Produit", "Batch", "Grammage (g)", "n/N", "Box", "Emplacement"]
PP_HEADER = ["Produit", "Batch", "Grammage (g)", "Nb étiquettes", "Premier ID", "Dernier ID",
             "À coller Box 1", "À coller Box 2", "Ramenés au local, hors liste"]


def _et(produit, batch, grammage, premier, dernier, box2_from=None):
    """Étiquettes rows S-premier..S-dernier, at Box 1, from box2_from on at Box 2 (as v3)."""
    rows = []
    for n in range(premier, dernier + 1):
        box = 2 if box2_from is not None and n >= box2_from else 1
        empl = "Box 1, zone 4, niveau 2" if box == 1 else f"Box 2, n°{n % 27 + 1}"
        rows.append([int_to_id(n), int_to_id(n), produit, batch, grammage,
                     f"{n - premier + 1}/{dernier - premier + 1}", box, empl])
    return rows


def _pp(produit, batch, premier, dernier, box1, box2, local=0, nb=None):
    """A Par produit row; Nb étiquettes defaults to the range size."""
    nb = dernier - premier + 1 if nb is None else nb
    return [produit, batch, 250, nb, int_to_id(premier), int_to_id(dernier), box1, box2, local]


def _make_wb(et_rows, pp_rows, sap_rows=None, pp_header=None, et_header=None):
    """A v3 workbook: Étiquettes, Par produit (Total row, then a note), optional Sacs à part."""
    wb = openpyxl.Workbook()
    wb.remove(wb.active)

    ws_et = wb.create_sheet("Étiquettes")
    ws_et.append(et_header or ET_HEADER)
    for r in et_rows:
        ws_et.append(r)

    ws_pp = wb.create_sheet("Par produit")
    ws_pp.append(pp_header or PP_HEADER)
    for r in pp_rows:
        ws_pp.append(r)
    ws_pp.append(["Total", None, None, None, None, None, None, None, None])
    ws_pp.append([None] * 9)
    ws_pp.append(["Une étiquette = un sachet. Note de Lukasz, jamais un produit."])

    if sap_rows is not None:
        ws_sa = wb.create_sheet("Sacs à part")
        ws_sa.append(["ID sachet", "Type", "Poids pesé (g)"])
        for r in sap_rows:
            ws_sa.append(r)

    return wb


def run_selftest():
    import contextlib
    import io
    import traceback

    print("Running selftest...")
    tmpdir = tempfile.mkdtemp()
    failures = []

    def check(label, cond, detail=""):
        if not cond:
            failures.append(f"  FAIL [{label}]: {detail}")

    def load(name, et, pp, sap=None, pp_header=None, et_header=None):
        p = Path(tmpdir) / f"{name}.xlsx"
        _make_wb(et, pp, sap, pp_header, et_header).save(str(p))
        return load_workbook_data(p)

    def sachet_lines(sql):
        return {ln.split("values (", 1)[1].split(",", 1)[0].strip("'"): ln
                for ln in sql.splitlines() if ln.startswith("insert into public.sachet")}

    def dry(*args, **kw):
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            dry_run_summary(*args, j0, "x.sql", **kw)
        return buf.getvalue()

    try:
        j0 = date(2026, 10, 20)

        # Case 1: all-or-nothing refusal, and the Total row ends Par produit
        et1 = _et("Harlequin", "4446", 250, 1, 84, box2_from=25) + _et("Lokal", "4464", 250, 85, 91)
        pp1 = [_pp("Harlequin", "4446", 1, 84, 24, 60), _pp("Lokal", "4464", 85, 91, None, None)]
        etiq1, prod1, sap1, prob1 = load("t1", et1, pp1)
        check("1.0 no header problem", prob1 == [], f"problems={prob1}")
        check("1.0b the note after Total is not a product", [p["produit"] for p in prod1] == ["Harlequin", "Lokal"],
              str([p["produit"] for p in prod1]))
        _, prod1t, _, _ = load("t1t", _et("Total", "1", 250, 1, 1) + et1[1:84],
                               [_pp("Total", "1", 1, 1, 1, 0), _pp("Harlequin", "4446", 2, 84, 23, 60)])
        check("1.0c a product named Total is still read", [p["produit"] for p in prod1t] == ["Total", "Harlequin"],
              str([p["produit"] for p in prod1t]))
        errs1 = validate(prod1, etiq1, sap1)
        check("1.1 Lokal unfilled", any("Lokal" in e and "is empty" in e for e in errs1), f"errors={errs1}")
        check("1.2 Harlequin no error", not any("Harlequin" in e for e in errs1), f"errors={errs1}")

        # Case 2: label and product mismatch
        et2 = [["S-0001", "S-0001", "Wrong Product", "4446", 250, "1/4", 1, "Box 1, zone 1, niveau 1"]] \
            + _et("Harlequin", "4446", 250, 2, 4)
        pp2 = [_pp("Harlequin", "4446", 1, 4, 4, 0)]
        etiq2, prod2, sap2, _ = load("t2", et2, pp2)
        errs2 = validate(prod2, etiq2, sap2)
        check("2.1 S-0001 mismatch error",
              any("S-0001" in e and "Wrong Product" in e for e in errs2), f"errors={errs2}")

        # Case 3: Sacs a part, reste (weight override) and small bud (special)
        et3 = _et("Amnesia Haze", "B01", 250, 1, 10, box2_from=9)
        et3[8][4] = None  # S-0009 printed without a weight
        pp3 = [_pp("Amnesia Haze", "B01", 1, 10, 8, 2)]
        etiq3, prod3, sap3, _ = load("t3", et3, pp3, [["S-0003", "reste", 130], ["S-0009", "Small bud", 400]])
        errs3 = validate(prod3, etiq3, sap3)
        check("3.1 no errors", errs3 == [], f"errors={errs3}")
        sql3 = build_sql(prod3, etiq3, sap3, j0)
        l3 = sachet_lines(sql3)
        check("3.2 reste weight 130", ", 130," in l3.get("S-0003", ""), l3.get("S-0003"))
        check("3.3 reste stays at its box", l3.get("S-0003", "").endswith("'Au box', 'Box 1, zone 4, niveau 2', NULL, 'J0');"),
              l3.get("S-0003"))
        check("3.4 small bud special col", "'smallbud'" in l3.get("S-0009", ""), l3.get("S-0009"))
        check("3.5 small bud local", "'En stock local', NULL," in l3.get("S-0009", ""), l3.get("S-0009"))
        check("3.6 small bud weight 400", ", 400," in l3.get("S-0009", ""), l3.get("S-0009"))
        check("3.7 nothing beyond the range", "'S-0011'" not in sql3, "")

        # Case 4: missing Grammage refused, then weighed in Sacs a part (one trim bag)
        et4 = _et("Trim CTF Heaven", None, None, 1, 2)
        pp4 = [_pp("Trim CTF Heaven", None, 1, 2, 2, 0)]
        etiq4, prod4, sap4, _ = load("t4", et4, pp4)
        errs4 = validate(prod4, etiq4, sap4)
        check("4.1 missing grammage error",
              any("S-0001" in e and "Grammage" in e for e in errs4), f"errors={errs4}")
        _, _, sap4b, _ = load("t4b", et4, pp4, [["S-0001", "reste", 480], ["S-0002", "trim", 800]])
        errs4b = validate(prod4, etiq4, sap4b)
        check("4b.1 weighed: no error", errs4b == [], f"errors={errs4b}")
        l4b = sachet_lines(build_sql(prod4, etiq4, sap4b, j0))
        check("4b.2 reste weight 480, batch null", ", NULL, 480," in l4b.get("S-0001", ""), l4b.get("S-0001"))
        check("4b.3 trim special local", "'En stock local', NULL, 'trim', NULL);" in l4b.get("S-0002", ""),
              l4b.get("S-0002"))
        check("4b.4 trim weight 800", ", 800," in l4b.get("S-0002", ""), l4b.get("S-0002"))

        # Case 5: duplicate special bag (two trim entries for the same product)
        et5 = _et("Harlequin", "4446", 250, 1, 2)
        pp5 = [_pp("Harlequin", "4446", 1, 2, 2, 0)]
        etiq5, prod5, sap5, _ = load("t5", et5, pp5, [["S-0001", "trim", 50], ["S-0002", "trim", 60]])
        errs5 = validate(prod5, etiq5, sap5)
        check("5.1 duplicate trim error",
              any("more than one" in e and "trim" in e for e in errs5), f"errors={errs5}")

        # Case 6: --taux
        et6 = _et("Harlequin", "4446", 250, 1, 2) + _et("Amnesia Haze", "A01", 250, 3, 4, box2_from=4)
        pp6 = [_pp("Harlequin", "4446", 1, 2, 2, 0), _pp("Amnesia Haze", "A01", 3, 4, 1, 1)]
        etiq6, prod6, sap6, _ = load("t6", et6, pp6)
        taux6 = {"Harlequin": 1.5, "Amnesia Haze": 2.0}
        check("6.1 taux valid no error", validate(prod6, etiq6, sap6, taux6) == [],
              str(validate(prod6, etiq6, sap6, taux6)))
        sql6 = build_sql(prod6, etiq6, sap6, j0, taux6)
        check("6.2 taux Harlequin", "taux_recommande = 1.5" in sql6, "")
        check("6.3 taux Amnesia Haze", "taux_recommande = 2" in sql6, "")
        errs6b = validate(prod6, etiq6, sap6, {"Unknown": 1.0})
        check("6.4 unknown product error", any("Unknown" in e for e in errs6b), f"errors={errs6b}")

        # Case 7: the file's shape: guards, two runs, ROLLBACK by default, four listings
        sql7 = build_sql(prod6, etiq6, sap6, j0, source=("x.xlsx", "ab" * 32))
        check("7.1 guard: IDs exist", "of its label IDs already exist" in sql7, "")
        check("7.1b guard: J0 written", "J0 was already written" in sql7, "")
        check("7.2 j0_stock present", "app.j0_stock('2026-10-20'::date" in sql7, "")
        check("7.3 stop on error", "\\set ON_ERROR_STOP on" in sql7, "")
        head, _, tail = sql7.partition("\\if :executer_j0\n")
        run_branch, _, rehearsal = tail.partition("\\else")
        check("7.3b unset variable defaults to off",
              "\\if :{?executer_j0}\n\\else\n\\set executer_j0 off\n\\endif\n\\if :executer_j0\n" in sql7, "")
        check("7.4 commit only in the import branch",
              "commit;" in run_branch and "commit;" not in head and "commit;" not in rehearsal, "")
        check("7.5 j0_stock only in the import branch",
              "app.j0_stock(" in run_branch and "app.j0_stock(" not in head + rehearsal, "")
        check("7.6 rehearsal rolls back",
              "rollback;" in rehearsal and "\\endif" in rehearsal, rehearsal[:300])
        check("7.7 workbook checksum in the header", "sha256 " + "ab" * 32 in sql7, "")
        check("7.8 both runs print the four listings, before the branch",
              all(s in head for s in ("from public.sachet s where s.id in (select id from j0_ids)",
                                      " where s.id not in (select id from j0_ids)",
                                      "  from app.lignes_sans_sac();",
                                      " where crm.ref_cbdoo <> j0.ref_cbdoo order by 1, 2;"))
              and "app.lignes_sans_sac()" not in run_branch + rehearsal, "")
        check("7.9 listing 2 is app.j0_stock's rule for bags",
              "and coalesce(s.ref_cbdoo, l.ref_cbdoo) is not null and s.lieu <> 'Vide'" in head
              and "(s.special is null or s.imprime_le = '2026-10-20'::date)" in head, "")
        check("7.10 listing 1 splits Box 1 and Box 2", "split_part(s.emplacement, ',', 1)" in head, "")

        # Case 8: plan_id 'J0' and the Emplacement on bags at a box only
        l8 = sachet_lines(sql3)  # Amnesia Haze: S-0001..S-0008 Box 1, S-0009 small bud, S-0010 Box 2
        check("8.1 Box 1 bags carry plan_id J0 and their Emplacement",
              all(l8[f"S-{i:04d}"].endswith("'Au box', 'Box 1, zone 4, niveau 2', NULL, 'J0');") for i in range(1, 9)),
              l8.get("S-0001"))
        check("8.2 Box 2 bag too", l8["S-0010"].endswith("'Au box', 'Box 2, n°11', NULL, 'J0');"), l8.get("S-0010"))
        check("8.3 special bag has neither", l8["S-0009"].endswith("NULL, 'smallbud', NULL);"), l8.get("S-0009"))
        t8 = totals(planned_bags(prod3, etiq3, sap3))
        check("8.4 plan J0 count = box count", (t8["box1"], t8["box2"], t8["special"]) == (8, 1, 1), str(t8))

        # Case 9: label IDs from S-1401 up belong to the CRM
        et9 = _et("Zombi Kush", "4491", 250, 1396, 1405)
        etiq9, prod9, sap9, _ = load("t9", et9, [_pp("Zombi Kush", "4491", 1396, 1405, 10, 0)])
        errs9 = validate(prod9, etiq9, sap9)
        check("9.1 range reaching S-1401 refused",
              any("S-1401" in e and "reserved" in e for e in errs9), f"errors={errs9}")
        etiq9b, prod9b, sap9b, _ = load("t9b", et9[:5], [_pp("Zombi Kush", "4491", 1396, 1400, 5, 0)])
        check("9.2 range ending at S-1400 accepted", validate(prod9b, etiq9b, sap9b) == [],
              str(validate(prod9b, etiq9b, sap9b)))
        check("9.3 floor is configurable",
              any("reserved" in e for e in validate(prod9b, etiq9b, sap9b, crm_floor=1399)), "")
        check("9.4 SQL double-checks the floor", "::integer >= 1401" in build_sql(prod9b, etiq9b, sap9b, j0), "")

        # Case 10: one name on two rows (Fruity Jack 4479 and 4398): warned, with both ranges
        et10 = _et("Fruity Jack", "4479", 250, 1, 4) + _et("Fruity Jack", "4398", 250, 5, 6, box2_from=6)
        pp10 = [_pp("Fruity Jack", "4479", 1, 4, 4, 0), _pp("Fruity Jack", "4398", 5, 6, 1, 1)]
        etiq10, prod10, sap10, _ = load("t10", et10, pp10)
        check("10.1 duplicate rows validate", validate(prod10, etiq10, sap10) == [], str(validate(prod10, etiq10, sap10)))
        w10 = duplicate_name_warnings(prod10)
        check("10.2 duplicate warned with both ranges and batches",
              len(w10) == 1 and "S-0001..S-0004 (batch 4479, Box 1 4 + Box 2 0)" in w10[0]
              and "S-0005..S-0006 (batch 4398, Box 1 1 + Box 2 1)" in w10[0], str(w10))
        check("10.3 distinct names not warned", duplicate_name_warnings(prod6) == [], "")
        out10 = dry(prod10, etiq10, sap10)
        check("10.4 dry run prints the warning", "is on 2 rows" in out10, out10[:400])
        check("10.4b dry run tells the two rows apart",
              "Fruity Jack (row 2): Box 1 4 bags | Box 2 0 bags | 1000 g" in out10
              and "Fruity Jack (row 3): Box 1 1 bags | Box 2 1 bags | 500 g" in out10, out10[:600])
        sql10 = build_sql(prod10, etiq10, sap10, j0)
        check("10.5 reference upserted once", sql10.count("values ('Fruity Jack') on conflict") == 1, "")
        et10c = [r[:4] + [r[4]] + r[5:] for r in et10]
        et10c[4][3] = "4479"  # S-0005 under the other row's batch
        etiq10c, _, _, _ = load("t10c", et10c, pp10)
        check("10.6 a batch that differs from its row refused",
              any("S-0005" in e and "Batch '4479'" in e for e in validate(prod10, etiq10c, sap10)), "")

        # Case 11: headers are read by name, text numbers are read
        order = [0, 1, 6, 7, 2, 3, 4, 5]  # Box and Emplacement moved before Produit
        et11 = [[r[i] for i in order] for r in et6]
        etiq11, prod11, sap11, prob11 = load("t11", et11, pp6, et_header=[ET_HEADER[i] for i in order])
        check("11.1 moved columns read by their header", prob11 == [] and validate(prod11, etiq11, sap11) == []
              and etiq11["S-0004"]["box"] == 2 and etiq11["S-0004"]["produit"] == "Amnesia Haze", str(prob11))
        _, prod11b, _, prob11b = load("t11b", et6, pp6, et_header=ET_HEADER[:6] + ["Box", "Box bis"])
        check("11.2 a header missing or matched twice refused",
              any("no column header with 'emplacement'" in p for p in prob11b)
              and any("more than one column header with 'box'" in p for p in prob11b) and prod11b == [],
              str(prob11b))
        pp11c = [_pp("Harlequin", "4446", 1, 2, "2", "0"), _pp("Amnesia Haze", "A01", 3, 4, "1", "un")]
        _, prod11c, _, prob11c = load("t11c", et6, pp11c)
        check("11.3 '2' read as 2", prod11c[0]["box1"] == 2 and prod11c[0]["box2"] == 0, str(prod11c[0]))
        check("11.4 'un' reported", any("'un' is not a number" in p for p in prob11c), str(prob11c))

        # Case 12: totals and --expect-*
        t12 = totals(planned_bags(prod3, etiq3, sap3))
        # S-0001..S-0010: eight at 250 g, S-0003 weighed 130 g, S-0009 small bud 400 g.
        check("12.1 totals", t12 == {"bags": 10, "grams": 8 * 250 + 130 + 400, "box1": 8, "box2": 1, "special": 1}, str(t12))
        check("12.2 expectations met", expectation_errors(t12, 10, 2530) == [], "")
        check("12.3 expectations missed",
              len(expectation_errors(t12, 11, 2281)) == 2, str(expectation_errors(t12, 11, 2281)))

        # Case 13: a bag listed in Sacs a part needs its weighed weight, printed Grammage or not
        et13 = _et("Amnesia Haze", "B01", 250, 1, 4)
        pp13 = [_pp("Amnesia Haze", "B01", 1, 4, 4, 0)]
        etiq13, prod13, sap13a, _ = load("t13a", et13, pp13, [["S-0004", "small bud", None]])
        check("13.1 small bud without weight on a weighted label refused",
              any("S-0004" in e and "Poids pese is empty" in e for e in validate(prod13, etiq13, sap13a)), "")
        _, _, sap13b, _ = load("t13b", et13, pp13, [["S-0002", "reste", None]])
        check("13.2 reste without weight on a weighted label refused",
              any("S-0002" in e and "Poids pese is empty" in e for e in validate(prod13, etiq13, sap13b)), "")
        _, _, sap13c, _ = load("t13c", et13, pp13, [["S-0002", "reste", 180], ["S-0004", "small bud", 90]])
        errs13c = validate(prod13, etiq13, sap13c)
        check("13.3 weighed entries accepted", errs13c == [], f"errors={errs13c}")
        l13 = sachet_lines(build_sql(prod13, etiq13, sap13c, j0))
        check("13.4 the weighed weight is used, not the label's",
              ", 180," in l13.get("S-0002", "") and ", 90," in l13.get("S-0004", ""), str(l13))
        _, _, sap13d, _ = load("t13d", et13, pp13, [["S-0009", "reste", 100]])
        check("13.5 a Sacs a part ID outside every range refused",
              any("S-0009" in e and "not a label" in e for e in validate(prod13, etiq13, sap13d)), "")

        # Case 14: a printed Grammage of 0 or less is refused
        et14 = _et("Amnesia Haze", "B01", 250, 1, 3)
        et14[0][4], et14[1][4] = 0, -250
        etiq14, prod14, sap14, _ = load("t14", et14, [_pp("Amnesia Haze", "B01", 1, 3, 3, 0)])
        errs14 = validate(prod14, etiq14, sap14)
        check("14.1 Grammage 0 refused", any("S-0001" in e and "Grammage 0 " in e for e in errs14), f"errors={errs14}")
        check("14.2 Grammage -250 refused", any("S-0002" in e and "Grammage -250 " in e for e in errs14), f"errors={errs14}")
        check("14.3 Grammage 250 accepted", not any("S-0003" in e for e in errs14), f"errors={errs14}")

        # Case 15: two rows whose ranges overlap (the same label counted twice)
        et15 = _et("Small bud OG", "4450", 500, 1, 5)
        pp15 = [_pp("Small bud OG", "4450", 1, 3, 3, 0), _pp("Small bud OG", "4450", 3, 5, 3, 0)]
        etiq15, prod15, sap15, _ = load("t15", et15, pp15)
        errs15 = validate(prod15, etiq15, sap15)
        check("15.1 overlapping ranges refused",
              any("overlaps" in e and "(row 3)" in e and "(row 2)" in e for e in errs15), f"errors={errs15}")
        check("15.2 a label counted by two rows refused",
              any("S-0003" in e and "already counted by another row" in e for e in errs15), f"errors={errs15}")
        _, prod15b, _, _ = load("t15b", et15, [pp15[0], _pp("Small bud OG", "4450", 4, 5, 2, 0)])
        check("15.3 adjacent ranges accepted", validate(prod15b, etiq15, sap15) == [],
              str(validate(prod15b, etiq15, sap15)))

        # Case 16: a line break in a cell (Alt+Enter)
        nl = "WeNeed |\nTARMAC"
        etiq16, prod16, sap16, _ = load("t16", _et(nl, "T1", 250, 1, 2), [_pp(nl, "T1", 1, 2, 2, 0)])
        errs16 = validate(prod16, etiq16, sap16)
        check("16.1 a line break in a product name refused, with its row",
              any("line break" in e and "(row 2)" in e for e in errs16), f"errors={errs16}")
        sql16 = build_sql(prod16, etiq16, sap16, j0)  # even unvalidated: the comment stays one line
        check("16.2 no workbook text escapes a comment line",
              "-- WeNeed | TARMAC (row 2): 2 at Box 1" in sql16 and "\nTARMAC (row 2)" not in sql16, "")
        ok = "WeNeed | TARMAC"
        et16b = _et(ok, "T1", 250, 1, 2)
        et16b[1][3] = "T1\nX"
        etiq16b, prod16b, sap16b, _ = load("t16b", et16b, [_pp(ok, "T1", 1, 2, 2, 0)])
        errs16b = validate(prod16b, etiq16b, sap16b)
        check("16.3 a line break in a Batch refused",
              any("S-0002" in e and "line break" in e for e in errs16b), f"errors={errs16b}")
        check("16.4 'WeNeed | TARMAC' itself accepted", not any("S-0001" in e for e in errs16b), f"errors={errs16b}")

        # Case 17: Étiquettes against Par produit, per bag
        et17 = _et("Lokal", "4464", 250, 1, 6, box2_from=4)
        pp17 = [_pp("Lokal", "4464", 1, 6, 3, 3)]
        etiq17, prod17, sap17, _ = load("t17", et17, pp17)
        check("17.0 consistent", validate(prod17, etiq17, sap17) == [], str(validate(prod17, etiq17, sap17)))
        _, prod17a, _, _ = load("t17a", et17, [_pp("Lokal", "4464", 1, 6, 4, 2)])
        check("17.1 Box counts that differ from Étiquettes refused",
              any("puts 3 bag(s) at Box 1 and 3 at Box 2, Par produit says 4 and 2" in e
                  for e in validate(prod17a, etiq17, sap17)), str(validate(prod17a, etiq17, sap17)))
        _, prod17b, _, _ = load("t17b", et17, [_pp("Lokal", "4464", 1, 6, 3, 2)])
        check("17.2 Box 1 + Box 2 other than Nb étiquettes refused",
              any("= 5, not Nb étiquettes (6)" in e for e in validate(prod17b, etiq17, sap17)), "")
        _, prod17c, _, _ = load("t17c", et17, [_pp("Lokal", "4464", 1, 6, 3, 3, nb=7)])
        check("17.3 a range other than Nb étiquettes refused",
              any("= 6 IDs, expected 7" in e for e in validate(prod17c, etiq17, sap17)), "")
        bad = [list(r) for r in et17]
        bad[0][6] = 3                             # S-0001 at Box 3
        bad[1][7] = "Box 2, n°4"                  # S-0002 at Box 1, Emplacement in Box 2
        bad[2][1] = "S-0003 "                     # trimmed: still the ID
        bad[3][1] = "https://lumecav/S-0004"      # S-0004 QR is not the ID
        etiq17d, _, _, _ = load("t17d", bad + [_et("Lokal", "4464", 250, 7, 7)[0]], pp17)
        errs17d = validate(prod17, etiq17d, sap17)
        check("17.4 Box other than 1 or 2 refused", any("S-0001 has Box 3" in e for e in errs17d), str(errs17d))
        check("17.5 Emplacement at the other box refused",
              any("S-0002 is at Box 1 but its Emplacement reads 'Box 2, n°4'" in e for e in errs17d), str(errs17d))
        check("17.6 Contenu QR other than the ID refused",
              any("S-0004 has Contenu QR" in e for e in errs17d) and not any("S-0003 has" in e for e in errs17d),
              str(errs17d))
        check("17.7 an Étiquettes row outside every range refused",
              any("S-0007 is in no Par produit range" in e for e in errs17d), str(errs17d))
        _, _, _, prob17e = load("t17e", et17 + [et17[0]], pp17)
        check("17.8 an ID on two Étiquettes rows refused", any("S-0001 is on rows 2 and 8" in p for p in prob17e),
              str(prob17e))
        et17f = [list(r) for r in et17]
        et17f[0][7] = None
        etiq17f, _, _, _ = load("t17f", et17f, pp17)
        l17f = sachet_lines(build_sql(prod17, etiq17f, sap17, j0))
        check("17.9 an empty Emplacement keeps its box", "'Au box', 'Box 1', NULL, 'J0');" in l17f.get("S-0001", ""),
              l17f.get("S-0001"))

        # Case 18: "Ramenés au local, hors liste": reported, never inserted
        pp18 = [_pp("Harlequin", "4446", 1, 2, 2, 0, local=4), _pp("Amnesia Haze", "A01", 3, 4, 1, 1)]
        etiq18, prod18, sap18, _ = load("t18", et6, pp18)
        check("18.1 validates", validate(prod18, etiq18, sap18) == [], str(validate(prod18, etiq18, sap18)))
        out18 = dry(prod18, etiq18, sap18)
        check("18.2 dry run reports them",
              "Not imported, no label: 4 bag(s) 'Ramenés au local, hors liste' (Harlequin 4)" in out18
              and "not imported: 4 at the local without a label" in out18, out18)
        sql18 = build_sql(prod18, etiq18, sap18, j0)
        check("18.3 the SQL header reports them, the bags stay those of the labels",
              "-- Not imported, no label: 4 bag(s)" in sql18 and len(sachet_lines(sql18)) == 4
              and "-- Bags: 4 (Box 1 3, Box 2 1, special 0), 1000 g" in sql18, sql18[:600])
        _, prod18b, _, _ = load("t18b", et6, [_pp("Harlequin", "4446", 1, 2, 2, 0, local=-1), pp18[1]])
        check("18.4 a negative count refused", any("cannot be negative" in e for e in validate(prod18b, etiq18, sap18)), "")

        # Case 19: --sans leaves a whole product out of J0, loudly, and only that one
        et19 = _et("Harlequin", "4446", 250, 1, 2) + _et("Trim CTF Heaven", None, None, 3, 4)
        pp19 = [_pp("Harlequin", "4446", 1, 2, 2, 0), _pp("Trim CTF Heaven", None, 3, 4, 2, 0)]
        etiq19, prod19, sap19, _ = load("t19", et19, pp19, [["S-0004", "reste", 480]])
        check("19.0 without --sans the missing weight is refused",
              any("S-0003" in e and "no Grammage" in e for e in validate(prod19, etiq19, sap19)), "")
        k_prod, k_etiq, k_sap, out19, e19 = leave_out(prod19, etiq19, sap19, ["Trim CTF Heaven"])
        check("19.1 left out: the rest validates", e19 == [] and validate(k_prod, k_etiq, k_sap) == [],
              str(e19 + validate(k_prod, k_etiq, k_sap)))
        check("19.2 its labels and Sacs a part rows go with it",
              [p["produit"] for p in out19] == ["Trim CTF Heaven"] and "S-0003" not in k_etiq and k_sap == {}, "")
        check("19.3 totals hold the rest only", totals(planned_bags(k_prod, k_etiq, k_sap))["bags"] == 2, "")
        check("19.4 an unknown name refused",
              any("'Nope': no Par produit row" in e for e in leave_out(prod19, etiq19, sap19, ["Nope"])[4]), "")
        out19d = dry(k_prod, k_etiq, k_sap, left_out=out19)
        check("19.5 the dry run says so",
              "Left out of this J0 (--sans): Trim CTF Heaven (row 3) S-0003..S-0004, 2 label(s)." in out19d, out19d)
        sql19 = build_sql(k_prod, k_etiq, k_sap, j0, left_out=out19)
        check("19.6 the SQL says so, in its header and in the run's output",
              "-- Left out of this J0 (--sans): Trim CTF Heaven" in sql19
              and "\\echo 'Left out of this J0 (--sans): Trim CTF Heaven" in sql19
              and "'S-0003'" not in sql19 and "'Trim CTF Heaven'" not in sql19, sql19[:500])
        check("19.7 an echo doubles its quotes", psql_echo("a 'b' c") == "\\echo 'a ''b'' c'", psql_echo("a 'b' c"))

        # Case 20: --ramenes-local, the bags at the local without a label
        pp20 = [_pp("White Widow", "4399", 1, 2, 2, 0, local=2), _pp("Gelato", "4426", 3, 3, 1, 0),
                _pp("Small bud OG", "4450", 4, 4, 1, 0, local=1)]
        pp20[2][2] = 500
        et20 = _et("White Widow", "4399", 250, 1, 2) + _et("Gelato", "4426", 250, 3, 3) + _et("Small bud OG", "4450", 500, 4, 4)
        _, prod20, _, prob20 = load("t20", et20, pp20)
        b20 = sachets_ramenes(prod20)
        check("20.0 the Grammage of Par produit is read",
              prob20 == [] and [p["grammage"] for p in prod20] == [250, 250, 500], str(prob20))
        check("20.1 numbered from S-1401 in row order, n/N within the row",
              [(b["id"], b["produit"], b["batch"], b["grammage"], b["rang"]) for b in b20]
              == [("S-1401", "White Widow", "4399", 250, "1/2"), ("S-1402", "White Widow", "4399", 250, "2/2"),
                  ("S-1403", "Small bud OG", "4450", 500, "1/1")], str(b20))
        check("20.2 a first number below S-1401 refused", any("--premier 1400" in e for e in ramenes_errors(prod20, 1400)), "")
        prod20b = [dict(p, grammage=None) if p["produit"] == "Small bud OG" else p for p in prod20]
        check("20.3 a local bag without a Grammage refused",
              any("Small bud OG" in e and "no Grammage" in e for e in ramenes_errors(prod20b, 1401)), "")
        check("20.4 ID ranges", plages(["S-1401", "S-1402", "S-1403", "S-1407"]) == "S-1401 à S-1403, S-1407",
              plages(["S-1401", "S-1402", "S-1403", "S-1407"]))
        sql20 = build_sql_ramenes(b20, j0, ("x.xlsx", "cd" * 32))
        head20, _, tail20 = sql20.partition("\\if :executer_local\n")
        run20, _, reh20 = tail20.partition("\\else")
        check("20.5 guards: counter, J0 written, IDs, references, case",
              all(s in head20 for s in ("if v is distinct from 1400 then", "where reference like 'J0 %'",
                                        "already exist", "no such Réf. CBDOO", "differ only by case")), "")
        check("20.6 a bag En stock local with its variety's slot",
              "values ('S-1403', 'S-1403', 'Small bud OG', '4450', 500, '2026-10-20'::date, 'En stock local',"
              " (select emplacement from public.reference where ref_cbdoo = 'Small bud OG'));" in head20, "")
        check("20.7 one Inventaire row per variety, as app.j0_stock writes them",
              "(1, 'White Widow', 2, 500, 'S-1401 à S-1402')" in head20 and "(2, 'Small bud OG', 1, 500, 'S-1403')" in head20
              and "'Inventaire', 'Inventaire', 'J0 20/10/2026', 'Lukasz'::public.acteur" in head20, "")
        check("20.8 the counter ends on the last ID",
              "update public._compteur set valeur = 1403 where cle = 'sachet';" in head20, "")
        check("20.9 COMMIT only with executer_local, ROLLBACK otherwise",
              "commit;" in run20 and "commit;" not in head20 + reh20 and "rollback;" in reh20
              and "\\if :{?executer_local}\n\\else\n\\set executer_local off\n\\endif\n" in sql20, "")
        check("20.10 listings 0 to 4 printed by both runs", all(f"\\echo '{k}." in head20 for k in range(5)), "")
        check("20.11 the J0 switch does not run it", "executer_j0" not in sql20, "")
        check("20.12 a Journal row", "'J0 : sachets ramenés au local', '', '3 sachet(s) S-1401 à S-1403 · 1000 g" in head20, "")

    except Exception as exc:
        failures.append(f"  EXCEPTION: {exc}")
        traceback.print_exc()
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)

    if failures:
        print("SELFTEST FAILED:")
        for f in failures:
            print(f)
        sys.exit(1)
    print("SELFTEST PASSED")


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------

def run_ramenes(args, produits, problems, j0_date, source):
    bags = sachets_ramenes(produits, args.premier)
    errors = problems + ramenes_errors(produits, args.premier)
    if not bags and not problems:
        errors.append("  No bag in 'Ramenés au local, hors liste'.")
    if errors:
        print("ERROR: Validation failed. Fix the following before running:", file=sys.stderr)
        for e in errors:
            print(e, file=sys.stderr)
        sys.exit(2)
    out_path = Path(DEFAULT_SQL_LOCAL if args.output == str(DEFAULT_SQL) else args.output)
    if args.dry_run:
        dry_run_ramenes(bags, j0_date, out_path)
        return
    t = {"bags": len(bags), "grams": sum(b["grammage"] for b in bags)}
    missed = expectation_errors(t, args.expect_bags, args.expect_grams)
    if missed:
        print("ERROR: the workbook does not match the expected count:", file=sys.stderr)
        for e in missed:
            print(e, file=sys.stderr)
        sys.exit(3)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(build_sql_ramenes(bags, j0_date, source), encoding="utf-8", newline="\n")
    print(f"SQL written: {out_path}")
    print(f"sha256: {sha256_of(out_path)}")
    print(f"Bags: {t['bags']} En stock local, {bags[0]['id']} to {bags[-1]['id']}, {t['grams']} g,"
          f" {len(par_ref(bags))} variety(ies)")
    print("Rehearsal, then the run with -v executer_local=1 (deploy/stock-j0.md).")


def main():
    parser = argparse.ArgumentParser(
        description="Generate the J0 stock import SQL for the LUMECAV CRM."
    )
    parser.add_argument(
        "xlsx", nargs="?", default=str(DEFAULT_XLSX),
        help="The label workbook, used as is (default: the v3 copy in docs/reference/sources)"
    )
    parser.add_argument("--date", metavar="YYYY-MM-DD", help="J0 date (required)")
    parser.add_argument(
        "--dry-run", action="store_true",
        help="Print per-product summary and totals; write no files"
    )
    parser.add_argument(
        "--taux", metavar="FILE",
        help="CSV file (Produit;Taux) to set taux_recommande on each product"
    )
    parser.add_argument(
        "--output", metavar="FILE", default=str(DEFAULT_SQL),
        help=f"Output SQL file (default: {DEFAULT_SQL}, gitignored)"
    )
    parser.add_argument(
        "--expect-bags", metavar="N", type=int,
        help="Refuse unless the workbook gives exactly N bags (Lukasz's paper count)"
    )
    parser.add_argument(
        "--expect-grams", metavar="G", type=int,
        help="Refuse unless the bags weigh exactly G grams in total"
    )
    parser.add_argument(
        "--ramenes-local", action="store_true",
        help="After J0: the 'Ramenés au local, hors liste' bags, numbered from --premier"
             f" (default output {DEFAULT_SQL_LOCAL.name}, switch -v executer_local=1)"
    )
    parser.add_argument(
        "--premier", metavar="N", type=int, default=CRM_FLOOR,
        help=f"--ramenes-local: the first bag number (default {CRM_FLOOR}; the counter must be N-1)"
    )
    parser.add_argument(
        "--sans", metavar="PRODUIT", action="append", default=[],
        help="Leave this Par produit name (all its rows and labels) out of this J0; repeatable"
    )
    parser.add_argument(
        "--crm-floor", metavar="N", type=int, default=CRM_FLOOR,
        help=f"First bag number the CRM prints (default {CRM_FLOOR}, the 0738 counter);"
             " labels from there up are refused"
    )
    parser.add_argument(
        "--selftest", action="store_true",
        help="Run internal self-test with synthetic workbooks and exit"
    )
    args = parser.parse_args()

    if args.selftest:
        run_selftest()
        return

    if not args.date:
        print("ERROR: --date YYYY-MM-DD is required", file=sys.stderr)
        sys.exit(1)
    try:
        j0_date = date.fromisoformat(args.date)
    except ValueError:
        print(f"ERROR: --date must be YYYY-MM-DD, got: {args.date!r}", file=sys.stderr)
        sys.exit(1)

    xlsx_path = Path(args.xlsx)
    if not xlsx_path.exists():
        print(f"ERROR: Workbook not found: {xlsx_path}", file=sys.stderr)
        sys.exit(1)
    source = (xlsx_path.name, sha256_of(xlsx_path))
    print(f"Workbook: {xlsx_path} (sha256 {source[1]})", flush=True)

    etiquettes, produits, sacs_a_part, problems = load_workbook_data(xlsx_path)

    if args.ramenes_local:
        run_ramenes(args, produits, problems, j0_date, source)
        return

    taux = None
    if args.taux:
        taux_path = Path(args.taux)
        if not taux_path.exists():
            print(f"ERROR: Taux file not found: {taux_path}", file=sys.stderr)
            sys.exit(1)
        taux = load_taux_csv(taux_path)

    produits, etiquettes, sacs_a_part, left_out, sans_errors = leave_out(
        produits, etiquettes, sacs_a_part, args.sans)
    errors = problems + sans_errors + validate(produits, etiquettes, sacs_a_part, taux, args.crm_floor)
    if not produits and not problems:
        errors.append("  No products found in Par produit.")
    if errors:
        print("ERROR: Validation failed. Fix the following before running:", file=sys.stderr)
        for e in errors:
            print(e, file=sys.stderr)
        print(f"{len(errors)} problem(s).", file=sys.stderr)
        sys.exit(2)

    if args.dry_run:
        dry_run_summary(produits, etiquettes, sacs_a_part, j0_date, args.output, taux, left_out)
        return

    t = totals(planned_bags(produits, etiquettes, sacs_a_part))
    missed = expectation_errors(t, args.expect_bags, args.expect_grams)
    if missed:
        print("ERROR: the workbook does not match the expected count:", file=sys.stderr)
        for e in missed:
            print(e, file=sys.stderr)
        sys.exit(3)
    for w in case_spacing_warnings(produits) + duplicate_name_warnings(produits):
        print(w)
    for line in left_out_lines(left_out) + hors_liste_lines(produits):
        print(line)
    if args.expect_bags is None or args.expect_grams is None:
        print("NOTE: --expect-bags and --expect-grams were not both given: the totals were not"
              " checked against the paper count.")

    sql = build_sql(produits, etiquettes, sacs_a_part, j0_date, taux, source, args.crm_floor, left_out)
    out_path = Path(args.output)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(sql, encoding="utf-8", newline="\n")

    print(f"SQL written: {out_path}")
    print(f"sha256: {sha256_of(out_path)}")
    print(f"Products: {len(produits)} row(s)")
    print(totals_line(t))
    print("Next (deploy/stock-j0.md): copy it to the VPS, check the sha256, run the rehearsal:")
    print("  docker exec -i supabase-db psql -U postgres -P pager=off < /tmp/stock-j0.sql")


if __name__ == "__main__":
    main()
