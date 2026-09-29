"""Build Guide-premiere-reception.docx, the illustrated first-reception guide.

Run from any folder:  python docs/guides/premiere-reception/build_guide.py
Needs python-docx and Pillow. The screenshots are read from ./captures (see README.md for
how they were taken). The text follows the HTML guide checked against the code; French
screen and button names are verbatim, the rest is English.
"""

import os
import re
import sys

from docx import Document
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor
from PIL import Image

ICI = os.path.dirname(os.path.abspath(__file__))
CAPTURES = os.path.join(ICI, "captures")
SORTIE = os.path.join(ICI, "Guide-premiere-reception.docx")

LIEN = "https://72-62-233-218.sslip.io"
LARGEUR_MAX_CM = 16.0
# Captures are taken at pixelRatio 1.5 from a 1280 px wide window. A 1045 CSS px wide screen
# area maps to the full 16 cm, so every screenshot keeps the same text size on the page.
CSS_PX_POUR_16_CM = 1045.0

ROLES = {
    "Lukasz": RGBColor(0x1F, 0x6B, 0x52),
    "Karol": RGBColor(0x3D, 0x5A, 0x9E),
    "LUMECAV": RGBColor(0x8A, 0x5A, 0x12),
    "Gauthier": RGBColor(0x7A, 0x3F, 0x8F),
}
ENCRE = RGBColor(0x1C, 0x24, 0x20)
GRIS = RGBColor(0x5F, 0x6B, 0x66)


# ---------------------------------------------------------------------------------------
# Content. Inline markup: **French UI label** is bold, everything else is plain text.
# ---------------------------------------------------------------------------------------

AVANT = [
    ("The order comes first.", "A parcel is always attached to an order. Lukasz and Karol enter today's order (steps 1 to 5) before LUMECAV opens the parcel."),
    ("Mon poste is your to-do list.", "Slack is not switched on yet, so nobody gets pinged. Open **Mon poste**: your tasks appear there and it refreshes by itself. A click on a task opens the right step."),
    ("Your own account.", "Each person signs in with their own login. You can change your password from the top bar (**Mot de passe**)."),
    ("Mistakes are fixable.", "**Retour** (top right) undoes your last click. On a finished step, **Corriger cette étape** reopens it."),
    ("This is real data.", "Everything you click stays in the CRM. If something looks wrong, stop, take a screenshot, and send it to Saad with the step number."),
]

QUI_FAIT_QUOI = [
    ("Lukasz", "1, 2 (the order). 10 when a line is in Litige. 11 (name) if Gauthier is away."),
    ("Karol", "3, 4, 5 (verification, payment, shipping and invoice)."),
    ("LUMECAV", "6 to 16 (the parcel, quality control, labels, stock)."),
    ("Gauthier", "11 (validates the name of a new product in Produits)."),
]

