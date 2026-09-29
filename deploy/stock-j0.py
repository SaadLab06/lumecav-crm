#!/usr/bin/env python3
"""
J0 stock import tool for LUMECAV CRM.

Reads the label workbook (etiquettes_liste_v2-3.xlsx, or the filled copy Lukasz returns)
and generates ONE SQL file that, in a single transaction:
  1. refuses if J0 already ran or if any of its label IDs already exists;
  2. upserts public.reference for each product;
  3. inserts public.sachet rows for stuck labels only (box first, then local); bags at
     the box carry plan_id 'J0', so the first box plan never lists them as "à déposer";
  4. prints three listings: what it inserted, per place (to compare with the dry run); the
     bags already in the CRM that J0 counts too; the validated lines J0 counts without bags;
  5. then EITHER (rehearsal, the default) rolls everything back, OR (psql -v executer_j0=1)
     calls app.j0_stock(<date>, 'Lukasz') and commits. Both runs print the same listings,
     so the import's output records what J0 counted.

Optionally reads a 'Sacs à part' sheet for separately weighed bags (small bud, trim, or
remainder bags, and the labels printed without a weight).

Label IDs from S-1401 up belong to the CRM (supabase/migrations/0738_sachet_numero.sql,
counter public._compteur 'sachet'): a workbook that reaches them is refused.

Usage (deploy/stock-j0.md is the runbook):
  python deploy/stock-j0.py [WORKBOOK] --date 2026-10-06 --dry-run
  python deploy/stock-j0.py [WORKBOOK] --date 2026-10-06 --expect-bags 1150 --expect-grams 301250
  python deploy/stock-j0.py [WORKBOOK] --date 2026-10-06 --taux taux.csv
  python deploy/stock-j0.py --selftest
WORKBOOK defaults to docs/reference/sources/etiquettes_liste_v2-3.xlsx.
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
    / "docs" / "reference" / "sources" / "etiquettes_liste_v2-3.xlsx"
)
DEFAULT_SQL = Path(__file__).parent / "stock-j0.sql"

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

def _sheet(wb, *names):
    for n in names:
        if n in wb.sheetnames:
            return wb[n]
    raise KeyError(f"Sheet not found: {names}")


def _cells(row, n):
    row = tuple(row or ())
    return row[:n] + (None,) * (n - len(row[:n]))


# Retour collage: (column index, words its header must contain), so a column inserted or
# moved by hand is refused instead of read as the wrong number.
RC_HEADERS = [
    (0, ("produit",)), (2, ("batch",)), (5, ("imprim",)), (6, ("premier",)),
    (7, ("dernier",)), (8, ("coll", "box")), (9, ("coll", "local")),
]
ET_HEADERS = [(0, ("id",)), (1, ("produit",)), (3, ("batch",)), (4, ("grammage",))]
SAP_HEADERS = [(0, ("id",)), (1, ("type",)), (2, ("poids",))]


def check_headers(sheet_name, header, expected):
    problems = []
    cells = _cells(header, max(i for i, _ in expected) + 1)
    for i, words in expected:
        h = norm(cells[i])
        if not all(w in h for w in words):
            problems.append(
                f"  {sheet_name}: column {chr(65 + i)} is {cells[i]!r},"
                f" expected a header with {' and '.join(repr(w) for w in words)}"
                f" (a column was added or moved?)"
            )
    return problems


def load_workbook_data(xlsx_path: Path):
    """
    Returns (etiquettes, retour_collage, sacs_a_part, problems).

    etiquettes:     {id -> {id, produit, categorie, batch, grammage}}
    retour_collage: list of product dicts (one per row, in sheet order)
    sacs_a_part:    {id -> {type, poids, poids_err}}  from the optional 'Sacs à part' sheet
    problems:       header and cell errors found while reading
    """
    wb = openpyxl.load_workbook(str(xlsx_path), read_only=True, data_only=True)
    problems = []

    # --- Etiquettes ---
    ws_et = _sheet(wb, "Etiquettes", "Étiquettes")
    rows_et = list(ws_et.iter_rows(values_only=True))
    problems += check_headers(ws_et.title, rows_et[0] if rows_et else (), ET_HEADERS)
    etiquettes = {}
    for row in rows_et[1:]:
        sachet_id, produit, categorie, batch, grammage, _texte = _cells(row, 6)
        if not sachet_id:
            continue
        sid = str(sachet_id).strip()
        g, err = to_int(grammage)
        if err:
            problems.append(f"  Etiquettes: {sid} Grammage {err}")
        etiquettes[sid] = {
            "id": sid,
            "produit": str(produit).strip() if produit else None,
            "categorie": str(categorie).strip() if categorie else None,
            "batch": str(batch).strip() if batch is not None and str(batch).strip() else None,
            "grammage": g,
        }

    # --- Retour collage ---
    ws_rc = _sheet(wb, "Retour collage")
    rows_rc = list(ws_rc.iter_rows(values_only=True))
    problems += check_headers(ws_rc.title, rows_rc[0] if rows_rc else (), RC_HEADERS)
    retour = []
    for numero, row in enumerate(rows_rc[1:], start=2):
        (produit, categorie, batch, grammage, comptage, imprimes,
         premier_id, dernier_id, colles_box, colles_local, _restantes) = _cells(row, 11)
        if not produit or str(produit).strip().upper() == "TOTAL":
            continue
        name = str(produit).strip()
        values = {}
        for key, raw in (("grammage", grammage), ("comptage", comptage), ("imprimes", imprimes),
                         ("colles_box", colles_box), ("colles_local", colles_local)):
            v, err = to_int(raw)
            if err:
                problems.append(f"  {name} (row {numero}): {key} {err}")
            values[key] = v
        retour.append({
            "row": numero,
            "produit": name,
            "categorie": categorie,
            "batch": str(batch).strip() if batch is not None and str(batch).strip() else None,
            "grammage": values["grammage"],
            "comptage": values["comptage"],
            "imprimes": values["imprimes"],
            "premier_id": str(premier_id).strip() if premier_id else None,
            "dernier_id": str(dernier_id).strip() if dernier_id else None,
            "colles_box": values["colles_box"],
            "colles_local": values["colles_local"],
        })

    # --- Optional "Sacs à part" sheet ---
    sacs_a_part = {}
    sap_sheet_name = next((n for n in wb.sheetnames if norm(n) == "sacs a part"), None)
    if sap_sheet_name:
        ws_sa = wb[sap_sheet_name]
        rows_sa = list(ws_sa.iter_rows(values_only=True))
        problems += check_headers(sap_sheet_name, rows_sa[0] if rows_sa else (), SAP_HEADERS)
        for row in rows_sa[1:]:
            sid_raw, typ_raw, poids_raw = _cells(row, 3)
            if not sid_raw:
                continue
            sid = str(sid_raw).strip()
            typ = norm(typ_raw) if typ_raw is not None else None
            if typ == "smallbud":
                typ = "small bud"
            poids, err = to_int(poids_raw)
            if sid in sacs_a_part:
                problems.append(f"  Sacs a part: {sid} is listed twice")
            sacs_a_part[sid] = {"type": typ, "poids": poids, "poids_err": err}

    wb.close()
    return etiquettes, retour, sacs_a_part, problems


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

def range_overlap_errors(retour):
    """Two rows whose Premier ID..Dernier ID ranges share a label ID (any names)."""
    spans = []
    for p in retour:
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


def validate(retour, etiquettes, sacs_a_part, taux=None, crm_floor=CRM_FLOOR):
    """
    Returns a list of error strings.
    All products in retour are in scope (all-or-nothing, no filter).
    """
    errors = []
    known_products = {p["produit"] for p in retour}
    all_stuck_ids = set()
    errors += range_overlap_errors(retour)

    for p in retour:
        name = p["produit"]

        # The name becomes a Réf. CBDOO: an Alt+Enter line break in the cell is refused.
        if CONTROLE_RE.search(name):
            errors.append(
                f"  {name!r} (row {p['row']}): the product name holds a line break or a control"
                f" character (Alt+Enter in the cell?)"
            )
            continue

        # Collees must be filled; None = not filled at all, 0 = valid (no bags)
        if p["colles_box"] is None or p["colles_local"] is None:
            errors.append(
                f"  {name}: Collees au box or Collees au local is empty"
                f" (fill the Retour collage sheet before running; 0 is a valid value)"
            )
            continue
        if p["colles_box"] < 0 or p["colles_local"] < 0:
            errors.append(f"  {name}: Collees au box and Collees au local cannot be negative")
            continue

        if p["imprimes"] is None:
            errors.append(f"  {name}: Etiquettes imprimees is empty")
            continue

        total_colles = p["colles_box"] + p["colles_local"]
        if total_colles > p["imprimes"]:
            errors.append(
                f"  {name}: Collees au box ({p['colles_box']})"
                f" + Collees au local ({p['colles_local']})"
                f" = {total_colles} exceeds Etiquettes imprimees ({p['imprimes']})"
            )

        if not p["premier_id"] or not p["dernier_id"]:
            errors.append(f"  {name}: Premier ID or Dernier ID is empty")
            continue
        try:
            start = id_to_int(p["premier_id"])
            end = id_to_int(p["dernier_id"])
        except ValueError as exc:
            errors.append(f"  {name}: {exc} (Premier ID and Dernier ID look like S-0001)")
            continue

        # S-1401 upward is the CRM's own numbering (0738): a pre-printed label there would
        # clash with a bag the CRM prints.
        if end >= crm_floor or start >= crm_floor:
            errors.append(
                f"  {name}: range {p['premier_id']}..{p['dernier_id']} reaches"
                f" {int_to_id(crm_floor)}, the first ID the CRM prints itself"
                f" (label IDs from {int_to_id(crm_floor)} up are reserved)"
            )
            continue

        range_size = end - start + 1
        if range_size != p["imprimes"]:
            errors.append(
                f"  {name}: ID range {p['premier_id']}..{p['dernier_id']}"
                f" = {range_size} IDs, expected {p['imprimes']}"
                f" (Etiquettes imprimees)"
            )

        stuck_count = p["colles_box"] + p["colles_local"]
        special_counts = {"small bud": 0, "trim": 0}

        for offset in range(stuck_count):
            sid = int_to_id(start + offset)
            # One label, one bag: a label counted by two rows would be two bags in the dry run.
            if sid in all_stuck_ids:
                errors.append(
                    f"  {name} (row {p['row']}): sachet {sid} is already counted by another row"
                    f" (their Premier ID..Dernier ID ranges overlap)"
                )
                continue
            all_stuck_ids.add(sid)

            # M4: ID must lie inside Premier ID..Dernier ID
            sid_n = id_to_int(sid)
            if sid_n < start or sid_n > end:
                errors.append(
                    f"  {name}: sachet {sid} is outside range"
                    f" {p['premier_id']}..{p['dernier_id']}"
                )
                continue

            if sid not in etiquettes:
                errors.append(f"  {name}: sachet {sid} not found in Etiquettes sheet")
                continue

            # M4: product name match (trimmed, case-sensitive)
            et_produit = etiquettes[sid].get("produit")
            if et_produit != name:
                errors.append(
                    f"  {name}: sachet {sid} is listed under {et_produit!r}"
                    f" in Etiquettes sheet (expected {name!r})"
                )

            batch = etiquettes[sid].get("batch")
            if batch and CONTROLE_RE.search(batch):
                errors.append(
                    f"  {name}: sachet {sid} has a line break or a control character"
                    f" in its Batch {batch!r} (Etiquettes)"
                )

            # Weight: must come from Etiquettes or Sacs a part
            grammage = etiquettes[sid]["grammage"]
            has_weight = grammage is not None
            sap = sacs_a_part.get(sid)

            if has_weight and grammage <= 0:
                errors.append(
                    f"  {name}: sachet {sid} has Grammage {grammage} in Etiquettes"
                    f" (must be more than 0; if unknown, leave it empty and weigh the bag"
                    f" in 'Sacs a part')"
                )
            if not has_weight and sap is None:
                errors.append(
                    f"  {name}: sachet {sid} has no Grammage in Etiquettes"
                    f" and no entry in 'Sacs a part'"
                    f" (weigh it and list it there, type reste)"
                )

            # Sacs a part entry validation. A bag listed there is weighed: its Poids pese is
            # required even when the label has a printed Grammage, never replaced by it.
            if sap is not None:
                typ = sap.get("type")
                if sap.get("poids_err"):
                    errors.append(f"  {name}: sachet {sid} in 'Sacs a part': Poids pese {sap['poids_err']}")
                elif sap.get("poids") is None:
                    errors.append(
                        f"  {name}: sachet {sid} is in 'Sacs a part' but Poids pese is empty"
                        f" (weigh the bag: the printed Grammage is not used for a bag listed there)"
                    )
                elif sap["poids"] <= 0:
                    errors.append(f"  {name}: sachet {sid} in 'Sacs a part': Poids pese must be more than 0")
                if typ not in VALID_SAP_TYPES:
                    errors.append(
                        f"  {name}: sachet {sid} in 'Sacs a part' has type {typ!r}"
                        f"; must be one of: {', '.join(sorted(VALID_SAP_TYPES))}"
                    )
                elif typ in ("small bud", "trim"):
                    special_counts[typ] += 1
                    if special_counts[typ] > 1:
                        errors.append(
                            f"  {name}: more than one '{typ}' bag in 'Sacs a part'"
                            f" (at most one per variety and kind)"
                        )

    # Sacs a part entries outside every product's stuck range
    for sid in sacs_a_part:
        if sid not in all_stuck_ids:
            errors.append(
                f"  Sacs a part: sachet {sid} is not a stuck label"
                f" (not within any product's Collees range)"
            )

    # Taux: unknown products
    if taux:
        for produit in taux:
            if produit not in known_products:
                errors.append(
                    f"  --taux: product {produit!r} not found in Retour collage"
                )

    return errors


# ---------------------------------------------------------------------------
# Warnings (dry run and generation): nothing refused, everything shown
# ---------------------------------------------------------------------------

def case_spacing_warnings(retour):
    """Return warning lines for names that differ only by case or whitespace."""
    normalized = {}
    warnings = []
    for p in retour:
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


def _stuck(p):
    if p["colles_box"] is None or p["colles_local"] is None:
        return "not filled"
    return f"{p['colles_box']} box + {p['colles_local']} local"


def duplicate_name_warnings(retour):
    """The same product name on two rows: both become one variety (one Réf. CBDOO)."""
    by_name = {}
    for p in retour:
        by_name.setdefault(p["produit"], []).append(p)
    warnings = []
    for name, rows in by_name.items():
        if len(rows) < 2:
            continue
        parts = [
            f"row {p['row']} {p['premier_id']}..{p['dernier_id']}"
            f" (batch {p['batch'] or 'none'}, {p['categorie'] or 'no category'},"
            f" stuck {_stuck(p)})"
            for p in rows
        ]
        warnings.append(
            f"  WARNING: {name!r} is on {len(rows)} rows: {'; '.join(parts)}."
            f" Their bags merge into one variety. To leave one row out of the stock,"
            f" write 0 in both of its Collees columns."
        )
    return warnings


def box_count_notes(retour):
    """Collees au box against Karol's box count (Comptage Karol (box)), for the paper check."""
    notes = []
    for p in retour:
        if p.get("comptage") is None or p["colles_box"] is None:
            continue
        if p["colles_box"] != p["comptage"]:
            notes.append(
                f"  NOTE: {p['produit']} (row {p['row']}): Collees au box {p['colles_box']},"
                f" Comptage Karol (box) {p['comptage']}"
            )
    return notes


