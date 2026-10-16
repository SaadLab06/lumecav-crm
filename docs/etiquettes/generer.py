"""QR labels for the existing stock bags (sachets), from Karol's label list.

Source: docs/reference/sources/B2-stock-etiquettes-v3.xlsx (Lukasz, 2026-10-14, replaces
etiquettes_liste_v2-3.xlsx), sheet "Étiquettes", one row per bag, columns read by header.
Column A is the bag ID, so the QR holds the bag ID and nothing else
(e.g. "S-0001"). That is also what the CRM's `sachet.qr` column will store once these bags
are imported, so a scan can mark a bag empty (`sachet.vide_le`).

Two formats:
  * A4 sheets (default): etiquettes-sachets-v3.pdf, 3 x 8 labels of 70 x 37 mm
    (standard 24-per-sheet adhesive sheets, no borders), every bag in the sheet's order.
  * Zebra (--zebra "<product>"): etiquettes-zebra-<product>.pdf, one 98 x 150 mm label per
    page with the design drawn a quarter turn (landscape, 150 x 98), laid out like the
    current CBDOO bag label (big product name, category, batch bottom left, weight next to
    it) without the logo, plus the QR bottom right and the bag ID. Pure black only: a
    thermal printer dithers grey. Print at 100 %, label size 98 x 150 mm, portrait.

    python docs/etiquettes/generer.py                        # A4, all bags, then verify
    python docs/etiquettes/generer.py --zebra "WHITE WIDOW"  # Zebra, matching products only
    python docs/etiquettes/generer.py --zebra-tous           # Zebra, every bag in ID order
    python docs/etiquettes/generer.py --ramenes              # Zebra, the bags at the local (below)
    add --verifier to verify an existing PDF without rebuilding it,
    and --sortie <file.pdf> to write the PDF elsewhere (the Zebra file for every bag is large)

  * Zebra, every bag (--zebra-tous): etiquettes-zebra-tous.pdf, S-0001 to the last ID, one
    label per page in ID order, so page N is S-N and a print dialog's page range picks a
    batch of labels (pages 1-84 are Harlequin). ID order is the sticking order: each product's
    labels go on its box bags first, then its local ones (deploy/stock-j0.md).

  * Zebra, the bags at the local (--ramenes): the "Ramenés au local, hors liste" bags of
    "Par produit", which have no label in the sheet. Numbered from S-1401 by the CRM's counter,
    exactly as `deploy/stock-j0.py --ramenes-local` numbers them (the list comes from its
    sachets_ramenes); n/N is the bag's place among its product row's local bags.

The verification renders every page, crops every label, decodes its QR with ZXing and
OpenCV, checks it equals the expected ID and checks the label text; for the Zebra format
it also checks that no text enters the QR's quiet zone or the label margins. It must
print "OK".
"""
import re
import sys
from pathlib import Path

import openpyxl
import segno
from reportlab.lib.colors import Color, black
from reportlab.lib.units import mm
from reportlab.pdfbase.pdfmetrics import stringWidth
from reportlab.pdfgen import canvas

ICI = Path(__file__).resolve().parent
SOURCE = ICI.parent / "reference" / "sources" / "B2-stock-etiquettes-v3.xlsx"
SORTIE_A4 = ICI / "etiquettes-sachets-v3.pdf"

# ---------------------------------------------------------------- A4, 24 labels per sheet
PAGE_L, PAGE_H = 210 * mm, 297 * mm
COLS, LIGNES = 3, 8
ETQ_L, ETQ_H = PAGE_L / COLS, PAGE_H / LIGNES  # 70 x 37.125 mm, the sheet fills A4 exactly
# QR version 1 is 21 modules: 23.1 mm. The standard quiet zone is 4 modules (4.4 mm), so
# every side keeps at least 5 mm clear: the label edge on the left, 7 mm above and below,
# and the gap before the text.
MODULE = 1.1 * mm
QR_X = 5 * mm
TEXTE_X = QR_X + 21 * MODULE + 5 * mm
TEXTE_L = ETQ_L - TEXTE_X - 4 * mm
GRIS = Color(0.4, 0.4, 0.4)