# (phase title, phase line, [steps]); a step is a dict.
PHASES = [
    (
        "Phase A: the order",
        "Enter and pay the order.",
        [
            dict(
                n=1, qui=["Lukasz"], ou="Commandes",
                titre="Create the order from the supplier's quote",
                texte=["Click **+ Nouvelle commande**, keep **Devis** ticked, drop the quote (**Déposer le devis (PDF)**), then **Créer**. The CRM reads the quote and fills the supplier and the lines."],
                images=[
                    ("01-commandes.png", "Commandes, with the + Nouvelle commande button at the top."),
                    ("02-nouvelle-commande.png", "Nouvelle commande: the quote is loaded, Créer is ready."),
                ],
            ),
            dict(
                n=2, qui=["Lukasz"], ou="Nouvelle commande, then the order's Parcours",
                titre="Check the supplier and the lines",
                texte=[
                    "The CRM shows the supplier it read on the quote. Check it and click **Valider ce fournisseur** (or pick the right one in the list).",
                    "Then check each product line (name, quantity, price) and click **Valider**. A product never bought before shows **Nouveau produit** oui. A missing line can be added with **Ajouter une ligne**.",
                ],
                images=[("04-lignes.png", "The lines read from the quote. Blue Dream is a new product.")],
            ),
            dict(
                n=3, qui=["Karol"], ou="Mon poste, then the order",
                titre="Verify the order",
                texte=["In **Mon poste**, click the task \"Commande ... à vérifier\". Compare with the Vérification IA table, tick the four checks (Prix d'achat / g, TVA, Fournisseur, IBAN), then **Passer en Vérifié**. If something is off, use **Signaler un problème** instead."],
                images=[
                    ("05-mon-poste-karol.png", "Karol's Mon poste: a click on the task opens the order on the right step."),
                    ("06-verification.png", "The Vérifiée step: tick the four boxes, then Passer en Vérifié."),
                ],
            ),
            dict(
                n=4, qui=["Karol"], ou="the order, step Payée",
                titre="Record the payment",
                texte=["Pay the supplier as usual. Under **Preuve de virement**, use **Prendre une photo** or **Importer un fichier**, then **Confirmer**. Check the Date paiement and click **Marquer comme payé**. The order now appears on LUMECAV's **Colis** screen."],
                images=[("07-paiement.png", "The payment proof is attached; Marquer comme payé is the last click.")],
            ),
            dict(
                n=5, qui=["Karol"], ou="optional, can wait",
                titre="Shipping and invoice",
                texte=["When the supplier ships, type the tracking number in Tracking (optionnel) and click **Marquer comme expédié**. When the invoice arrives, use **Déposer la facture (PDF ou photo)**, then **Uploader la facture**. The CRM reminds you if the invoice is still missing a day after the parcel."],
                images=[("08-expedition.png", "The Expédiée step with the tracking number typed in.")],
            ),
        ],
    ),
    (
        "Phase B: the parcel",
        "Receive and check the parcel.",
        [
            dict(
                n=6, qui=["LUMECAV"], ou="Colis",
                titre="Register the parcel",
                texte=["Click **+ Réception**, then **Prendre la Photo étiquette d'expédition** and photograph the shipping label. The CRM reads the sender, the carrier and the supplier."],
                images=[("10-colis.png", "LUMECAV's Colis screen: the paid order is listed, + Réception is at the top.")],
            ),
            dict(
                n=7, qui=["LUMECAV"], ou="the reception",
                titre="Film the opening",
                texte=["Open the parcel while filming: **Enregistrer la Vidéo** starts the phone camera, **Arrêter la Vidéo** stops it, then **Confirmer**. A clip filmed with the phone's own camera app also works: **Importer une vidéo**. The video is required before the next step. Keep the phone steady and show the label and every product."],
                images=[("12-etiquette-lue.png", "After the label photo, the sender, carrier and supplier are filled in. The Vidéo d'ouverture block comes next.")],
            ),
            dict(
                n=8, qui=["LUMECAV"], ou="the reception",
                titre="Link the parcel to its order",
                texte=["Click **Relier à une commande**, tick the order from Phase A, then **Relier**. On the next screen answer **Échantillons dans le colis ?** with **oui** or **non**."],
                images=[
                    ("13-relier.png", "Commandes attendues: pick the order, then Relier."),
                    ("14-echantillons.png", "Réception de commande: first question, Échantillons dans le colis ?"),
                ],
            ),
            dict(
                n=9, qui=["LUMECAV"], ou="Réception de commande",
                titre="Present or absent, and the supplier analysis",
                texte=["For each product line: click **présent** or **absent**, answer **Analyse Fournisseur OK ?** with **Reçue OK** or **Manquante**, and upload the analysis if there is one (**Prendre une photo** or **Importer un fichier**, then **Confirmer**). **Contrôler** then opens the quality control of that line."],
                images=[("15-presence-analyse.png", "One block per product line. The analysis of Blue Dream is missing (Manquante).")],
            ),
            dict(
                n=10, qui=["LUMECAV"], ou="Contrôle qualité, one line at a time",
                titre="Quality control",
                puces=[
                    "**Pesée**: weigh, type the weight in kg, then **Enregistrer la pesée**.",
                    "**Checklist qualité**: answer every question, then **Enregistrer la checklist**.",
                    "**Sachet par sachet**: answer the bag question, then **Enregistrer**.",
                    "**Prendre la Photo produit ouvert**: **Prendre une photo**, then **Confirmer**.",
                ],
                texte=[
                    "For a product already on sale, finish with **Valider le contrôle qualité**. The CRM gives the verdict: **Prêt à produire**, or **Litige**.",
                    "A Litige goes to Lukasz: he gets a task in Mon poste and decides on the **Litiges** screen (**Prêt à produire**, **Problème fournisseur** or **Retour fournisseur**). LUMECAV continues with that line once he has decided.",
                ],
                images=[
                    ("17-checklist.png", "Checklist qualité, all questions answered."),
                    ("19-photo.png", "The photo of the opened product."),
                    ("23-verdict-pret.png", "The verdict after Valider le contrôle qualité: Prêt à produire, with the bag count and Imprimer les étiquettes."),
                    ("25-litiges.png", "Lukasz's Litiges screen for a line with seeds: the three possible decisions."),
                ],
            ),
            dict(
                n=11, qui=["LUMECAV", "Gauthier", "Lukasz"], ou="only for a new product",
                titre="Name a new product before printing",
                texte=[
                    "LUMECAV fills the **Caractéristiques** (Odeur, Aspect, Goût, Couleur, Taille des fleurs) and clicks **Enregistrer les caractéristiques**. Under **Nom proposé**, **Choisir le nom** opens the list of names: click **Choisir ce nom** on one of them, or type another one and **Proposer ce nom**. Then **Valider le contrôle qualité**.",
                    "Gauthier (or Lukasz) opens **Produits**, clicks the product in the Caractéristiques remplies column, checks the Réf. CBDOO and clicks **Nom validé**. Wait for it, so the labels print with the real name.",
                ],
                images=[
                    ("22-nom-propose.png", "LUMECAV: characteristics saved, name picked, then Valider le contrôle qualité."),
                    ("27-nom-valide.png", "Gauthier, in Produits: the product page with the Nom validé button."),
                ],
            ),
        ],
    ),
    (
        "Phase C: labels and bags",
        "Print, bag and label.",
        [
            dict(
                n=12, qui=["LUMECAV"], ou="the line, once it is Prêt à produire",
                titre="Print the bag labels",
                texte=["On the Contrôle qualité screen, click **Imprimer les étiquettes**. Check the preview (name, batch, weight, 1/N, QR), then click **Imprimer**. New bags are numbered from S-1401."],
                images=[("28-etiquettes-avant.png", "The Étiquettes screen: the label preview and the Imprimer button.")],
            ),
            dict(
                n=13, qui=["LUMECAV"], ou="at the bench",
                titre="Bag and stick",
                texte=["Fill the bags, stick one label on each, then click **Tous les sachets sont étiquetés**. A damaged label can be printed again with **Réimprimer** on its row."],
                images=[("29-etiquettes-apres.png", "After printing: one row per bag, and Tous les sachets sont étiquetés.")],
            ),
        ],
    ),
    (
        "Phase D: stock",
        "Put the stock away.",
        [
            dict(
                n=14, qui=["LUMECAV"], ou="Stock",
                titre="Shelf and split",
                texte=[
                    "In **Stock**, click the product's Réf. CBDOO in the table to open its page, type the **Emplacement local** (the shelf) and click **Enregistrer**.",
                    "Then open the batch from the **Batchs** list and, if needed, click **Modifier la répartition** to change how many bags stay at the local, then **Valider**.",
                ],
                images=[
                    ("31-emplacement-local.png", "The product page: Emplacement local and its Enregistrer button."),
                    ("32-batch-repartition.png", "The batch page: Répartition local / box and Modifier la répartition."),
                ],
            ),
            dict(
                n=15, qui=["LUMECAV"], ou="Scan",
                titre="Scan the bags that stay at the local",
                texte=["Keep **Au local** selected, click in the field **ID du sachet** and scan each bag with the handheld scanner. No scanner, or an iPhone: type the bag ID (for example S-1401) and press Enter. On Android, Chrome can also scan with the camera (**Scanner**). Each scan shows the bag, its result and the shelf."],
                images=[
                    ("34-scan.png", "Scan: the ID du sachet field, here with a bag ID typed in."),
                    ("35-scan-resultat.png", "After Enter: the bag is now En stock local, on shelf B-03."),
                ],
            ),
            dict(
                n=16, qui=["LUMECAV"], ou="Stock, tab Plan du box",
                titre="Print the box sheet",
                texte=["Open the **Plan du box** tab and click **Imprimer le plan du box** to get the A4 list of bags to take to the box (the A4 printer, not the Zebra, or Enregistrer au format PDF). The box slot column stays blank for now: write it by hand."],
                images=[
                    ("36-plan-box.png", "The Plan du box tab: the bags to take to the box."),
                    ("37-plan-box-imprimer.png", "At the bottom of the list: Imprimer le plan du box."),
                ],
            ),
        ],
    ),
]