# ---------------------------------------------------------------------------
# What will be inserted
# ---------------------------------------------------------------------------

def planned_bags(retour, etiquettes, sacs_a_part):
    """One dict per bag to insert, in sheet order: id, produit, batch, poids, lieu, special, plan_id."""
    bags = []
    for p in retour:
        start = id_to_int(p["premier_id"])
        box_n = p["colles_box"]
        for offset in range(box_n + p["colles_local"]):
            sid = int_to_id(start + offset)
            sap = sacs_a_part.get(sid)
            et = etiquettes.get(sid, {})
            poids = (
                sap["poids"] if sap and sap.get("poids") is not None
                else et.get("grammage") or 0
            )
            sap_type = sap.get("type") if sap else None
            if sap_type in SPECIAL_COL:
                lieu, special = "En stock local", SPECIAL_COL[sap_type]
            else:
                lieu, special = ("Au box" if offset < box_n else "En stock local"), None
            bags.append({
                "id": sid,
                "produit": p["produit"],
                "batch": et.get("batch"),
                "poids": poids,
                "lieu": lieu,
                "special": special,
                "plan_id": PLAN_J0 if lieu == "Au box" and special is None else None,
            })
    return bags


def totals(bags):
    t = {"bags": len(bags), "grams": sum(b["poids"] for b in bags), "box": 0, "local": 0, "special": 0}
    for b in bags:
        if b["special"]:
            t["special"] += 1
        elif b["lieu"] == "Au box":
            t["box"] += 1
        else:
            t["local"] += 1
    return t


