#!/usr/bin/env python3
"""
J0 stock import tool for LUMECAV CRM.

Reads etiquettes_liste_v2-3.xlsx and generates a single SQL file that:
  1. Upserts public.reference for each product
  2. Inserts public.sachet rows for stuck labels only (box first, then local)
  3. Calls app.j0_stock(<date>, 'Lukasz') to write Inventaire mouvement rows

Usage:
  python deploy/stock-j0.py --date 2026-10-06
  python deploy/stock-j0.py --date 2026-10-06 --dry-run
  python deploy/stock-j0.py --date 2026-10-06 --produits "HARLEQUIN,WHITE WIDOW V3"
  python deploy/stock-j0.py --selftest
"""

import argparse
import os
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


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def id_to_int(s: str) -> int:
    """Convert 'S-0001' to 1."""
    return int(s[2:])


def int_to_id(n: int) -> str:
    """Convert 1 to 'S-0001'."""
    return f"S-{n:04d}"


def sql_lit(v) -> str:
    """Return a SQL literal for a Python value (text or None)."""
    if v is None:
        return "NULL"
    return "'" + str(v).replace("'", "''") + "'"


# ---------------------------------------------------------------------------
# Data loading
# ---------------------------------------------------------------------------

def load_workbook_data(xlsx_path: Path):
    """
    Returns (etiquettes, retour_collage).
    etiquettes: {id -> dict(id, produit, categorie, batch, grammage)}
    retour_collage: list of dicts, one per product row
    """
    wb = openpyxl.load_workbook(str(xlsx_path), read_only=True, data_only=True)

    # Sheet "Etiquettes"
    ws_et = wb["Etiquettes"] if "Etiquettes" in wb.sheetnames else wb["Étiquettes"]
    rows_et = list(ws_et.iter_rows(values_only=True))
    etiquettes = {}
    for row in rows_et[1:]:
        if not row[0]:
            continue
        sachet_id, produit, categorie, batch, grammage, _texte = row
        if not sachet_id:
            continue
        etiquettes[str(sachet_id).strip()] = {
            "id": str(sachet_id).strip(),
            "produit": produit.strip() if produit else None,
            "categorie": categorie.strip() if categorie else None,
            "batch": str(batch).strip() if batch is not None else None,
            "grammage": int(grammage) if grammage is not None else None,
        }

    # Sheet "Retour collage"
    ws_rc = wb["Retour collage"]
    rows_rc = list(ws_rc.iter_rows(values_only=True))
    retour = []
    for row in rows_rc[1:]:
        # ponytail: the sheet ends with a "TOTAL" summary row, not a product
        if not row[0] or str(row[0]).strip().upper() == "TOTAL":
            continue
        (produit, categorie, batch, grammage, comptage, imprimes,
         premier_id, dernier_id, colles_box, colles_local, _restantes) = row
        if not produit:
            continue

        def to_int(v):
            if isinstance(v, (int, float)):
                return int(v)
            return None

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

    wb.close()
    return etiquettes, retour


# ---------------------------------------------------------------------------
# Validation
# ---------------------------------------------------------------------------

def validate(retour, etiquettes, produits_filter):
    """
    Returns a list of error strings.
    produits_filter: set of product names to check, or None for all.
    """
    errors = []
    for p in retour:
        name = p["produit"]
        if produits_filter is not None and name not in produits_filter:
            continue

        # Collees must be filled for every product in scope
        if p["colles_box"] is None or p["colles_local"] is None:
            errors.append(
                f"  {name}: Collees au box or Collees au local is empty in Retour collage"
            )
            continue

        if p["imprimes"] is None:
            errors.append(f"  {name}: Etiquettes imprimees is empty")
            continue

        total_colles = p["colles_box"] + p["colles_local"]
        if total_colles > p["imprimes"]:
            errors.append(
                f"  {name}: Collees au box ({p['colles_box']}) + Collees au local"
                f" ({p['colles_local']}) = {total_colles}"
                f" exceeds Etiquettes imprimees ({p['imprimes']})"
            )

        if not p["premier_id"] or not p["dernier_id"]:
            errors.append(f"  {name}: Premier ID or Dernier ID is empty")
            continue

        start = id_to_int(p["premier_id"])
        end = id_to_int(p["dernier_id"])
        expected_range = end - start + 1
        if expected_range != p["imprimes"]:
            errors.append(
                f"  {name}: ID range {p['premier_id']}..{p['dernier_id']}"
                f" = {expected_range} IDs, expected {p['imprimes']}"
                f" (Etiquettes imprimees)"
            )

        # Check that stuck bags exist and have weights
        stuck_count = p["colles_box"] + p["colles_local"]
        for offset in range(stuck_count):
            sid = int_to_id(start + offset)
            if sid not in etiquettes:
                errors.append(f"  {name}: sachet {sid} not found in Etiquettes sheet")
            elif etiquettes[sid]["grammage"] is None:
                errors.append(
                    f"  {name}: sachet {sid} has no weight (Grammage is empty)"
                )

    return errors


