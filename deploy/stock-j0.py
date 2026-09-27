#!/usr/bin/env python3
"""
J0 stock import tool for LUMECAV CRM.

Reads etiquettes_liste_v2-3.xlsx and generates a single SQL file that:
  1. Upserts public.reference for each product
  2. Inserts public.sachet rows for stuck labels only (box first, then local)
  3. Calls app.j0_stock(<date>, 'Lukasz') to write Inventaire mouvement rows

Optionally reads a 'Sacs a part' sheet for separately weighed bags (small bud,
trim, or remainder bags with their real weight).

Usage:
  python deploy/stock-j0.py --date 2026-10-06
  python deploy/stock-j0.py --date 2026-10-06 --dry-run
  python deploy/stock-j0.py --date 2026-10-06 --taux taux.csv
  python deploy/stock-j0.py --selftest
"""

import argparse
import csv
import shutil
import sys
import tempfile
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

VALID_SAP_TYPES = {"small bud", "trim", "reste"}
# sachet.special column values
SPECIAL_COL = {"small bud": "smallbud", "trim": "trim"}


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def id_to_int(s: str) -> int:
    return int(s[2:])


def int_to_id(n: int) -> str:
    return f"S-{n:04d}"


def sql_lit(v) -> str:
    if v is None:
        return "NULL"
    return "'" + str(v).replace("'", "''") + "'"


# ---------------------------------------------------------------------------
# Data loading
# ---------------------------------------------------------------------------

def _sheet(wb, *names):
    for n in names:
        if n in wb.sheetnames:
            return wb[n]
    raise KeyError(f"Sheet not found: {names}")


def load_workbook_data(xlsx_path: Path):
    """
    Returns (etiquettes, retour_collage, sacs_a_part).

    etiquettes:    {id -> {id, produit, categorie, batch, grammage}}
    retour_collage: list of product dicts
    sacs_a_part:   {id -> {type, poids}}  -- from the optional 'Sacs a part' sheet
    """
    wb = openpyxl.load_workbook(str(xlsx_path), read_only=True, data_only=True)

    # --- Etiquettes ---
    ws_et = _sheet(wb, "Etiquettes", "Étiquettes")  # Etiquettes / Étiquettes
    rows_et = list(ws_et.iter_rows(values_only=True))
    etiquettes = {}
    for row in rows_et[1:]:
        if not row[0]:
            continue
        sachet_id, produit, categorie, batch, grammage, _texte = row
        sid = str(sachet_id).strip()
        etiquettes[sid] = {
            "id": sid,
            "produit": produit.strip() if produit else None,
            "categorie": categorie.strip() if categorie else None,
            "batch": str(batch).strip() if batch is not None else None,
            "grammage": int(grammage) if grammage is not None else None,
        }

    # --- Retour collage ---
    ws_rc = _sheet(wb, "Retour collage")
    rows_rc = list(ws_rc.iter_rows(values_only=True))
    retour = []

    def to_int(v):
        if isinstance(v, (int, float)):
            return int(v)
        return None

    for row in rows_rc[1:]:
        if not row[0] or str(row[0]).strip().upper() == "TOTAL":
            continue
        (produit, categorie, batch, grammage, _comptage, imprimes,
         premier_id, dernier_id, colles_box, colles_local, _restantes) = row
        if not produit:
            continue
        retour.append({
            "produit": produit.strip(),
            "categorie": categorie,
            "batch": str(batch).strip() if batch is not None else None,
            "grammage": to_int(grammage),
            "imprimes": to_int(imprimes),
            "premier_id": premier_id.strip() if premier_id else None,
            "dernier_id": dernier_id.strip() if dernier_id else None,
            "colles_box": to_int(colles_box),
            "colles_local": to_int(colles_local),
        })

    # --- Optional "Sacs a part" sheet ---
    sacs_a_part = {}
    SAP_NAMES = {"sacs à part", "sacs a part"}  # 'à' = U+00E0
    sap_sheet_name = next(
        (n for n in wb.sheetnames if n.strip().lower() in SAP_NAMES), None
    )
    if sap_sheet_name:
        ws_sa = wb[sap_sheet_name]
        rows_sa = list(ws_sa.iter_rows(values_only=True))
        for row in rows_sa[1:]:
            if not row[0]:
                continue
            sid = str(row[0]).strip()
            typ = str(row[1]).strip().lower() if row[1] is not None else None
            poids = int(row[2]) if isinstance(row[2], (int, float)) else None
            sacs_a_part[sid] = {"type": typ, "poids": poids}

    wb.close()
    return etiquettes, retour, sacs_a_part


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

