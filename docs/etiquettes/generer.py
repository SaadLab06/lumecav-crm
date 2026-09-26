"""QR labels for the existing stock bags (sachets), from Karol's label list.

Source: docs/reference/sources/etiquettes_liste_v2-3.xlsx, sheet "Étiquettes", one row per
bag. Column A is "ID sachet (contenu du QR)", so the QR holds the bag ID and nothing else
(e.g. "S-0001"). That is also what the CRM's `sachet.qr` column will store once these bags
are imported, so a scan can mark a bag empty (`sachet.vide_le`).

Output: etiquettes-sachets-v2-3.pdf next to this script. A4, 3 x 8 labels of 70 x 37 mm
(standard 24-per-sheet adhesive sheets, no borders), in the sheet's order.

    python docs/etiquettes/generer.py            # build, then verify
    python docs/etiquettes/generer.py --verifier # verify the existing PDF only

The verification renders every page, crops every label, decodes its QR with OpenCV and
checks it equals the expected ID, and checks the label text. It must print "OK".
"""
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
SORTIE = ICI / "etiquettes-sachets-v2-3.pdf"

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


def dessiner_qr(c, contenu, x, y):
    """Vector QR, dark runs merged per row. make_qr, never make: make() picks a Micro QR
    for short content, which most phone and warehouse scanners cannot read."""
    qr = segno.make_qr(contenu, error="h")
    n = len(qr.matrix)
    for i, rang in enumerate(qr.matrix):
        j = 0
        while j < n:
            if rang[j]:
                k = j
                while k < n and rang[k]:
                    k += 1
                c.rect(x + j * MODULE, y + (n - 1 - i) * MODULE, (k - j) * MODULE, MODULE, stroke=0, fill=1)
                j = k
            else:
                j += 1
    return n * MODULE


def details(s):
    """'Batch 4446 · 250 g', leaving out whatever the sheet does not give."""
    parts = []
    if s["batch"]:
        parts.append(f"Batch {s['batch']}")
    if s["grammage"]:
        parts.append(f"{s['grammage']} g")
    return " · ".join(parts)


def position(index):
    """Bottom-left corner of label `index` on its page (reportlab origin is bottom-left)."""
    col, lig = index % COLS, (index // COLS) % LIGNES
    return col * ETQ_L, PAGE_H - (lig + 1) * ETQ_H


def construire(sachets):
    c = canvas.Canvas(str(SORTIE), pagesize=(PAGE_L, PAGE_H))
    c.setTitle("Étiquettes sachets LUMECAV v2-3")
    for i, s in enumerate(sachets):
        if i and i % (COLS * LIGNES) == 0:
            c.showPage()
        x0, y0 = position(i)
        c.setFillColor(black)
        cote = dessiner_qr(c, s["id"], x0 + QR_X, y0 + (ETQ_H - 21 * MODULE) / 2)
        assert cote == 21 * MODULE, s["id"] + " ne tient pas en QR version 1"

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


def verifier(sachets):
    import cv2
    import fitz
    import numpy as np

    doc = fitz.open(SORTIE)
    par_page = COLS * LIGNES
    assert doc.page_count == -(-len(sachets) // par_page), "nombre de pages"
    import zxingcpp  # python -m pip install zxing-cpp: ZXing is what most Android scanners run

    # ZXing and OpenCV's Aruco detector must both read every label exactly. OpenCV's classic
    # detector misses a few clean synthetic crops depending on the raster size (the same
    # label reads at 360 dpi and not at 300), so it may miss but must never misread.
    # The crop gets a white margin: on a real label the sticker around it plays that role.
    aruco, classique = cv2.QRCodeDetectorAruco(), cv2.QRCodeDetector()
    manques_classique = 0
    dpi = 300
    echelle = dpi / 72
    erreurs = []
    for p, page in enumerate(doc):
        pix = page.get_pixmap(dpi=dpi, colorspace=fitz.csGRAY)
        img = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.h, pix.w)
        mots = page.get_text("words")
        for k in range(par_page):
            i = p * par_page + k
            if i >= len(sachets):
                break
            s = sachets[i]
            x0, y0 = position(i)
            haut_px = PAGE_H - (y0 + ETQ_H)  # PDF top-down for the raster and for fitz words
            cellule = img[int(haut_px * echelle):int((haut_px + ETQ_H) * echelle),
                          int(x0 * echelle):int((x0 + ETQ_L) * echelle)]
            cellule = cv2.copyMakeBorder(cellule, 60, 60, 60, 60, cv2.BORDER_CONSTANT, value=255)
            lus = {
                "zxing": [r.text for r in zxingcpp.read_barcodes(cellule) if r.format == zxingcpp.BarcodeFormat.QRCode],
                "aruco": [aruco.detectAndDecode(cellule)[0]],
            }
            for nom, valeurs in lus.items():
                if valeurs != [s["id"]]:
                    erreurs.append(f"page {p + 1} case {k + 1}: {nom} lit {valeurs!r}, attendu {s['id']}")
            lu = classique.detectAndDecode(cellule)[0]
            if lu and lu != s["id"]:
                erreurs.append(f"page {p + 1} case {k + 1}: lecture fausse {lu!r}, attendu {s['id']}")
            manques_classique += not lu
            texte = " ".join(w[4] for w in mots
                             if x0 <= w[0] < x0 + ETQ_L and haut_px <= w[1] < haut_px + ETQ_H)
            for attendu in (s["id"], s["batch"], s["grammage"] and f"{s['grammage']} g"):
                if attendu and attendu not in texte:
                    erreurs.append(f"page {p + 1} case {k + 1}: texte sans {attendu!r}")
            if s["produit"].split()[0] not in texte:
                erreurs.append(f"page {p + 1} case {k + 1}: texte sans le produit {s['produit']!r}")
    if erreurs:
        print("\n".join(erreurs[:40]))
        print(f"ECHEC: {len(erreurs)} erreur(s)")
        sys.exit(1)
    print(f"OK: {len(sachets)} étiquettes sur {doc.page_count} pages, chaque QR relu par ZXing et Aruco "
          f"et égal à son ID, aucune lecture fausse (détecteur classique: {manques_classique} non détectés)")


if __name__ == "__main__":
    liste = lire_sachets()
    if "--verifier" not in sys.argv:
        construire(liste)
        print(f"{SORTIE.name}: {len(liste)} étiquettes")
    verifier(liste)