# ---------------------------------------------------------------------------
# Dry-run summary
# ---------------------------------------------------------------------------

def dry_run_summary(retour, etiquettes, produits_filter, j0_date: date, sql_path: str):
    eligible = _eligible(retour, produits_filter)
    if not eligible:
        print("No products with Collees filled; nothing to import.", file=sys.stderr)
        return

    total_g = 0
    print(f"DRY RUN: J0 date {j0_date.isoformat()}, {len(eligible)} product(s)")
    print()
    for p in eligible:
        start = id_to_int(p["premier_id"])
        box_n = p["colles_box"]
        local_n = p["colles_local"]
        skip_n = p["imprimes"] - box_n - local_n

        box_g = sum(
            etiquettes[int_to_id(start + i)]["grammage"]
            for i in range(box_n)
            if etiquettes.get(int_to_id(start + i), {}).get("grammage") is not None
        )
        local_g = sum(
            etiquettes[int_to_id(start + box_n + i)]["grammage"]
            for i in range(local_n)
            if etiquettes.get(int_to_id(start + box_n + i), {}).get("grammage") is not None
        )
        prod_g = box_g + local_g
        total_g += prod_g
        print(
            f"  {p['produit']}: box {box_n} bags ({box_g} g)"
            f" | local {local_n} bags ({local_g} g)"
            f" | skipped {skip_n} | subtotal {prod_g} g"
        )

    print()
    print(f"Total: {total_g} g ({total_g / 1000:.3f} kg)")
    print(f"SQL would be written to: {sql_path}")


# ---------------------------------------------------------------------------
# SQL generation
# ---------------------------------------------------------------------------

def _eligible(retour, produits_filter):
    result = [p for p in retour if p["colles_box"] is not None and p["colles_local"] is not None]
    if produits_filter is not None:
        result = [p for p in result if p["produit"] in produits_filter]
    return result