def validate(retour, etiquettes, sacs_a_part, taux=None):
    """
    Returns a list of error strings.
    All products in retour are in scope (all-or-nothing, no filter).
    """
    errors = []
    known_products = {p["produit"] for p in retour}
    all_stuck_ids = set()

    for p in retour:
        name = p["produit"]

        # Collees must be filled; None = not filled at all, 0 = valid (no bags)
        if p["colles_box"] is None or p["colles_local"] is None:
            errors.append(
                f"  {name}: Collees au box or Collees au local is empty"
                f" (fill the Retour collage sheet before running)"
            )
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

        start = id_to_int(p["premier_id"])
        end = id_to_int(p["dernier_id"])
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

            # Weight: must come from Etiquettes or Sacs a part
            has_weight = etiquettes[sid]["grammage"] is not None
            sap = sacs_a_part.get(sid)

            if not has_weight:
                if sap is None:
                    errors.append(
                        f"  {name}: sachet {sid} has no Grammage in Etiquettes"
                        f" and no entry in 'Sacs a part'"
                    )
                elif sap.get("poids") is None:
                    errors.append(
                        f"  {name}: sachet {sid} is in 'Sacs a part'"
                        f" but Poids pese is empty"
                    )

            # Sacs a part entry validation
            if sap is not None:
                typ = sap.get("type")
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
# Case/spacing warnings (dry run only)
# ---------------------------------------------------------------------------

def case_spacing_warnings(retour):
    """Return warning lines for names that differ only by case or whitespace."""
    normalized = {}
    warnings = []
    for p in retour:
        name = p["produit"]
        norm = " ".join(name.lower().split())
        if norm in normalized and normalized[norm] != name:
            warnings.append(
                f"  WARNING: {name!r} and {normalized[norm]!r}"
                f" differ only by case or spacing"
            )
        else:
            normalized[norm] = name
    return warnings


# ---------------------------------------------------------------------------
# Dry-run summary
# ---------------------------------------------------------------------------

def dry_run_summary(retour, etiquettes, sacs_a_part, j0_date: date,
                    sql_path: str, taux=None):
    total_g = 0
    print(f"DRY RUN: J0 date {j0_date.isoformat()}, {len(retour)} product(s)")
    for w in case_spacing_warnings(retour):
        print(w)
    print()

    for p in retour:
        start = id_to_int(p["premier_id"])
        box_n = p["colles_box"]
        local_n = p["colles_local"]
        skip_n = p["imprimes"] - box_n - local_n
        box_g = local_g = 0
        specials = []

        for i in range(box_n + local_n):
            sid = int_to_id(start + i)
            sap = sacs_a_part.get(sid)
            w = (
                sap["poids"] if sap and sap.get("poids") is not None
                else (etiquettes.get(sid) or {}).get("grammage") or 0
            )
            if sap and sap.get("type") in ("small bud", "trim"):
                specials.append(f"{sap['type']} {w} g")
            if i < box_n:
                box_g += w
            else:
                local_g += w

        prod_g = box_g + local_g
        total_g += prod_g
        line = (
            f"  {p['produit']}: box {box_n} bags ({box_g} g)"
            f" | local {local_n} bags ({local_g} g)"
            f" | skipped {skip_n} | subtotal {prod_g} g"
        )
        if specials:
            line += f" | special: {', '.join(specials)}"
        print(line)

    print()
    print(f"Total: {total_g} g ({total_g / 1000:.3f} kg)")
    if taux:
        print(f"Taux rates: {len(taux)} product(s)")
    print(f"SQL would be written to: {sql_path}")


# ---------------------------------------------------------------------------
# SQL generation
# ---------------------------------------------------------------------------