def expectation_errors(t, expect_bags=None, expect_grams=None):
    errors = []
    if expect_bags is not None and t["bags"] != expect_bags:
        errors.append(f"  --expect-bags {expect_bags}: the workbook gives {t['bags']} bags")
    if expect_grams is not None and t["grams"] != expect_grams:
        errors.append(f"  --expect-grams {expect_grams}: the workbook gives {t['grams']} g")
    return errors


# ---------------------------------------------------------------------------
# Dry-run summary
# ---------------------------------------------------------------------------

def dry_run_summary(retour, etiquettes, sacs_a_part, j0_date: date,
                    sql_path: str, taux=None):
    bags = planned_bags(retour, etiquettes, sacs_a_part)
    print(f"DRY RUN: J0 date {j0_date.isoformat()}, {len(retour)} product row(s)")
    warnings = case_spacing_warnings(retour) + duplicate_name_warnings(retour)
    for w in warnings:
        print(w)
    print()

    rows_per_name = {}
    for p in retour:
        rows_per_name[p["produit"]] = rows_per_name.get(p["produit"], 0) + 1
    for p in retour:
        mine = [b for b in bags if b["produit"] == p["produit"]
                and id_to_int(p["premier_id"]) <= id_to_int(b["id"]) <= id_to_int(p["dernier_id"])]
        box = [b for b in mine if b["lieu"] == "Au box"]
        local = [b for b in mine if b["lieu"] == "En stock local" and not b["special"]]
        specials = [f"{b['special']} {b['id']} {b['poids']} g" for b in mine if b["special"]]
        box_g, local_g = sum(b["poids"] for b in box), sum(b["poids"] for b in local)
        skip_n = p["imprimes"] - p["colles_box"] - p["colles_local"]
        label = p["produit"] + (f" (row {p['row']})" if rows_per_name[p["produit"]] > 1 else "")
        line = (
            f"  {label}: box {len(box)} bags ({box_g} g)"
            f" | local {len(local)} bags ({local_g} g)"
            f" | skipped {skip_n} | subtotal {sum(b['poids'] for b in mine)} g"
        )
        if specials:
            line += f" | special: {', '.join(specials)}"
        print(line)

    notes = box_count_notes(retour)
    if notes:
        print()
        print("Collees au box differs from Karol's box count on these rows (check before running):")
        for n in notes:
            print(n)

    t = totals(bags)
    print()
    print(f"Bags: {t['bags']} (box {t['box']}, local {t['local']}, special {t['special']})")
    print(f"Total: {t['grams']} g ({t['grams'] / 1000:.3f} kg)")
    if taux:
        print(f"Taux rates: {len(taux)} product(s)")
    print(f"SQL would be written to: {sql_path}")
    print(f"To generate it with these totals checked: --expect-bags {t['bags']} --expect-grams {t['grams']}")