def build_sql(retour, etiquettes, produits_filter, j0_date: date) -> str:
    date_str = j0_date.isoformat()
    eligible = _eligible(retour, produits_filter)

    lines = []
    lines.append("-- J0 stock import for LUMECAV CRM")
    lines.append(f"-- Generated: {datetime.now().strftime('%Y-%m-%d %H:%M')}")
    lines.append(f"-- J0 date: {date_str}")
    lines.append("-- Run ONCE on the VPS with: psql -v ON_ERROR_STOP=1 -f stock-j0.sql")
    lines.append("-- Refuses automatically if any of these sachets already exist.")
    lines.append("")
    lines.append("begin;")
    lines.append("")

    # Collect all IDs that will be inserted
    all_ids = []
    for p in eligible:
        start = id_to_int(p["premier_id"])
        for i in range(p["colles_box"] + p["colles_local"]):
            all_ids.append(int_to_id(start + i))

    # Guard block
    id_list = ",\n    ".join(sql_lit(sid) for sid in all_ids)
    lines.append("-- Guard: abort if J0 was already applied")
    lines.append("do $$")
    lines.append("declare")
    lines.append("  n integer;")
    lines.append("begin")
    lines.append("  select count(*) into n")
    lines.append("  from public.sachet")
    lines.append("  where id in (")
    lines.append(f"    {id_list}")
    lines.append("  );")
    lines.append("  if n > 0 then")
    lines.append("    raise exception")
    lines.append("      'J0 import already applied: % sachet(s) found. Aborting.', n;")
    lines.append("  end if;")
    lines.append("end $$;")
    lines.append("")

    # Upsert reference rows
    lines.append("-- Upsert one reference row per product")
    for p in eligible:
        lines.append(
            f"insert into public.reference (ref_cbdoo)"
            f" values ({sql_lit(p['produit'])})"
            f" on conflict (ref_cbdoo) do nothing;"
        )
    lines.append("")

    # Insert sachet rows
    lines.append("-- Insert sachet rows for stuck labels only")
    lines.append("-- Columns n and total stay null (label stock, not bags counted yet).")
    for p in eligible:
        name = p["produit"]
        start = id_to_int(p["premier_id"])
        box_n = p["colles_box"]
        local_n = p["colles_local"]
        lines.append(f"-- {name}: {box_n} Au box, {local_n} En stock local,"
                     f" {p['imprimes'] - box_n - local_n} skipped")
        for offset in range(box_n + local_n):
            sid = int_to_id(start + offset)
            lieu = "Au box" if offset < box_n else "En stock local"
            et = etiquettes.get(sid, {})
            batch_val = et.get("batch")
            poids_val = et.get("grammage", 0) or 0
            lines.append(
                f"insert into public.sachet"
                f" (id, qr, ref_cbdoo, batch, poids_g, imprime_le, lieu)"
                f" values"
                f" ({sql_lit(sid)}, {sql_lit(sid)}, {sql_lit(name)},"
                f" {sql_lit(batch_val)}, {poids_val},"
                f" {sql_lit(date_str)}::date, {sql_lit(lieu)});"
            )
        lines.append("")

    # Call j0_stock
    lines.append("-- Write one Inventaire mouvement row per reference and forme")
    lines.append(
        f"select app.j0_stock({sql_lit(date_str)}::date, 'Lukasz'::public.acteur);"
    )
    lines.append("")
    lines.append("commit;")
    lines.append("")

    return "\n".join(lines)


# ---------------------------------------------------------------------------
# Self-test
# ---------------------------------------------------------------------------

def run_selftest():
    import traceback

    print("Running selftest...")
    tmpdir = tempfile.mkdtemp()
    try:
        wb = openpyxl.Workbook()
        wb.remove(wb.active)

        # Etiquettes sheet: HARLEQUIN S-0001..S-0088, WHITE WIDOW V3 S-0089..S-0095
        ws_et = wb.create_sheet("Etiquettes")
        ws_et.append([
            "ID sachet (contenu du QR)", "Produit", "Categorie",
            "Batch", "Grammage (g)", "Texte etiquette"
        ])
        for i in range(1, 89):
            sid = f"S-{i:04d}"
            ws_et.append([sid, "HARLEQUIN", "Fleurs de CBD", "4446", 250, f"H|{sid}"])
        for i in range(89, 96):
            sid = f"S-{i:04d}"
            ws_et.append([sid, "WHITE WIDOW V3", "Fleurs de CBD", "4399", 250, f"W|{sid}"])

        # Retour collage: HARLEQUIN 40 box + 2 local, WHITE WIDOW V3 empty
        ws_rc = wb.create_sheet("Retour collage")
        ws_rc.append([
            "Produit", "Categorie", "Batch", "Grammage (g)", "Comptage Karol (box)",
            "Etiquettes imprimees", "Premier ID", "Dernier ID",
            "Collees au box", "Collees au local", "Restantes"
        ])
        ws_rc.append(["HARLEQUIN", "Fleurs de CBD", "4446", 250, 83, 88,
                      "S-0001", "S-0088", 40, 2, 46])
        ws_rc.append(["WHITE WIDOW V3", "Fleurs de CBD", "4399", 250, 6, 7,
                      "S-0089", "S-0095", None, None, None])

        xlsx_path = Path(tmpdir) / "test.xlsx"
        wb.save(str(xlsx_path))

        # Load
        etiquettes, retour = load_workbook_data(xlsx_path)

        # Validate HARLEQUIN only
        errors = validate(retour, etiquettes, {"HARLEQUIN"})
        assert errors == [], f"Unexpected validation errors: {errors}"

        # Validate all (should fail on WHITE WIDOW V3)
        all_errors = validate(retour, etiquettes, None)
        assert any("WHITE WIDOW V3" in e for e in all_errors), \
            "Expected error for WHITE WIDOW V3 (empty Collees)"

        # Build SQL for HARLEQUIN only
        j0_date = date(2026, 10, 6)
        sql = build_sql(retour, etiquettes, {"HARLEQUIN"}, j0_date)

        # Assert S-0001..S-0040 are in SQL with 'Au box'
        for i in range(1, 41):
            sid = f"S-{i:04d}"
            assert f"'{sid}'" in sql, f"Missing box sachet {sid}"
        for line in sql.splitlines():
            if "'S-0001'" in line and "insert into public.sachet" in line:
                assert "'Au box'" in line, f"S-0001 should be Au box, got: {line}"

        # Assert S-0041 and S-0042 are 'En stock local'
        for line in sql.splitlines():
            if "'S-0041'" in line and "insert into public.sachet" in line:
                assert "'En stock local'" in line, f"S-0041 should be En stock local, got: {line}"
            if "'S-0042'" in line and "insert into public.sachet" in line:
                assert "'En stock local'" in line, f"S-0042 should be En stock local, got: {line}"

        # Assert S-0043..S-0088 NOT in SQL (unstuck)
        for i in range(43, 89):
            sid = f"S-{i:04d}"
            assert f"'{sid}'" not in sql, f"Unstuck sachet {sid} must not be in SQL"

        # Assert WHITE WIDOW V3 not in SQL
        assert "WHITE WIDOW V3" not in sql, "WHITE WIDOW V3 should not appear (not filled)"

        # Assert guard, j0_stock call, date, commit
        assert "already applied" in sql, "Missing guard message"
        assert "app.j0_stock(" in sql, "Missing j0_stock call"
        assert "'2026-10-06'" in sql, "Missing J0 date"
        assert "commit;" in sql, "Missing commit"

        print("SELFTEST PASSED")
    except Exception as e:
        print(f"SELFTEST FAILED: {e}")
        traceback.print_exc()
        sys.exit(1)
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------