def build_sql(retour, etiquettes, sacs_a_part, j0_date: date, taux=None) -> str:
    date_str = j0_date.isoformat()
    out = []

    out.append("-- J0 stock import for LUMECAV CRM")
    out.append(f"-- Generated: {datetime.now().strftime('%Y-%m-%d %H:%M')}")
    out.append(f"-- J0 date: {date_str}")
    out.append("-- Run ONCE on the VPS:")
    out.append("--   docker exec -i supabase-db psql -U postgres -v ON_ERROR_STOP=1 < stock-j0.sql")
    out.append("-- Refuses automatically if any of these sachets already exist.")
    out.append("")
    out.append("begin;")
    out.append("")

    # Build list of all stuck IDs
    all_ids = []
    for p in retour:
        start = id_to_int(p["premier_id"])
        for i in range(p["colles_box"] + p["colles_local"]):
            all_ids.append(int_to_id(start + i))

    # Guard block
    id_list = ",\n    ".join(sql_lit(sid) for sid in all_ids)
    out.append("-- Guard: abort if J0 was already applied")
    out.append("do $$")
    out.append("declare")
    out.append("  n integer;")
    out.append("begin")
    out.append("  select count(*) into n")
    out.append("  from public.sachet")
    out.append("  where id in (")
    out.append(f"    {id_list}")
    out.append("  );")
    out.append("  if n > 0 then")
    out.append("    raise exception")
    out.append("      'J0 import already applied: % sachet(s) found. Aborting.', n;")
    out.append("  end if;")
    out.append("end $$;")
    out.append("")

    # Upsert reference rows
    out.append("-- Upsert one reference row per product")
    for p in retour:
        out.append(
            f"insert into public.reference (ref_cbdoo)"
            f" values ({sql_lit(p['produit'])})"
            f" on conflict (ref_cbdoo) do nothing;"
        )
    out.append("")

    # Insert sachet rows
    out.append("-- Insert sachet rows for stuck labels only")
    out.append("-- Columns n and total stay null.")
    out.append("-- Special bags (Sacs a part type small bud/trim) get special col and forced En stock local.")
    for p in retour:
        name = p["produit"]
        start = id_to_int(p["premier_id"])
        box_n = p["colles_box"]
        local_n = p["colles_local"]
        out.append(
            f"-- {name}: {box_n} Au box, {local_n} En stock local,"
            f" {p['imprimes'] - box_n - local_n} skipped"
        )
        for offset in range(box_n + local_n):
            sid = int_to_id(start + offset)
            sap = sacs_a_part.get(sid)
            et = etiquettes.get(sid, {})
            batch_val = et.get("batch")
            poids_val = (
                sap["poids"] if sap and sap.get("poids") is not None
                else et.get("grammage") or 0
            )
            sap_type = sap.get("type") if sap else None

            if sap_type in ("small bud", "trim"):
                out.append(
                    f"insert into public.sachet"
                    f" (id, qr, ref_cbdoo, batch, poids_g, imprime_le, lieu, special)"
                    f" values"
                    f" ({sql_lit(sid)}, {sql_lit(sid)}, {sql_lit(name)},"
                    f" {sql_lit(batch_val)}, {poids_val},"
                    f" {sql_lit(date_str)}::date, 'En stock local',"
                    f" {sql_lit(SPECIAL_COL[sap_type])});"
                )
            else:
                lieu = "Au box" if offset < box_n else "En stock local"
                out.append(
                    f"insert into public.sachet"
                    f" (id, qr, ref_cbdoo, batch, poids_g, imprime_le, lieu)"
                    f" values"
                    f" ({sql_lit(sid)}, {sql_lit(sid)}, {sql_lit(name)},"
                    f" {sql_lit(batch_val)}, {poids_val},"
                    f" {sql_lit(date_str)}::date, {sql_lit(lieu)});"
                )
        out.append("")

    # Call j0_stock
    out.append("-- Write one Inventaire mouvement row per reference and forme")
    out.append(
        f"select app.j0_stock({sql_lit(date_str)}::date, 'Lukasz'::public.acteur);"
    )
    out.append("")

    # Taux updates
    if taux:
        out.append("-- Set taux_recommande per product (--taux)")
        for produit, tval in sorted(taux.items()):
            out.append(
                f"update public.reference"
                f" set taux_recommande = {tval:g}"
                f" where ref_cbdoo = {sql_lit(produit)};"
            )
        out.append("")

    out.append("commit;")
    out.append("")
    return "\n".join(out)


# ---------------------------------------------------------------------------
# Self-test
# ---------------------------------------------------------------------------