NOTE_IMPRIMANTE = "**Printer settings, once, on the PC that prints:** Zebra paper size 98 x 150 mm. In Chrome's print window, margins **Aucune** and scale **100 %**."

FIN = "**Done.** The order closes by itself once every line is finished. If it stays in Réception en cours, its last step in the Parcours says what it still waits for and whose turn it is. Karol and Lukasz see the new stock in **Stock**."

BON_A_SAVOIR = [
    ("Stock totals.", "The bags from today count properly. Totals for products already on the shelves are incomplete until the big stock count (J0) is imported."),
    ("A grey button.", "Hover it on a computer, or read the line under it on a phone: it says why it is not clickable yet."),
    ("Who sees what.", "LUMECAV and Gauthier see other people's steps only as a bar marked \"En attente de CBDOO\". That is normal."),
    ("Something breaks.", "Stop, screenshot, send it to Saad with the step number. Do not work around it."),
]

EN_CAS_DE_SOUCI = [
    ("A wrong click.", "**Retour** (top right) undoes your own last click. It is refused, and the button says why, once something has already left the building (a label printed) or someone else has acted on the order since. On a finished step, **Corriger cette étape** reopens it."),
    ("No order to link (step 8).", "If the Commandes attendues screen says \"Aucune commande attendue\" for the right supplier, check with Karol that the order is marked paid: only a paid order waits for its parcel."),
    ("An error page.", "If a screen shows \"Unexpected Application Error\", go back with the browser's back button, take a screenshot and send it to Saad with the step number."),
    ("A task you do not understand.", "Click it in **Mon poste**: it opens the order on the step that waits for you, and the top of the Parcours says whose turn it is."),
]