# ---------------------------------------------------------------------------
# SQL generation
# ---------------------------------------------------------------------------

def build_sql(retour, etiquettes, sacs_a_part, j0_date: date, taux=None,
              source=None, crm_floor=CRM_FLOOR) -> str:
    """
    One file, two runs. Without psql variables it is a rehearsal that ends in ROLLBACK;
    with `-v executer_j0=1` it calls app.j0_stock and commits. A misspelt variable, or
    executer_j0=0, therefore rehearses: it never imports.
    """
    date_str = j0_date.isoformat()
    bags = planned_bags(retour, etiquettes, sacs_a_part)
    t = totals(bags)
    out = []

    out.append("-- J0 stock import for LUMECAV CRM (generated by deploy/stock-j0.py)")
    out.append(f"-- Generated: {datetime.now().strftime('%Y-%m-%d %H:%M')}")
    if source:
        out.append(f"-- Workbook: {commentaire(source[0])}  sha256 {source[1]}")
    out.append(f"-- J0 date: {date_str}")
    out.append(f"-- Bags: {t['bags']} (box {t['box']}, local {t['local']}, special {t['special']}),"
               f" {t['grams']} g")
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

    # Upsert reference rows (a name on two rows is upserted twice, harmlessly).
    out.append("-- One reference row per product")
    for name in dict.fromkeys(p["produit"] for p in retour):
        out.append(
            f"insert into public.reference (ref_cbdoo)"
            f" values ({sql_lit(name)})"
            f" on conflict (ref_cbdoo) do nothing;"
        )
    out.append("")

    out.append("-- Bags for stuck labels only. Columns n and total stay null. Special bags (Sacs a part")
    out.append(f"-- small bud / trim) are En stock local. Bags at the box carry plan_id '{PLAN_J0}': they are")
    out.append("-- already in place, so the first box plan does not list them as to drop.")
    for p in retour:
        mine = [b for b in bags if b["produit"] == p["produit"]
                and id_to_int(p["premier_id"]) <= id_to_int(b["id"]) <= id_to_int(p["dernier_id"])]
        out.append(
            f"-- {commentaire(p['produit'])} (row {p['row']}): {p['colles_box']} Au box,"
            f" {p['colles_local']} En stock local,"
            f" {p['imprimes'] - p['colles_box'] - p['colles_local']} skipped"
        )
        for b in mine:
            out.append(
                "insert into public.sachet"
                " (id, qr, ref_cbdoo, batch, poids_g, imprime_le, lieu, special, plan_id)"
                " values"
                f" ({sql_lit(b['id'])}, {sql_lit(b['id'])}, {sql_lit(b['produit'])},"
                f" {sql_lit(b['batch'])}, {b['poids']},"
                f" {sql_lit(date_str)}::date, {sql_lit(b['lieu'])},"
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

    # The three listings are printed by both runs, so the import's output records exactly
    # what app.j0_stock counted, to compare with what Lukasz approved at the rehearsal.
    out.append("-- 1. What this import holds, per place: must equal the dry run's totals.")
    out.append("\\echo '1. Bags of this import, per place (must equal the dry run):'")
    out.append("select s.lieu, coalesce(s.special, '') as special, count(*) as sachets, sum(s.poids_g) as grammes")
    out.append("  from public.sachet s where s.id in (select id from j0_ids)")
    out.append(" group by 1, 2 order by 1, 2;")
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
    out.append("\\echo 'J0 imported and committed. Compare listings 1 to 3 above with the approved rehearsal.'")
    out.append("\\else")
    out.append("-- Rehearsal: nothing is kept.")
    out.append("rollback;")
    out.append("\\echo 'Rehearsal only: everything was rolled back. Run again with -v executer_j0=1 to import.'")
    out.append("\\endif")
    out.append("")
    return "\n".join(out)


# ---------------------------------------------------------------------------
# Self-test
# ---------------------------------------------------------------------------

RC_HEADER_ROW = ["Produit", "Catégorie", "Batch", "Grammage (g)", "Comptage Karol (box)",
                 "Étiquettes imprimées", "Premier ID", "Dernier ID",
                 "Collées au box", "Collées au local", "Restantes"]


def _make_wb(et_rows, rc_rows, sap_rows=None, rc_header=None):
    """Create an openpyxl Workbook with Etiquettes, Retour collage, optional Sacs a part."""
    wb = openpyxl.Workbook()
    wb.remove(wb.active)

    ws_et = wb.create_sheet("Étiquettes")
    ws_et.append(["ID sachet (contenu du QR)", "Produit", "Catégorie",
                  "Batch", "Grammage (g)", "Texte étiquette"])
    for r in et_rows:
        ws_et.append(r)

    ws_rc = wb.create_sheet("Retour collage")
    ws_rc.append(rc_header or RC_HEADER_ROW)
    for r in rc_rows:
        ws_rc.append(r)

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

    def load(name, et, rc, sap=None, rc_header=None):
        p = Path(tmpdir) / f"{name}.xlsx"
        _make_wb(et, rc, sap, rc_header).save(str(p))
        return load_workbook_data(p)

    def sachet_lines(sql):
        return {ln.split("values (", 1)[1].split(",", 1)[0].strip("'"): ln
                for ln in sql.splitlines() if ln.startswith("insert into public.sachet")}

    try:
        j0 = date(2026, 10, 6)

        # Case 1: all-or-nothing refusal
        et1 = (
            [[f"S-{i:04d}", "HARLEQUIN", "Fleurs", "4446", 250, ""] for i in range(1, 89)]
            + [[f"S-{i:04d}", "WHITE WIDOW V3", "Fleurs", "4399", 250, ""] for i in range(89, 96)]
        )
        rc1 = [
            ["HARLEQUIN", "Fleurs", "4446", 250, 83, 88, "S-0001", "S-0088", 40, 2, 46],
            ["WHITE WIDOW V3", "Fleurs", "4399", 250, 6, 7, "S-0089", "S-0095", None, None, None],
        ]
        etiq1, ret1, sap1, prob1 = load("t1", et1, rc1)
        check("1.0 no header problem", prob1 == [], f"problems={prob1}")
        errs1 = validate(ret1, etiq1, sap1)
        check("1.1 WHITE WIDOW unfilled",
              any("WHITE WIDOW V3" in e and "empty" in e for e in errs1), f"errors={errs1}")
        check("1.2 HARLEQUIN no error", not any("HARLEQUIN" in e for e in errs1), f"errors={errs1}")

        # Case 2: M4 label/product mismatch
        et2 = (
            [["S-0001", "WRONG PRODUCT", "Fleurs", "4446", 250, ""]]
            + [[f"S-{i:04d}", "HARLEQUIN", "Fleurs", "4446", 250, ""] for i in range(2, 89)]
        )
        rc2 = [["HARLEQUIN", "Fleurs", "4446", 250, 83, 88, "S-0001", "S-0088", 40, 2, 46]]
        etiq2, ret2, sap2, _ = load("t2", et2, rc2)
        errs2 = validate(ret2, etiq2, sap2)
        check("2.1 S-0001 mismatch error",
              any("S-0001" in e and "WRONG PRODUCT" in e for e in errs2), f"errors={errs2}")

        # Case 3: Sacs a part, reste (weight override) and small bud (special)
        et3 = [[f"S-{i:04d}", "AMNESIA", "Fleurs", "B01", 250 if i != 9 else None, ""]
               for i in range(1, 11)]
        rc3 = [["AMNESIA", "Fleurs", "B01", 250, 9, 10, "S-0001", "S-0010", 8, 2, 0]]
        sap3 = [["S-0003", "reste", 130], ["S-0009", "Small bud", 400]]
        etiq3, ret3, sap3d, _ = load("t3", et3, rc3, sap3)
        errs3 = validate(ret3, etiq3, sap3d)
        check("3.1 no errors", errs3 == [], f"errors={errs3}")
        sql3 = build_sql(ret3, etiq3, sap3d, j0)
        l3 = sachet_lines(sql3)
        check("3.2 reste weight 130", ", 130," in l3.get("S-0003", ""), l3.get("S-0003"))
        check("3.3 reste no special", ", NULL, 'J0');" in l3.get("S-0003", ""), l3.get("S-0003"))
        check("3.4 small bud special col", "'smallbud'" in l3.get("S-0009", ""), l3.get("S-0009"))
        check("3.5 small bud local", "'En stock local'" in l3.get("S-0009", ""), l3.get("S-0009"))
        check("3.6 small bud weight 400", ", 400," in l3.get("S-0009", ""), l3.get("S-0009"))
        check("3.7 unstuck absent", "'S-0011'" not in sql3, "")

        # Case 4: missing Grammage refusal (no Sacs a part)
        et4 = [["S-0001", "TRIM SOLEIL", "Trim", "T99", None, ""],
               ["S-0002", "TRIM SOLEIL", "Trim", "T99", None, ""]]
        rc4 = [["TRIM SOLEIL", "Trim", "T99", None, 2, 2, "S-0001", "S-0002", 0, 2, 0]]
        etiq4, ret4, sap4, _ = load("t4", et4, rc4)
        errs4 = validate(ret4, etiq4, sap4)
        check("4.1 missing grammage error",
              any("S-0001" in e and "Grammage" in e for e in errs4), f"errors={errs4}")

        # Case 4b: missing Grammage override via Sacs a part (one trim bag)
        et4b = [["S-0001", "TRIM SOLEIL", "Trim", "T99", None, ""],
                ["S-0002", "TRIM SOLEIL", "Trim", "T99", 500, ""]]
        rc4b = [["TRIM SOLEIL", "Trim", "T99", None, 2, 2, "S-0001", "S-0002", 0, 2, 0]]
        etiq4b, ret4b, sap4bd, _ = load("t4b", et4b, rc4b, [["S-0001", "trim", 800]])
        errs4b = validate(ret4b, etiq4b, sap4bd)
        check("4b.1 override no error", errs4b == [], f"errors={errs4b}")
        l4b = sachet_lines(build_sql(ret4b, etiq4b, sap4bd, j0))
        check("4b.2 trim special", "'trim'" in l4b.get("S-0001", ""), l4b.get("S-0001"))
        check("4b.3 trim local", "'En stock local'" in l4b.get("S-0001", ""), l4b.get("S-0001"))
        check("4b.4 trim weight 800", ", 800," in l4b.get("S-0001", ""), l4b.get("S-0001"))

        # Case 5: duplicate special bag (two trim entries for same product)
        et5 = [["S-0001", "HARLEQUIN", "Fleurs", "4446", 250, ""],
               ["S-0002", "HARLEQUIN", "Fleurs", "4446", 250, ""]]
        rc5 = [["HARLEQUIN", "Fleurs", "4446", 250, 2, 2, "S-0001", "S-0002", 1, 1, 0]]
        etiq5, ret5, sap5d, _ = load("t5", et5, rc5, [["S-0001", "trim", 50], ["S-0002", "trim", 60]])
        errs5 = validate(ret5, etiq5, sap5d)
        check("5.1 duplicate trim error",
              any("more than one" in e and "trim" in e for e in errs5), f"errors={errs5}")

        # Case 6: --taux
        et6 = (
            [[f"S-{i:04d}", "HARLEQUIN", "Fleurs", "4446", 250, ""] for i in range(1, 3)]
            + [[f"S-{i:04d}", "AMNESIA", "Fleurs", "A01", 250, ""] for i in range(3, 5)]
        )
        rc6 = [
            ["HARLEQUIN", "Fleurs", "4446", 250, 2, 2, "S-0001", "S-0002", 1, 1, 0],
            ["AMNESIA", "Fleurs", "A01", 250, 2, 2, "S-0003", "S-0004", 1, 1, 0],
        ]
        etiq6, ret6, sap6, _ = load("t6", et6, rc6)
        taux6 = {"HARLEQUIN": 1.5, "AMNESIA": 2.0}
        check("6.1 taux valid no error", validate(ret6, etiq6, sap6, taux6) == [], "")
        sql6 = build_sql(ret6, etiq6, sap6, j0, taux6)
        check("6.2 taux HARLEQUIN", "taux_recommande = 1.5" in sql6, "")
        check("6.3 taux AMNESIA", "taux_recommande = 2" in sql6, "")
        errs6b = validate(ret6, etiq6, sap6, {"UNKNOWN": 1.0})
        check("6.4 unknown product error", any("UNKNOWN" in e for e in errs6b), f"errors={errs6b}")

        # Case 7: the file's shape: guards, two runs, ROLLBACK by default
        sql7 = build_sql(ret6, etiq6, sap6, j0, source=("x.xlsx", "ab" * 32))
        check("7.1 guard: IDs exist", "of its label IDs already exist" in sql7, "")
        check("7.1b guard: J0 written", "J0 was already written" in sql7, "")
        check("7.2 j0_stock present", "app.j0_stock('2026-10-06'::date" in sql7, "")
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
        check("7.8 both runs print the three listings, before the branch",
              all(s in head for s in ("from public.sachet s where s.id in (select id from j0_ids)",
                                      " where s.id not in (select id from j0_ids)",
                                      "  from app.lignes_sans_sac();"))
              and "app.lignes_sans_sac()" not in run_branch + rehearsal, "")
        check("7.9 listing 2 is app.j0_stock's rule for bags",
              "and coalesce(s.ref_cbdoo, l.ref_cbdoo) is not null and s.lieu <> 'Vide'" in head
              and "(s.special is null or s.imprime_le = '2026-10-06'::date)" in head, "")

        # Case 8: plan_id 'J0' on bags at the box only
        l8 = sachet_lines(sql3)  # AMNESIA: S-0001..S-0008 box, S-0009 small bud, S-0010 local
        check("8.1 box bags carry plan_id J0",
              all(l8[f"S-{i:04d}"].endswith("'Au box', NULL, 'J0');") for i in range(1, 9)),
              l8.get("S-0001"))
        check("8.2 local bag has no plan_id", l8["S-0010"].endswith("'En stock local', NULL, NULL);"), l8.get("S-0010"))
        check("8.3 special bag has no plan_id", l8["S-0009"].endswith("'smallbud', NULL);"), l8.get("S-0009"))
        bags3 = planned_bags(ret3, etiq3, sap3d)
        check("8.4 plan J0 count = box count",
              sum(1 for b in bags3 if b["plan_id"] == PLAN_J0) == 8, str(bags3))

        # Case 9: label IDs from S-1401 up belong to the CRM
        et9 = [[f"S-{i:04d}", "ZOMBIE KUSH", "Hydro", "4491", 250, ""] for i in range(1396, 1406)]
        rc9 = [["ZOMBIE KUSH", "Hydro", "4491", 250, 0, 10, "S-1396", "S-1405", 2, 0, 8]]
        etiq9, ret9, sap9, _ = load("t9", et9, rc9)
        errs9 = validate(ret9, etiq9, sap9)
        check("9.1 range reaching S-1401 refused",
              any("S-1401" in e and "reserved" in e for e in errs9), f"errors={errs9}")
        rc9b = [["ZOMBIE KUSH", "Hydro", "4491", 250, 0, 5, "S-1396", "S-1400", 2, 0, 3]]
        etiq9b, ret9b, sap9b, _ = load("t9b", et9[:5], rc9b)
        check("9.2 range ending at S-1400 accepted", validate(ret9b, etiq9b, sap9b) == [],
              str(validate(ret9b, etiq9b, sap9b)))
        check("9.3 floor is configurable",
              any("reserved" in e for e in validate(ret9b, etiq9b, sap9b, crm_floor=1399)), "")
        check("9.4 SQL double-checks the floor", "::integer >= 1401" in build_sql(ret9b, etiq9b, sap9b, j0), "")

        # Case 10: the same product name on two rows: warned, with both ranges
        et10 = ([[f"S-{i:04d}", "SMALL BUD OG", "Fleurs", "4450", 500, ""] for i in range(1, 4)]
                + [[f"S-{i:04d}", "SMALL BUD OG", "non en vente", None, 500, ""] for i in range(4, 6)])
        rc10 = [["SMALL BUD OG", "Fleurs", "4450", 500, 3, 3, "S-0001", "S-0003", 3, 0, 0],
                ["SMALL BUD OG", "non en vente", None, 500, 2, 2, "S-0004", "S-0005", 0, 0, 2]]
        etiq10, ret10, sap10, _ = load("t10", et10, rc10)
        check("10.1 duplicate rows validate", validate(ret10, etiq10, sap10) == [], "")
        w10 = duplicate_name_warnings(ret10)
        check("10.2 duplicate warned with both ranges",
              len(w10) == 1 and "S-0001..S-0003" in w10[0] and "S-0004..S-0005" in w10[0], str(w10))
        check("10.2b warning gives each row's stuck counts",
              len(w10) == 1 and "stuck 3 box + 0 local" in w10[0] and "stuck 0 box + 0 local" in w10[0], str(w10))
        check("10.3 distinct names not warned", duplicate_name_warnings(ret6) == [], "")
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            dry_run_summary(ret10, etiq10, sap10, j0, "x.sql")
        check("10.4 dry run prints the warning", "is on 2 rows" in buf.getvalue(), buf.getvalue()[:400])
        check("10.4b dry run tells the two rows apart",
              "SMALL BUD OG (row 2): box 3 bags" in buf.getvalue() and "SMALL BUD OG (row 3): box 0 bags" in buf.getvalue(),
              buf.getvalue()[:600])
        sql10 = build_sql(ret10, etiq10, sap10, j0)
        check("10.5 reference upserted once", sql10.count("values ('SMALL BUD OG') on conflict") == 1, "")
        check("10.6 zero Collees row inserts nothing", "'S-0004'" not in sql10, "")

        # Case 11: a column moved by hand is refused, text numbers are read
        moved = RC_HEADER_ROW[:8] + ["Collées au local", "Collées au box", "Restantes"]
        _, _, _, prob11 = load("t11", et6, rc6, rc_header=moved)
        check("11.1 swapped Collees columns refused", any("column I" in p for p in prob11), str(prob11))
        rc11b = [["HARLEQUIN", "Fleurs", "4446", 250, 2, 2, "S-0001", "S-0002", "1", "1", 0],
                 ["AMNESIA", "Fleurs", "A01", 250, 2, 2, "S-0003", "S-0004", "1", "un", 0]]
        _, ret11b, _, prob11b = load("t11b", et6, rc11b)
        check("11.2 '1' read as 1", ret11b[0]["colles_box"] == 1 and ret11b[0]["colles_local"] == 1, str(ret11b[0]))
        check("11.3 'un' reported", any("'un' is not a number" in p for p in prob11b), str(prob11b))

        # Case 12: totals and --expect-*
        t12 = totals(planned_bags(ret3, etiq3, sap3d))
        # S-0001..S-0010: eight at 250 g, S-0003 weighed 130 g, S-0009 small bud 400 g.
        check("12.1 totals", t12 == {"bags": 10, "grams": 8 * 250 + 130 + 400, "box": 8, "local": 1, "special": 1}, str(t12))
        check("12.2 expectations met", expectation_errors(t12, 10, 2530) == [], "")
        check("12.3 expectations missed",
              len(expectation_errors(t12, 11, 2281)) == 2, str(expectation_errors(t12, 11, 2281)))

        # Case 13: a bag listed in Sacs a part needs its weighed weight, printed Grammage or not
        et13 = [[f"S-{i:04d}", "AMNESIA", "Fleurs", "B01", 250, ""] for i in range(1, 5)]
        rc13 = [["AMNESIA", "Fleurs", "B01", 250, 4, 4, "S-0001", "S-0004", 3, 1, 0]]
        etiq13, ret13, sap13a, _ = load("t13a", et13, rc13, [["S-0004", "small bud", None]])
        errs13a = validate(ret13, etiq13, sap13a)
        check("13.1 small bud without weight on a weighted label refused",
              any("S-0004" in e and "Poids pese is empty" in e for e in errs13a), f"errors={errs13a}")
        _, _, sap13b, _ = load("t13b", et13, rc13, [["S-0002", "reste", None]])
        errs13b = validate(ret13, etiq13, sap13b)
        check("13.2 reste without weight on a weighted label refused",
              any("S-0002" in e and "Poids pese is empty" in e for e in errs13b), f"errors={errs13b}")
        _, _, sap13c, _ = load("t13c", et13, rc13, [["S-0002", "reste", 180], ["S-0004", "small bud", 90]])
        errs13c = validate(ret13, etiq13, sap13c)
        check("13.3 weighed entries accepted", errs13c == [], f"errors={errs13c}")
        l13 = sachet_lines(build_sql(ret13, etiq13, sap13c, j0))
        check("13.4 the weighed weight is used, not the label's",
              ", 180," in l13.get("S-0002", "") and ", 90," in l13.get("S-0004", ""), str(l13))
        et13d = et13[:3] + [["S-0004", "AMNESIA", "Fleurs", "B01", None, ""]]
        etiq13d, _, sap13d, _ = load("t13d", et13d, rc13, [["S-0004", "reste", None]])
        check("13.5 an unweighted label listed without weight is still refused",
              any("S-0004" in e and "Poids pese is empty" in e for e in validate(ret13, etiq13d, sap13d)), "")

        # Case 14: a printed Grammage of 0 or less is refused
        et14 = [["S-0001", "AMNESIA", "Fleurs", "B01", 0, ""],
                ["S-0002", "AMNESIA", "Fleurs", "B01", -250, ""],
                ["S-0003", "AMNESIA", "Fleurs", "B01", 250, ""]]
        rc14 = [["AMNESIA", "Fleurs", "B01", 250, 3, 3, "S-0001", "S-0003", 3, 0, 0]]
        etiq14, ret14, sap14, _ = load("t14", et14, rc14)
        errs14 = validate(ret14, etiq14, sap14)
        check("14.1 Grammage 0 refused", any("S-0001" in e and "Grammage 0 " in e for e in errs14), f"errors={errs14}")
        check("14.2 Grammage -250 refused", any("S-0002" in e and "Grammage -250 " in e for e in errs14), f"errors={errs14}")
        check("14.3 Grammage 250 accepted", not any("S-0003" in e for e in errs14), f"errors={errs14}")

        # Case 15: two rows whose ranges overlap (the same label counted twice)
        et15 = [[f"S-{i:04d}", "SMALL BUD OG", "Fleurs", "4450", 500, ""] for i in range(1, 6)]
        rc15 = [["SMALL BUD OG", "Fleurs", "4450", 500, 3, 3, "S-0001", "S-0003", 3, 0, 0],
                ["SMALL BUD OG", "Fleurs", "4450", 500, 3, 3, "S-0003", "S-0005", 2, 0, 1]]
        etiq15, ret15, sap15, _ = load("t15", et15, rc15)
        errs15 = validate(ret15, etiq15, sap15)
        check("15.1 overlapping ranges refused",
              any("overlaps" in e and "(row 3)" in e and "(row 2)" in e for e in errs15), f"errors={errs15}")
        check("15.2 a label counted by two rows refused",
              any("S-0003" in e and "already counted by another row" in e for e in errs15), f"errors={errs15}")
        rc15b = [rc15[0], ["SMALL BUD OG", "Fleurs", "4450", 500, 2, 2, "S-0004", "S-0005", 2, 0, 0]]
        _, ret15b, _, _ = load("t15b", et15, rc15b)
        check("15.3 adjacent ranges accepted", validate(ret15b, etiq15, sap15) == [],
              str(validate(ret15b, etiq15, sap15)))

        # Case 16: a line break in a cell (Alt+Enter)
        nl = "WeNeed |\nTARMAC"
        et16 = [["S-0001", nl, "Fleurs", "T1", 250, ""], ["S-0002", nl, "Fleurs", "T1", 250, ""]]
        rc16 = [[nl, "Fleurs", "T1", 250, 2, 2, "S-0001", "S-0002", 2, 0, 0]]
        etiq16, ret16, sap16, _ = load("t16", et16, rc16)
        errs16 = validate(ret16, etiq16, sap16)
        check("16.1 a line break in a product name refused, with its row",
              any("line break" in e and "(row 2)" in e for e in errs16), f"errors={errs16}")
        sql16 = build_sql(ret16, etiq16, sap16, j0)  # even unvalidated: the comment stays one line
        check("16.2 no workbook text escapes a comment line",
              "-- WeNeed | TARMAC (row 2): 2 Au box" in sql16 and "\nTARMAC (row 2)" not in sql16, "")
        ok = "WeNeed | TARMAC"
        et16b = [["S-0001", ok, "Fleurs", "T1", 250, ""], ["S-0002", ok, "Fleurs", "T1\nX", 250, ""]]
        rc16b = [[ok, "Fleurs", "T1", 250, 2, 2, "S-0001", "S-0002", 2, 0, 0]]
        etiq16b, ret16b, sap16b, _ = load("t16b", et16b, rc16b)
        errs16b = validate(ret16b, etiq16b, sap16b)
        check("16.3 a line break in a Batch refused", any("S-0002" in e and "Batch" in e for e in errs16b), f"errors={errs16b}")
        check("16.4 'WeNeed | TARMAC' itself accepted", not any("S-0001" in e or "row 2" in e for e in errs16b),
              f"errors={errs16b}")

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

def main():
    parser = argparse.ArgumentParser(
        description="Generate the J0 stock import SQL for the LUMECAV CRM."
    )
    parser.add_argument(
        "xlsx", nargs="?", default=str(DEFAULT_XLSX),
        help="The filled label workbook, used as is (default: the v2-3 copy in docs/reference/sources)"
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

    etiquettes, retour, sacs_a_part, problems = load_workbook_data(xlsx_path)

    taux = None
    if args.taux:
        taux_path = Path(args.taux)
        if not taux_path.exists():
            print(f"ERROR: Taux file not found: {taux_path}", file=sys.stderr)
            sys.exit(1)
        taux = load_taux_csv(taux_path)

    errors = problems + validate(retour, etiquettes, sacs_a_part, taux, args.crm_floor)
    if not retour:
        errors.append("  No products found in Retour collage.")
    if errors:
        print("ERROR: Validation failed. Fix the following before running:", file=sys.stderr)
        for e in errors:
            print(e, file=sys.stderr)
        vides = sum(1 for e in errors if "is empty (fill the Retour collage" in e)
        print(f"{len(errors)} problem(s), of which {vides} product row(s) without Collees counts.",
              file=sys.stderr)
        sys.exit(2)

    if args.dry_run:
        dry_run_summary(retour, etiquettes, sacs_a_part, j0_date, args.output, taux)
        return

    t = totals(planned_bags(retour, etiquettes, sacs_a_part))
    missed = expectation_errors(t, args.expect_bags, args.expect_grams)
    if missed:
        print("ERROR: the workbook does not match the expected count:", file=sys.stderr)
        for e in missed:
            print(e, file=sys.stderr)
        sys.exit(3)
    for w in case_spacing_warnings(retour) + duplicate_name_warnings(retour):
        print(w)
    if args.expect_bags is None or args.expect_grams is None:
        print("NOTE: --expect-bags and --expect-grams were not both given: the totals were not"
              " checked against the paper count.")

    sql = build_sql(retour, etiquettes, sacs_a_part, j0_date, taux, source, args.crm_floor)
    out_path = Path(args.output)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(sql, encoding="utf-8", newline="\n")

    print(f"SQL written: {out_path}")
    print(f"sha256: {sha256_of(out_path)}")
    print(f"Products: {len(retour)} row(s)")
    print(f"Bags: {t['bags']} (box {t['box']}, local {t['local']}, special {t['special']}),"
          f" {t['grams']} g ({t['grams'] / 1000:.3f} kg)")
    print("Next (deploy/stock-j0.md): copy it to the VPS, check the sha256, run the rehearsal:")
    print("  docker exec -i supabase-db psql -U postgres -P pager=off < /tmp/stock-j0.sql")


if __name__ == "__main__":
    main()