# ---------------------------------------------------------------- Zebra, 98 x 150 mm
# The Zebra feeds a label 98 mm across and 150 mm long, so the PDF page is 98 x 150 mm and
# the design is drawn a quarter turn inside it: landscape like the current bag label, with
# the same printer settings as a portrait page.
Z_L, Z_H = 98 * mm, 150 * mm  # the page, as the printer sees it
P_L, P_H = Z_H, Z_L  # the design, landscape: 150 x 98 mm
Z_MARGE = 7 * mm
# Module sizes that are whole dots on a 203 dpi Zebra (8 dots/mm): 20, 18, 16, 14, 12
# dots. The largest that fits under the name, with its 4-module quiet zone, is used.
Z_MODULES = (2.5 * mm, 2.25 * mm, 2.0 * mm, 1.75 * mm, 1.5 * mm)
Z_NOM, Z_CAT, Z_ID, Z_BATCH, Z_POIDS = 72, 13, 24, 44, 26  # font sizes, points (Z_NOM is a ceiling)
Z_RANG = 22  # "n/N", 3 mm after the weight, as the CRM's label (src/lib/etiquette.ts TAILLES.rang)
# Lukasz, 2026-10-14: "bottom info bigger". ID and n/N went from 16 to 24 and 22 pt. The weight
# sets the bottom row's height, so it stays at 26 and no name or QR shrinks.


def boite(taille):
    """Conservative text box around a baseline: 1 em above, a quarter em below."""
    return taille, 0.25 * taille


def lire_sachets():
    wb = openpyxl.load_workbook(SOURCE, read_only=True, data_only=True)
    ws = wb.worksheets[0]
    entete, *lignes = ws.iter_rows(values_only=True)
    col = {str(h).split()[0].lower(): i for i, h in enumerate(entete) if h}
    # v2-3 had a "Catégorie" column, v3 does not. Some bags have no batch and/or no weight
    # (v3: Trim CTF Heaven, weight written by hand); the label leaves those parts out.
    def cellule(r, nom):
        v = r[col[nom]] if nom in col else None
        return None if v in (None, "") else v
    sachets = [
        {"id": str(r[0]).strip(), "produit": str(cellule(r, "produit")).strip(),
         "categorie": str(cellule(r, "catégorie") or "").strip(),
         "batch": str(cellule(r, "batch")).strip() if cellule(r, "batch") else None,
         "grammage": int(cellule(r, "grammage")) if cellule(r, "grammage") else None,
         "rang": str(cellule(r, "n/n") or "").strip()}
        for r in lignes if r and r[0]
    ]
    ids = [s["id"] for s in sachets]
    assert len(ids) == len(set(ids)), "ID en double dans la liste"
    attendus = [f"S-{i:04d}" for i in range(1, len(ids) + 1)]
    assert ids == attendus, "Les ID ne vont pas de S-0001 a S-%04d sans trou" % len(ids)
    return sachets


def lire_ramenes():
    """The bags at the local, numbered by deploy/stock-j0.py itself: one list for both."""
    import importlib.util
    spec = importlib.util.spec_from_file_location("stock_j0", ICI.parent.parent / "deploy" / "stock-j0.py")
    j0 = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(j0)
    _, produits, _, problemes = j0.load_workbook_data(SOURCE)
    assert not problemes and not j0.ramenes_errors(produits, j0.CRM_FLOOR), problemes
    return [{"id": b["id"], "produit": b["produit"], "categorie": "", "batch": b["batch"],
             "grammage": b["grammage"], "rang": b["rang"]} for b in j0.sachets_ramenes(produits)]


def couper(texte, police, taille, largeur, max_lignes):
    """Word wrap to `largeur`, at most `max_lignes` lines; a longer name is shrunk, never cut."""
    while True:
        lignes, courante = [], ""
        for mot in texte.split():
            essai = (courante + " " + mot).strip()
            if stringWidth(essai, police, taille) <= largeur:
                courante = essai
            else:
                if courante:
                    lignes.append(courante)
                courante = mot
        lignes.append(courante)
        trop_large = any(stringWidth(l, police, taille) > largeur for l in lignes)
        if (len(lignes) <= max_lignes and not trop_large) or taille <= 6:
            return lignes, taille
        taille -= 0.5