PIED = "LUMECAV CRM, first live reception, 29/09/2026. Button names are the ones on screen, in French."


# ---------------------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------------------

def texte_riche(paragraphe, texte, taille=None, couleur=None):
    """Adds `texte` to `paragraphe`, bolding every **...** span."""
    for i, morceau in enumerate(re.split(r"\*\*(.+?)\*\*", texte)):
        if not morceau:
            continue
        run = paragraphe.add_run(morceau)
        run.bold = i % 2 == 1
        if taille:
            run.font.size = taille
        if couleur is not None:
            run.font.color.rgb = couleur
    return paragraphe


def ombrer(cellule, hexa):
    tcPr = cellule._tc.get_or_add_tcPr()
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:color"), "auto")
    shd.set(qn("w:fill"), hexa)
    tcPr.append(shd)


def bordures(table, hexa="D9DED9"):
    tblPr = table._tbl.tblPr
    b = OxmlElement("w:tblBorders")
    for cote in ("top", "left", "bottom", "right", "insideH", "insideV"):
        e = OxmlElement(f"w:{cote}")
        e.set(qn("w:val"), "single")
        e.set(qn("w:sz"), "4")
        e.set(qn("w:space"), "0")
        e.set(qn("w:color"), hexa)
        b.append(e)
    tblPr.append(b)


