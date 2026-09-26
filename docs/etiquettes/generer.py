"""QR labels for the existing stock bags (sachets), from Karol's label list.

Source: docs/reference/sources/etiquettes_liste_v2-3.xlsx, sheet "Étiquettes", one row per
bag. Column A is "ID sachet (contenu du QR)", so the QR holds the bag ID and nothing else
(e.g. "S-0001"). That is also what the CRM's `sachet.qr` column will store once these bags
are imported, so a scan can mark a bag empty (`sachet.vide_le`).

Two formats:
  * A4 sheets (default): etiquettes-sachets-v2-3.pdf, 3 x 8 labels of 70 x 37 mm
    (standard 24-per-sheet adhesive sheets, no borders), every bag in the sheet's order.
  * Zebra (--zebra "<product>"): etiquettes-zebra-<product>.pdf, one 98 x 150 mm label per
    page, laid out like the current CBDOO bag label (big product name, category, batch
    bottom left, weight bottom right) without the logo, plus the QR and the bag ID. Pure
    black only: a thermal printer dithers grey. Print at 100 %, label size 98 x 150 mm.

    python docs/etiquettes/generer.py                        # A4, all bags, then verify
    python docs/etiquettes/generer.py --zebra "WHITE WIDOW"  # Zebra, matching products only
    add --verifier to verify an existing PDF without rebuilding it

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
SOURCE = ICI.parent / "reference" / "sources" / "etiquettes_liste_v2-3.xlsx"
SORTIE_A4 = ICI / "etiquettes-sachets-v2-3.pdf"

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
Z_L, Z_H = 98 * mm, 150 * mm
Z_MARGE = 7 * mm
# Module sizes that are whole dots on a 203 dpi Zebra (8 dots/mm): 20, 18, 16 dots. The
# largest that fits between the text blocks, with its 4-module quiet zone, is used.
Z_MODULES = (2.5 * mm, 2.25 * mm, 2.0 * mm)
Z_NOM, Z_CAT, Z_ID, Z_BATCH, Z_POIDS = 40, 13, 22, 44, 26  # font sizes, points


def boite(taille):
    """Conservative text box around a baseline: 1 em above, a quarter em below."""
    return taille, 0.25 * taille


def lire_sachets():
    wb = openpyxl.load_workbook(SOURCE, read_only=True, data_only=True)
    ws = wb.worksheets[0]
    lignes = list(ws.iter_rows(min_row=2, values_only=True))
    # 40 bags have no batch and/or no weight in v2-3 (SMALL BUD OG "non en vente", the TRIM
    # family, FLEURS FRAGMENTEES). The sheet's own label text leaves those parts out; so do we.
    sachets = [
        {"id": str(r[0]).strip(), "produit": str(r[1]).strip(), "categorie": str(r[2] or "").strip(),
         "batch": str(r[3]).strip() if r[3] not in (None, "") else None,
         "grammage": int(r[4]) if r[4] not in (None, "") else None}
        for r in lignes if r and r[0]
    ]
    ids = [s["id"] for s in sachets]
    assert len(ids) == len(set(ids)), "ID en double dans la liste"
    attendus = [f"S-{i:04d}" for i in range(1, len(ids) + 1)]
    assert ids == attendus, "Les ID ne vont pas de S-0001 a S-%04d sans trou" % len(ids)
    return sachets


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
    """Every position on one Zebra label, top-down in points (y grows downwards).

    Top block: product name (up to 2 lines, shrunk to fit), category. Bottom row: batch left,
    weight right, with the bag ID centred above it. The QR is centred in what is left,
    each side clear by its 4-module quiet zone."""
    largeur = Z_L - 2 * Z_MARGE
    # One line like the current bag label when it stays readable (26 pt and up), else two.
    noms, t = couper(s["produit"], "Helvetica-Bold", Z_NOM, largeur, 1)
    if t < 26:
        noms, t = couper(s["produit"], "Helvetica-Bold", Z_NOM, largeur, 2)
    y, lignes_nom = Z_MARGE, []
    for ligne in noms:
        haut, bas = boite(t)
        lignes_nom.append((ligne, y + haut))
        y += haut + bas
    cat_base = None
    if s["categorie"]:
        haut, bas = boite(Z_CAT)
        cat_base = y + 1.5 * mm + haut
        y = cat_base + bas
    bande_haut = y

    # From the bottom: the batch/weight row, then the bag ID above it.
    rang_base = Z_H - Z_MARGE - boite(Z_BATCH)[1]
    rang_haut = rang_base - boite(Z_BATCH)[0]
    id_base = rang_haut - 2 * mm - boite(Z_ID)[1]
    bande_bas = id_base - boite(Z_ID)[0]

    for module in Z_MODULES:
        besoin = 29 * module  # 21 modules plus a 4-module quiet zone on each side
        if besoin <= bande_bas - bande_haut:
            break
    else:
        raise AssertionError(f"{s['id']}: pas la place pour le QR")
    cote = 21 * module
    qr_haut = (bande_haut + bande_bas - cote) / 2
    return {
        "nom": lignes_nom, "taille_nom": t, "cat_base": cat_base,
        "qr": ((Z_L - cote) / 2, qr_haut, cote, module),
        "id_base": id_base, "rang_base": rang_base,
    }


def construire_zebra(sachets, sortie):
    c = canvas.Canvas(str(sortie), pagesize=(Z_L, Z_H))
    c.setTitle("Étiquettes sachets Zebra 98 x 150 mm")
    for s in sachets:
        d = disposition_zebra(s)
        c.setFillColor(black)
        c.setFont("Helvetica-Bold", d["taille_nom"])
        for ligne, base in d["nom"]:
            c.drawCentredString(Z_L / 2, Z_H - base, ligne)
        if d["cat_base"] is not None:
            c.setFont("Helvetica", Z_CAT)
            c.drawCentredString(Z_L / 2, Z_H - d["cat_base"], s["categorie"].upper())

        gauche, haut, cote, module = d["qr"]
        dessiner_qr(c, s["id"], gauche, Z_H - haut - cote, module)
        c.setFont("Helvetica-Bold", Z_ID)
        c.drawCentredString(Z_L / 2, Z_H - d["id_base"], s["id"])

        if s["batch"]:
            c.setFont("Helvetica-Bold", Z_BATCH)
            c.drawString(Z_MARGE, Z_H - d["rang_base"], s["batch"])
        if s["grammage"]:
            c.setFont("Helvetica-Bold", Z_POIDS)
            c.drawRightString(Z_L - Z_MARGE, Z_H - d["rang_base"], f"{s['grammage']}g")
        c.showPage()
    c.save()


def verifier_mise_en_page_zebra(page, numero, s):
    """No word inside the QR's quiet zone (4 modules) and none outside the margins."""
    gauche, haut, cote, module = disposition_zebra(s)["qr"]
    zone = 4 * module
    qx0, qy0, qx1, qy1 = gauche - zone, haut - zone, gauche + cote + zone, haut + cote + zone
    bord = 3 * mm
    erreurs = []
    for x0, y0, x1, y1, mot, *_ in page.get_text("words"):
        if x0 < qx1 and x1 > qx0 and y0 < qy1 and y1 > qy0:
            erreurs.append(f"page {numero}: {mot!r} dans la zone calme du QR")
        if x0 < bord or y0 < bord or x1 > Z_L - bord or y1 > Z_H - bord:
            erreurs.append(f"page {numero}: {mot!r} hors des marges")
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

        texte = " ".join(w[4] for w in mots if x0 <= w[0] < x0 + larg and haut <= w[1] < haut + h)
        for attendu in (s["id"], s["batch"], s["grammage"] and str(s["grammage"]), s["produit"].split()[0]):
            if attendu and attendu not in texte:
                erreurs.append(f"{ou}: texte sans {attendu!r}")
    if erreurs:
        print("\n".join(erreurs[:40]))
        print(f"ECHEC: {len(erreurs)} erreur(s)")
        sys.exit(1)
    print(f"OK: {len(sachets)} étiquettes sur {doc.page_count} pages, chaque QR relu par ZXing et Aruco "
          f"et égal à son ID, aucune lecture fausse (détecteur classique: {manques_classique} non détectés)")


if __name__ == "__main__":
    liste = lire_sachets()
    seulement_verifier = "--verifier" in sys.argv
    if "--zebra" in sys.argv:
        motif = sys.argv[sys.argv.index("--zebra") + 1].upper()
        choix = [s for s in liste if motif in s["produit"].upper()]
        assert choix, f"aucun produit ne contient {motif!r}"
        produits = sorted({s["produit"] for s in choix})
        nom = re.sub(r"[^a-z0-9]+", "-", "-".join(produits).lower()).strip("-")
        sortie = ICI / f"etiquettes-zebra-{nom}.pdf"
        if not seulement_verifier:
            construire_zebra(choix, sortie)
            print(f"{sortie.name}: {len(choix)} étiquettes ({', '.join(produits)})")
        verifier(choix, sortie, case_zebra, 1, zebra=True)
    else:
        if not seulement_verifier:
            construire_a4(liste, SORTIE_A4)
            print(f"{SORTIE_A4.name}: {len(liste)} étiquettes")
        verifier(liste, SORTIE_A4, case_a4, COLS * LIGNES)