def _make_wb(et_rows, rc_rows, sap_rows=None):
    """Create an openpyxl Workbook with Etiquettes, Retour collage, optional Sacs a part."""
    wb = openpyxl.Workbook()
    wb.remove(wb.active)

    ws_et = wb.create_sheet("Etiquettes")
    ws_et.append(["ID sachet (contenu du QR)", "Produit", "Categorie",
                  "Batch", "Grammage (g)", "Texte"])
    for r in et_rows:
        ws_et.append(r)

    ws_rc = wb.create_sheet("Retour collage")
    ws_rc.append(["Produit", "Categorie", "Batch", "Grammage (g)", "Comptage",
                  "Imprimes", "Premier ID", "Dernier ID",
                  "Collees box", "Collees local", "Restantes"])
    for r in rc_rows:
        ws_rc.append(r)

    if sap_rows is not None:
        ws_sa = wb.create_sheet("Sacs à part")  # Sacs à part
        ws_sa.append(["ID sachet", "Type", "Poids pese (g)"])
        for r in sap_rows:
            ws_sa.append(r)

    return wb


def run_selftest():
    import traceback

    print("Running selftest...")
    tmpdir = tempfile.mkdtemp()
    failures = []

    def check(label, cond, detail=""):
        if not cond:
            failures.append(f"  FAIL [{label}]: {detail}")

    try:
        # -------------------------------------------------------------------
        # Case 1: all-or-nothing refusal
        # HARLEQUIN filled, WHITE WIDOW V3 not filled -> error for WHITE WIDOW V3
        # -------------------------------------------------------------------
        et1 = (
            [[f"S-{i:04d}", "HARLEQUIN", "Fleurs", "4446", 250, ""] for i in range(1, 89)]
            + [[f"S-{i:04d}", "WHITE WIDOW V3", "Fleurs", "4399", 250, ""] for i in range(89, 96)]
        )
        rc1 = [
            ["HARLEQUIN", "Fleurs", "4446", 250, 83, 88, "S-0001", "S-0088", 40, 2, 46],
            ["WHITE WIDOW V3", "Fleurs", "4399", 250, 6, 7, "S-0089", "S-0095", None, None, None],
        ]
        wb1 = _make_wb(et1, rc1)
        p1 = Path(tmpdir) / "t1.xlsx"
        wb1.save(str(p1))
        etiq1, ret1, sap1 = load_workbook_data(p1)
        errs1 = validate(ret1, etiq1, sap1)
        check("1.1 WHITE WIDOW unfilled",
              any("WHITE WIDOW V3" in e and "empty" in e for e in errs1),
              f"errors={errs1}")
        check("1.2 HARLEQUIN no error",
              not any("HARLEQUIN" in e for e in errs1),
              f"errors={errs1}")

        # -------------------------------------------------------------------
        # Case 2: M4 label/product mismatch
        # S-0001 belongs to WRONG PRODUCT in Etiquettes
        # -------------------------------------------------------------------
        et2 = (
            [["S-0001", "WRONG PRODUCT", "Fleurs", "4446", 250, ""]]
            + [[f"S-{i:04d}", "HARLEQUIN", "Fleurs", "4446", 250, ""] for i in range(2, 89)]
        )
        rc2 = [
            ["HARLEQUIN", "Fleurs", "4446", 250, 83, 88, "S-0001", "S-0088", 40, 2, 46],
        ]
        wb2 = _make_wb(et2, rc2)
        p2 = Path(tmpdir) / "t2.xlsx"
        wb2.save(str(p2))
        etiq2, ret2, sap2 = load_workbook_data(p2)
        errs2 = validate(ret2, etiq2, sap2)
        check("2.1 S-0001 mismatch error",
              any("S-0001" in e and "WRONG PRODUCT" in e for e in errs2),
              f"errors={errs2}")

        # -------------------------------------------------------------------
        # Case 3: Sacs a part - reste (weight override) and small bud (special)
        # AMNESIA: S-0001..S-0010, 8 box + 2 local
        # S-0003 in Sacs a part: type=reste, poids=130
        # S-0009 in Sacs a part: type=small bud, poids=400 (also no Grammage)
        # -------------------------------------------------------------------
        et3 = [[f"S-{i:04d}", "AMNESIA", "Fleurs", "B01", 250 if i != 9 else None, ""]
               for i in range(1, 11)]
        rc3 = [["AMNESIA", "Fleurs", "B01", 250, 9, 10, "S-0001", "S-0010", 8, 2, 0]]
        sap3 = [["S-0003", "reste", 130], ["S-0009", "small bud", 400]]
        wb3 = _make_wb(et3, rc3, sap3)
        p3 = Path(tmpdir) / "t3.xlsx"
        wb3.save(str(p3))
        etiq3, ret3, sap3d = load_workbook_data(p3)
        errs3 = validate(ret3, etiq3, sap3d)
        check("3.1 no errors", errs3 == [], f"errors={errs3}")

        j0 = date(2026, 10, 6)
        sql3 = build_sql(ret3, etiq3, sap3d, j0)

        # S-0003 reste: weight 130, no special column
        for ln in sql3.splitlines():
            if "'S-0003'" in ln and "insert into public.sachet" in ln:
                check("3.2 reste weight 130", "130" in ln, f"line={ln}")
                check("3.3 reste no special", "special" not in ln.lower(), f"line={ln}")

        # S-0009 small bud: special=smallbud, En stock local, weight 400
        for ln in sql3.splitlines():
            if "'S-0009'" in ln and "insert into public.sachet" in ln:
                check("3.4 small bud special col", "'smallbud'" in ln, f"line={ln}")
                check("3.5 small bud local", "'En stock local'" in ln, f"line={ln}")
                check("3.6 small bud weight 400", "400" in ln, f"line={ln}")

        # Unstuck IDs (S-0011 onwards) not in SQL
        check("3.7 unstuck absent", "'S-0011'" not in sql3, "")

        # -------------------------------------------------------------------
        # Case 4: missing Grammage refusal (no Sacs a part)
        # -------------------------------------------------------------------
        et4 = [["S-0001", "TRIM SOLEIL", "Trim", "T99", None, ""],
               ["S-0002", "TRIM SOLEIL", "Trim", "T99", None, ""]]
        rc4 = [["TRIM SOLEIL", "Trim", "T99", None, 2, 2, "S-0001", "S-0002", 0, 2, 0]]
        wb4 = _make_wb(et4, rc4)
        p4 = Path(tmpdir) / "t4.xlsx"
        wb4.save(str(p4))
        etiq4, ret4, sap4 = load_workbook_data(p4)
        errs4 = validate(ret4, etiq4, sap4)
        check("4.1 missing grammage error",
              any("S-0001" in e and "Grammage" in e for e in errs4),
              f"errors={errs4}")

        # -------------------------------------------------------------------
        # Case 4b: missing Grammage override via Sacs a part (one trim bag)
        # -------------------------------------------------------------------
        et4b = [["S-0001", "TRIM SOLEIL", "Trim", "T99", None, ""],
                ["S-0002", "TRIM SOLEIL", "Trim", "T99", 500, ""]]
        rc4b = [["TRIM SOLEIL", "Trim", "T99", None, 2, 2, "S-0001", "S-0002", 0, 2, 0]]
        sap4b = [["S-0001", "trim", 800]]
        wb4b = _make_wb(et4b, rc4b, sap4b)
        p4b = Path(tmpdir) / "t4b.xlsx"
        wb4b.save(str(p4b))
        etiq4b, ret4b, sap4bd = load_workbook_data(p4b)
        errs4b = validate(ret4b, etiq4b, sap4bd)
        check("4b.1 override no error", errs4b == [], f"errors={errs4b}")
        sql4b = build_sql(ret4b, etiq4b, sap4bd, j0)
        for ln in sql4b.splitlines():
            if "'S-0001'" in ln and "insert into public.sachet" in ln:
                check("4b.2 trim special", "'trim'" in ln, f"line={ln}")
                check("4b.3 trim local", "'En stock local'" in ln, f"line={ln}")
                check("4b.4 trim weight 800", "800" in ln, f"line={ln}")

        # -------------------------------------------------------------------
        # Case 5: duplicate special bag (two trim entries for same product)
        # -------------------------------------------------------------------
        et5 = [["S-0001", "HARLEQUIN", "Fleurs", "4446", 250, ""],
               ["S-0002", "HARLEQUIN", "Fleurs", "4446", 250, ""]]
        rc5 = [["HARLEQUIN", "Fleurs", "4446", 250, 2, 2, "S-0001", "S-0002", 1, 1, 0]]
        sap5 = [["S-0001", "trim", 50], ["S-0002", "trim", 60]]
        wb5 = _make_wb(et5, rc5, sap5)
        p5 = Path(tmpdir) / "t5.xlsx"
        wb5.save(str(p5))
        etiq5, ret5, sap5d = load_workbook_data(p5)
        errs5 = validate(ret5, etiq5, sap5d)
        check("5.1 duplicate trim error",
              any("more than one" in e and "trim" in e for e in errs5),
              f"errors={errs5}")

        # -------------------------------------------------------------------
        # Case 6: --taux
        # -------------------------------------------------------------------
        et6 = (
            [[f"S-{i:04d}", "HARLEQUIN", "Fleurs", "4446", 250, ""] for i in range(1, 3)]
            + [[f"S-{i:04d}", "AMNESIA", "Fleurs", "A01", 250, ""] for i in range(3, 5)]
        )
        rc6 = [
            ["HARLEQUIN", "Fleurs", "4446", 250, 2, 2, "S-0001", "S-0002", 1, 1, 0],
            ["AMNESIA", "Fleurs", "A01", 250, 2, 2, "S-0003", "S-0004", 1, 1, 0],
        ]
        wb6 = _make_wb(et6, rc6)
        p6 = Path(tmpdir) / "t6.xlsx"
        wb6.save(str(p6))
        etiq6, ret6, sap6 = load_workbook_data(p6)

        taux6 = {"HARLEQUIN": 1.5, "AMNESIA": 2.0}
        errs6 = validate(ret6, etiq6, sap6, taux6)
        check("6.1 taux valid no error", errs6 == [], f"errors={errs6}")

        sql6 = build_sql(ret6, etiq6, sap6, j0, taux6)
        check("6.2 taux HARLEQUIN", "taux_recommande = 1.5" in sql6, sql6[-200:])
        check("6.3 taux AMNESIA", "taux_recommande = 2" in sql6, sql6[-200:])

        errs6b = validate(ret6, etiq6, sap6, {"UNKNOWN": 1.0})
        check("6.4 unknown product error",
              any("UNKNOWN" in e for e in errs6b),
              f"errors={errs6b}")

        # -------------------------------------------------------------------
        # Case 7: guard and j0_stock present in SQL
        # -------------------------------------------------------------------
        sql_basic = build_sql(ret6, etiq6, sap6, j0)
        check("7.1 guard present", "already applied" in sql_basic, "")
        check("7.2 j0_stock present", "app.j0_stock(" in sql_basic, "")
        check("7.3 commit present", "commit;" in sql_basic, "")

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
        help="Path to etiquettes_liste_v2-3.xlsx"
    )
    parser.add_argument(
        "--date", metavar="YYYY-MM-DD",
        help="J0 date (required)"
    )
    parser.add_argument(
        "--dry-run", action="store_true",
        help="Print per-product summary and SQL path; write no files"
    )
    parser.add_argument(
        "--taux", metavar="FILE",
        help="CSV file (Produit;Taux) to set taux_recommande on each product"
    )
    parser.add_argument(
        "--output", metavar="FILE", default=str(DEFAULT_SQL),
        help=f"Output SQL file (default: {DEFAULT_SQL})"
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

    etiquettes, retour, sacs_a_part = load_workbook_data(xlsx_path)

    taux = None
    if args.taux:
        taux_path = Path(args.taux)
        if not taux_path.exists():
            print(f"ERROR: Taux file not found: {taux_path}", file=sys.stderr)
            sys.exit(1)
        taux = load_taux_csv(taux_path)

    errors = validate(retour, etiquettes, sacs_a_part, taux)
    if errors:
        print(
            "ERROR: Validation failed. Fix the following before running:",
            file=sys.stderr
        )
        for e in errors:
            print(e, file=sys.stderr)
        sys.exit(2)

    if not retour:
        print("ERROR: No products found in Retour collage.", file=sys.stderr)
        sys.exit(2)

    if args.dry_run:
        dry_run_summary(retour, etiquettes, sacs_a_part, j0_date, args.output, taux)
        return

    sql = build_sql(retour, etiquettes, sacs_a_part, j0_date, taux)
    out_path = Path(args.output)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(sql, encoding="utf-8")

    total_sachets = sum(p["colles_box"] + p["colles_local"] for p in retour)
    total_g = sum(
        (sacs_a_part.get(int_to_id(id_to_int(p["premier_id"]) + i), {}).get("poids")
         or (etiquettes.get(int_to_id(id_to_int(p["premier_id"]) + i)) or {}).get("grammage")
         or 0)
        for p in retour
        for i in range(p["colles_box"] + p["colles_local"])
    )
    print(f"SQL written: {out_path}")
    print(f"Products: {len(retour)}")
    print(f"Sachets: {total_sachets} ({total_g} g, {total_g / 1000:.3f} kg)")


if __name__ == "__main__":
    main()