def encadre(doc, texte, fond):
    """A one-cell shaded box, for the printer note and the Done note."""
    t = doc.add_table(rows=1, cols=1)
    t.alignment = WD_TABLE_ALIGNMENT.CENTER
    bordures(t, fond)
    c = t.cell(0, 0)
    ombrer(c, fond)
    p = c.paragraphs[0]
    p.paragraph_format.space_before = Pt(4)
    p.paragraph_format.space_after = Pt(4)
    texte_riche(p, texte)
    doc.add_paragraph().paragraph_format.space_after = Pt(2)


def puce(doc, gras, texte):
    p = doc.add_paragraph(style="List Bullet")
    p.paragraph_format.space_after = Pt(4)
    if gras:
        r = p.add_run(gras + " ")
        r.bold = True
    texte_riche(p, texte)
    return p


def ligne_roles(doc, qui, ou):
    p = doc.add_paragraph()
    p.paragraph_format.space_after = Pt(4)
    p.paragraph_format.keep_with_next = True
    for i, role in enumerate(qui):
        if i:
            p.add_run(" + ").font.color.rgb = GRIS
        r = p.add_run(role.upper())
        r.bold = True
        r.font.color.rgb = ROLES[role]
        r.font.size = Pt(10.5)
    r = p.add_run("   " + ou)
    r.italic = True
    r.font.color.rgb = GRIS
    return p


def image(doc, nom, legende):
    chemin = os.path.join(CAPTURES, nom)
    if not os.path.isfile(chemin):
        sys.exit(f"missing capture: {chemin}")
    with Image.open(chemin) as im:
        largeur_px = im.size[0]
    largeur_cm = min(LARGEUR_MAX_CM, (largeur_px / 1.5) * LARGEUR_MAX_CM / CSS_PX_POUR_16_CM)
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.paragraph_format.space_before = Pt(6)
    p.paragraph_format.space_after = Pt(2)
    p.paragraph_format.keep_with_next = True
    p.add_run().add_picture(chemin, width=Cm(largeur_cm))
    c = doc.add_paragraph(legende, style="Caption")
    c.alignment = WD_ALIGN_PARAGRAPH.CENTER
    c.paragraph_format.space_after = Pt(10)


def styles(doc):
    st = doc.styles
    normal = st["Normal"]
    normal.font.name = "Calibri"
    normal.element.rPr.rFonts.set(qn("w:eastAsia"), "Calibri")
    normal.font.size = Pt(11)
    normal.font.color.rgb = ENCRE
    normal.paragraph_format.space_after = Pt(6)
    normal.paragraph_format.line_spacing = 1.15
    for nom, taille, avant, apres in (("Heading 1", 18, 18, 6), ("Heading 2", 14, 14, 4)):
        h = st[nom]
        h.font.name = "Calibri"
        h.font.size = Pt(taille)
        h.font.bold = True
        h.font.color.rgb = ENCRE
        h.paragraph_format.space_before = Pt(avant)
        h.paragraph_format.space_after = Pt(apres)
        h.paragraph_format.keep_with_next = True
    t = st["Title"]
    t.font.name = "Calibri"
    t.font.size = Pt(26)
    t.font.color.rgb = ENCRE
    s = st["Subtitle"]
    s.font.name = "Calibri"
    s.font.size = Pt(13)
    s.font.color.rgb = GRIS
    cap = st["Caption"]
    cap.font.size = Pt(9)
    cap.font.italic = True
    cap.font.bold = False
    cap.font.color.rgb = GRIS