def dessiner_qr(c, contenu, x, y, module):
    """Vector QR, dark runs merged per row. make_qr, never make: make() picks a Micro QR
    for short content, which most phone and warehouse scanners cannot read."""
    qr = segno.make_qr(contenu, error="h")
    n = len(qr.matrix)
    assert n == 21, contenu + " ne tient pas en QR version 1"
    for i, rang in enumerate(qr.matrix):
        j = 0
        while j < n:
            if rang[j]:
                k = j
                while k < n and rang[k]:
                    k += 1
                c.rect(x + j * module, y + (n - 1 - i) * module, (k - j) * module, module, stroke=0, fill=1)
                j = k
            else:
                j += 1


def details(s):
    """'Batch 4446 · 250 g', leaving out whatever the sheet does not give."""
    parts = []
    if s["batch"]:
        parts.append(f"Batch {s['batch']}")
    if s["grammage"]:
        parts.append(f"{s['grammage']} g")
    return " · ".join(parts)


# ---------------------------------------------------------------- A4
def position(index):
    """Bottom-left corner of label `index` on its page (reportlab origin is bottom-left)."""
    col, lig = index % COLS, (index // COLS) % LIGNES
    return col * ETQ_L, PAGE_H - (lig + 1) * ETQ_H


def case_a4(index):
    """(page, left, top, width, height) of label `index`, top-down like the raster."""
    x0, y0 = position(index)
    return index // (COLS * LIGNES), x0, PAGE_H - (y0 + ETQ_H), ETQ_L, ETQ_H


def construire_a4(sachets, sortie):
    c = canvas.Canvas(str(sortie), pagesize=(PAGE_L, PAGE_H))
    c.setTitle("Étiquettes sachets LUMECAV v2-3")
    for i, s in enumerate(sachets):
        if i and i % (COLS * LIGNES) == 0:
            c.showPage()
        x0, y0 = position(i)
        c.setFillColor(black)
        dessiner_qr(c, s["id"], x0 + QR_X, y0 + (ETQ_H - 21 * MODULE) / 2, MODULE)

        tx, haut = x0 + TEXTE_X, y0 + ETQ_H - 7 * mm
        noms, taille = couper(s["produit"], "Helvetica-Bold", 9, TEXTE_L, 2)
        c.setFont("Helvetica-Bold", taille)
        for k, ligne in enumerate(noms):
            c.drawString(tx, haut - k * (taille + 1.5), ligne)
        y = haut - len(noms) * (taille + 1.5) - 1
        if s["categorie"]:
            cat, t = couper(s["categorie"], "Helvetica", 6.5, TEXTE_L, 1)
            c.setFillColor(GRIS)
            c.setFont("Helvetica", t)
            c.drawString(tx, y, cat[0])
            c.setFillColor(black)
            y -= 9
        c.setFont("Helvetica", 8)
        c.drawString(tx, y, details(s))
        c.setFont("Helvetica-Bold", 13)
        c.drawString(tx, y0 + 6 * mm, s["id"])
    c.save()


# ---------------------------------------------------------------- Zebra
def case_zebra(index):
    return index, 0, 0, Z_L, Z_H


def disposition_zebra(s):
    """Every position on one landscape design (150 x 98 mm), top-down in points.

    Lukasz, 2026-09-26: the strain name must be as big as possible, it is how a bag is
    found in the box, and the batch goes right under the category at the same size as the
    name ("name and batch, the 2 most important info"). So, centred: the name
    across the full width on one or two lines at the largest size that still fits, the
    category, the batch. The bottom row holds weight, "n/N" and bag ID on the left and the QR on
    the right, its 4-module quiet zone clear of every text block it lines up with and at
    least the margin from the label edges."""
    largeur = P_L - 2 * Z_MARGE
    rang_base = P_H - Z_MARGE - boite(Z_POIDS)[1]
    rang_haut = rang_base - boite(Z_POIDS)[0]
    cat_l = stringWidth(s["categorie"].upper(), "Helvetica", Z_CAT)
    poids_l = stringWidth(poids_txt(s), "Helvetica-Bold", Z_POIDS)
    rang_l = stringWidth(s["rang"], "Helvetica-Bold", Z_RANG)
    rang_x = Z_MARGE + (poids_l + 3 * mm if poids_l else 0)
    id_l = stringWidth(s["id"], "Helvetica-Bold", Z_ID)

    for plafond in range(Z_NOM, 20, -2):
        # The larger of one line and two lines under this ceiling. Caps sit about 0.72 em
        # above the baseline and descenders 0.21 em below it.
        noms, t = max((couper(s["produit"], "Helvetica-Bold", plafond, largeur, n) for n in (1, 2)),
                      key=lambda x: x[1])
        y, lignes_nom = Z_MARGE, []
        for ligne in noms:
            lignes_nom.append((ligne, y + 0.75 * t))
            y += t
        y += 0.05 * t
        # (bottom edge, right edge) of each centred block, for the QR clearance below.
        blocs = [(y, P_L)]  # the name spans the width
        cat_base = None
        if s["categorie"]:
            cat_base = y + 1.5 * mm + 0.75 * Z_CAT
            y = cat_base + boite(Z_CAT)[1]
            blocs.append((y, (P_L + cat_l) / 2))
        batch_base = None
        if s["batch"]:
            batch_l = stringWidth(s["batch"], "Helvetica-Bold", t)
            if batch_l > largeur:
                continue
            batch_base = y + 1.5 * mm + 0.75 * t
            y = batch_base + 0.22 * t
            blocs.append((y, (P_L + batch_l) / 2))
        if rang_haut < y + 2 * mm:
            continue

        for module in Z_MODULES:
            cote, zone = 21 * module, 4 * module
            retrait = max(zone, Z_MARGE)
            qr_haut = P_H - retrait - cote
            zone_gauche = P_L - retrait - cote - zone
            dessus = max(bas for bas, droite_bloc in blocs if droite_bloc > zone_gauche)
            qr_gauche = P_L - retrait - cote
            droite = qr_gauche - zone - 2 * mm  # the bottom row ends here
            # A smaller QR when the bottom row does not fit beside it (dispositionZebra does the same).
            if qr_haut - zone >= dessus and rang_x + rang_l + 4 * mm + id_l <= droite:
                break
        else:
            continue
        break
    else:
        raise AssertionError(f"{s['id']}: pas la place pour le QR et le rang du bas")
    return {
        "nom": lignes_nom, "taille_nom": t, "cat_base": cat_base, "batch_base": batch_base,
        "qr": (qr_gauche, qr_haut, cote, module),
        "rang_base": rang_base, "droite": droite, "rang_x": rang_x,
    }


def poids_txt(s):
    return f"{s['grammage']}g" if s["grammage"] else ""


def construire_zebra(sachets, sortie):
    c = canvas.Canvas(str(sortie), pagesize=(Z_L, Z_H))
    c.setTitle("Étiquettes sachets Zebra 98 x 150 mm")
    for s in sachets:
        d = disposition_zebra(s)
        c.saveState()
        # A quarter turn: design point (x, y) lands on page point (Z_L - y, x).
        c.translate(Z_L, 0)
        c.rotate(90)
        c.setFillColor(black)
        c.setFont("Helvetica-Bold", d["taille_nom"])
        for ligne, base in d["nom"]:
            c.drawCentredString(P_L / 2, P_H - base, ligne)
        if d["cat_base"] is not None:
            c.setFont("Helvetica", Z_CAT)
            c.drawCentredString(P_L / 2, P_H - d["cat_base"], s["categorie"].upper())

        gauche, haut, cote, module = d["qr"]
        dessiner_qr(c, s["id"], gauche, P_H - haut - cote, module)
        if d["batch_base"] is not None:
            c.setFont("Helvetica-Bold", d["taille_nom"])
            c.drawCentredString(P_L / 2, P_H - d["batch_base"], s["batch"])
        base = P_H - d["rang_base"]
        if s["grammage"]:
            c.setFont("Helvetica-Bold", Z_POIDS)
            c.drawString(Z_MARGE, base, poids_txt(s))
        if s["rang"]:
            c.setFont("Helvetica-Bold", Z_RANG)
            c.drawString(d["rang_x"], base, s["rang"])
        c.setFont("Helvetica-Bold", Z_ID)
        c.drawRightString(d["droite"], base, s["id"])
        c.restoreState()
        c.showPage()
    c.save()


def verifier_mise_en_page_zebra(page, numero, s):
    """No word inside the QR's quiet zone (4 modules) and none outside the margins, in
    design coordinates: page (x, y top-down) is design (Z_H - y, x) top-down."""
    gauche, haut, cote, module = disposition_zebra(s)["qr"]
    zone = 4 * module
    qx0, qy0, qx1, qy1 = gauche - zone, haut - zone, gauche + cote + zone, haut + cote + zone
    erreurs = []
    # Word boxes include the font's leading, so they overstate the ink: fine for the quiet
    # zone (stricter), wrong for the margins, which are checked on the printed pixels.
    for px0, py0, px1, py1, mot, *_ in page.get_text("words"):
        x0, x1, y0, y1 = Z_H - py1, Z_H - py0, px0, px1
        if x0 < qx1 and x1 > qx0 and y0 < qy1 and y1 > qy0:
            erreurs.append(f"page {numero}: {mot!r} dans la zone calme du QR")
    import fitz
    import numpy as np
    pix = page.get_pixmap(dpi=150, colorspace=fitz.csGRAY)
    encre = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.h, pix.w) < 128
    lignes, colonnes = np.where(encre.any(axis=1))[0], np.where(encre.any(axis=0))[0]
    px_mm = 25.4 / 150
    bords = (colonnes.min() * px_mm, (pix.w - 1 - colonnes.max()) * px_mm,
             lignes.min() * px_mm, (pix.h - 1 - lignes.max()) * px_mm)
    if min(bords) < 3:
        erreurs.append(f"page {numero}: encre à {min(bords):.1f} mm du bord")
    return erreurs