def main():
    parser = argparse.ArgumentParser(
        description="Generate the J0 stock import SQL for the LUMECAV CRM."
    )
    parser.add_argument(
        "xlsx", nargs="?", default=str(DEFAULT_XLSX),
        help="Path to etiquettes_liste_v2-3.xlsx (default: docs/reference/sources/...)"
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
        "--produits", metavar="A,B",
        help="Comma-separated product names; restrict run to those products only"
    )
    parser.add_argument(
        "--output", metavar="FILE", default=str(DEFAULT_SQL),
        help=f"Output SQL file (default: {DEFAULT_SQL})"
    )
    parser.add_argument(
        "--selftest", action="store_true",
        help="Run internal self-test with a synthetic workbook and exit"
    )
    args = parser.parse_args()

    if args.selftest:
        run_selftest()
        return

    # Date is required for all non-selftest runs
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

    etiquettes, retour = load_workbook_data(xlsx_path)

    produits_filter = None
    if args.produits:
        produits_filter = {p.strip() for p in args.produits.split(",")}

    # Validate
    errors = validate(retour, etiquettes, produits_filter)
    if errors:
        print(
            "ERROR: Validation failed. Fix the following before running:",
            file=sys.stderr
        )
        for e in errors:
            print(e, file=sys.stderr)
        sys.exit(2)

    eligible = _eligible(retour, produits_filter)
    if not eligible:
        print(
            "ERROR: No products with Collees au box and Collees au local filled."
            " Fill the sheet first, or use --produits to restrict to filled products.",
            file=sys.stderr
        )
        sys.exit(2)

    if args.dry_run:
        dry_run_summary(retour, etiquettes, produits_filter, j0_date, args.output)
        return

    sql = build_sql(retour, etiquettes, produits_filter, j0_date)
    out_path = Path(args.output)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(sql, encoding="utf-8")

    total_sachets = sum(p["colles_box"] + p["colles_local"] for p in eligible)
    total_g = sum(
        etiquettes.get(int_to_id(id_to_int(p["premier_id"]) + i), {}).get("grammage", 0) or 0
        for p in eligible
        for i in range(p["colles_box"] + p["colles_local"])
    )
    print(f"SQL written: {out_path}")
    print(f"Products: {len(eligible)}")
    print(f"Sachets: {total_sachets} ({total_g} g, {total_g / 1000:.3f} kg)")


if __name__ == "__main__":
    main()