# ---------------------------------------------------------------------------------------
# Document
# ---------------------------------------------------------------------------------------

def construire():
    doc = Document()
    styles(doc)
    sec = doc.sections[0]
    sec.page_width, sec.page_height = Cm(21.0), Cm(29.7)
    for cote in ("left_margin", "right_margin"):
        setattr(sec, cote, Cm(2.2))
    sec.top_margin, sec.bottom_margin = Cm(2.0), Cm(2.0)
    pied = sec.footer.paragraphs[0]
    pied.alignment = WD_ALIGN_PARAGRAPH.CENTER
    r = pied.add_run(PIED)
    r.font.size = Pt(8.5)
    r.font.color.rgb = GRIS

    doc.core_properties.title = "First reception, step by step"
    doc.core_properties.subject = "LUMECAV CRM"
    doc.core_properties.author = "LUMECAV"

    doc.add_paragraph("First reception, step by step", style="Title")
    doc.add_paragraph("LUMECAV CRM · 29/09/2026", style="Subtitle")
    doc.add_paragraph("One real order from the supplier's quote to the bags on the shelf. Each step says who clicks. Go slowly, one order, and keep each other posted on WhatsApp.")
    p = doc.add_paragraph()
    texte_riche(p, "**The CRM:** " + LIEN)
    p = doc.add_paragraph()
    r = p.add_run("The screenshots come from a test copy of the CRM (demo order CMD-2026-015 from Green Valley). Order numbers, dates and bag IDs on your screen will differ.")
    r.italic = True
    r.font.color.rgb = GRIS

    doc.add_heading("Who does what", level=1)
    t = doc.add_table(rows=1, cols=2)
    t.alignment = WD_TABLE_ALIGNMENT.CENTER
    bordures(t)
    entete = t.rows[0].cells
    for c, txt in zip(entete, ("Who", "Steps")):
        ombrer(c, "EEF2EE")
        run = c.paragraphs[0].add_run(txt)
        run.bold = True
    for role, etapes in QUI_FAIT_QUOI:
        ligne = t.add_row().cells
        run = ligne[0].paragraphs[0].add_run(role.upper())
        run.bold = True
        run.font.color.rgb = ROLES[role]
        ligne[1].paragraphs[0].add_run(etapes)
    for ligne in t.rows:
        ligne.cells[0].width = Cm(3.5)
        ligne.cells[1].width = Cm(13.1)
    doc.add_paragraph().paragraph_format.space_after = Pt(2)

    doc.add_heading("Before you start", level=1)
    for gras, texte in AVANT:
        puce(doc, gras, texte)

    for i, (titre, ligne_phase, etapes) in enumerate(PHASES):
        h = doc.add_heading(titre, level=1)
        if i == 0:
            h.paragraph_format.page_break_before = True
        p = doc.add_paragraph()
        r = p.add_run(ligne_phase)
        r.italic = True
        r.font.color.rgb = GRIS
        if titre.startswith("Phase C"):
            encadre(doc, NOTE_IMPRIMANTE, "FFF4D6")
        for e in etapes:
            doc.add_heading(f"{e['n']}. {e['titre']}", level=2)
            ligne_roles(doc, e["qui"], e["ou"])
            for texte in e.get("puces", []):
                puce(doc, None, texte)
            for texte in e.get("texte", []):
                texte_riche(doc.add_paragraph(), texte)
            for nom, legende in e.get("images", []):
                image(doc, nom, legende)
        if titre.startswith("Phase D"):
            encadre(doc, FIN, "E3F1E8")

    doc.add_heading("Good to know", level=1)
    for gras, texte in BON_A_SAVOIR:
        puce(doc, gras, texte)

    doc.add_heading("If something goes wrong", level=1)
    for gras, texte in EN_CAS_DE_SOUCI:
        puce(doc, gras, texte)

    doc.save(SORTIE)
    return SORTIE


if __name__ == "__main__":
    print(construire())