# ---------------------------------------------------------------- verification
def verifier(sachets, sortie, case, par_page, zebra=False):
    import cv2
    import fitz
    import numpy as np
    import zxingcpp  # python -m pip install zxing-cpp: ZXing is what most Android scanners run

    doc = fitz.open(sortie)
    assert doc.page_count == -(-len(sachets) // par_page), "nombre de pages"
    # ZXing and OpenCV's Aruco detector must both read every label exactly. OpenCV's classic
    # detector misses a few clean synthetic crops depending on the raster size (the same
    # label reads at 360 dpi and not at 300), so it may miss but must never misread.
    # The crop gets a white margin: on a real label the sticker around it plays that role.
    aruco, classique = cv2.QRCodeDetectorAruco(), cv2.QRCodeDetector()
    manques_classique = 0
    dpi = 300
    echelle = dpi / 72
    erreurs = []
    pages = {}
    for i, s in enumerate(sachets):
        p, x0, haut, larg, h = case(i)
        if p not in pages:
            page = doc[p]
            pix = page.get_pixmap(dpi=dpi, colorspace=fitz.csGRAY)
            img = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.h, pix.w)
            pages = {p: (page, img, page.get_text("words"))}
            if zebra:
                erreurs += verifier_mise_en_page_zebra(page, p + 1, s)
        page, img, mots = pages[p]
        ou = f"page {p + 1} ({s['id']})"
        cellule = img[int(haut * echelle):int((haut + h) * echelle), int(x0 * echelle):int((x0 + larg) * echelle)]
        cellule = cv2.copyMakeBorder(cellule, 60, 60, 60, 60, cv2.BORDER_CONSTANT, value=255)
        lus = {
            "zxing": [r.text for r in zxingcpp.read_barcodes(cellule) if r.format == zxingcpp.BarcodeFormat.QRCode],
            "aruco": [aruco.detectAndDecode(cellule)[0]],
        }
        for nom, valeurs in lus.items():
            if valeurs != [s["id"]]:
                erreurs.append(f"{ou}: {nom} lit {valeurs!r}, attendu {s['id']}")
        lu = classique.detectAndDecode(cellule)[0]
        if lu and lu != s["id"]:
            erreurs.append(f"{ou}: lecture fausse {lu!r}, attendu {s['id']}")
        manques_classique += not lu

        # A word belongs to the label its box centre falls in (a big line's font box can
        # overhang the label edge while its ink stays inside the margin).
        texte = " ".join(w[4] for w in mots
                         if x0 <= (w[0] + w[2]) / 2 < x0 + larg and haut <= (w[1] + w[3]) / 2 < haut + h)
        for attendu in (s["id"], s["batch"], s["grammage"] and str(s["grammage"]), s["rang"], s["produit"].split()[0]):
            if attendu and attendu not in texte:
                erreurs.append(f"{ou}: texte sans {attendu!r}")
    if erreurs:
        print("\n".join(erreurs[:40]))
        print(f"ECHEC: {len(erreurs)} erreur(s)")
        sys.exit(1)
    print(f"OK: {len(sachets)} étiquettes sur {doc.page_count} pages, chaque QR relu par ZXing et Aruco "
          f"et égal à son ID, aucune lecture fausse (détecteur classique: {manques_classique} non détectés)")


def option(nom):
    """The value after `nom` on the command line, or None."""
    if nom not in sys.argv:
        return None
    i = sys.argv.index(nom) + 1
    assert i < len(sys.argv), f"{nom} attend une valeur"
    return sys.argv[i]


if __name__ == "__main__":
    liste = lire_sachets()
    seulement_verifier = "--verifier" in sys.argv
    sortie_choisie = option("--sortie")
    if "--ramenes" in sys.argv:
        liste = lire_ramenes()
        nom = f"ramenes-{liste[0]['id']}-a-{liste[-1]['id']}".lower()
        sortie = Path(sortie_choisie) if sortie_choisie else ICI / f"etiquettes-zebra-{nom}.pdf"
        if not seulement_verifier:
            construire_zebra(liste, sortie)
            print(f"{sortie.name}: {len(liste)} étiquettes, {liste[0]['id']} à {liste[-1]['id']}")
        verifier(liste, sortie, case_zebra, 1, zebra=True)
    elif "--zebra-tous" in sys.argv or option("--premiers") or option("--depuis"):
        # Every bag in ID order, or a slice: --depuis S-0101 starts there, --premiers N keeps
        # N labels (lire_sachets checks the IDs have no gap).
        debut = [s["id"] for s in liste].index(option("--depuis")) if option("--depuis") else 0
        liste = liste[debut:debut + int(option("--premiers") or len(liste))]
        tranche = option("--premiers") or option("--depuis")
        nom = f"{liste[0]['id']}-a-{liste[-1]['id']}".lower() if tranche else "tous"
        sortie = Path(sortie_choisie) if sortie_choisie else ICI / f"etiquettes-zebra-{nom}.pdf"
        if not seulement_verifier:
            construire_zebra(liste, sortie)
            print(f"{sortie.name}: {len(liste)} étiquettes, {liste[0]['id']} à {liste[-1]['id']}")
        verifier(liste, sortie, case_zebra, 1, zebra=True)
    elif "--zebra" in sys.argv:
        motif = sys.argv[sys.argv.index("--zebra") + 1].upper()
        choix = [s for s in liste if motif in s["produit"].upper()]
        assert choix, f"aucun produit ne contient {motif!r}"
        produits = sorted({s["produit"] for s in choix})
        nom = re.sub(r"[^a-z0-9]+", "-", "-".join(produits).lower()).strip("-")
        if "--un" in sys.argv:  # a single label, for a test print
            choix = choix[:1]
            nom += "-essai-" + choix[0]["id"].lower()
        sortie = Path(sortie_choisie) if sortie_choisie else ICI / f"etiquettes-zebra-{nom}.pdf"
        if not seulement_verifier:
            construire_zebra(choix, sortie)
            print(f"{sortie.name}: {len(choix)} étiquettes ({', '.join(produits)})")
        verifier(choix, sortie, case_zebra, 1, zebra=True)
    else:
        sortie = Path(sortie_choisie) if sortie_choisie else SORTIE_A4
        if not seulement_verifier:
            construire_a4(liste, sortie)
            print(f"{sortie.name}: {len(liste)} étiquettes")
        verifier(liste, sortie, case_a4, COLS * LIGNES)
