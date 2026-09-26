"""Generate the fictional test files for the end-to-end test guide. Run: python docs/test-e2e/make_fichiers.py"""
import os
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas
from PIL import Image, ImageDraw, ImageFont

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fichiers')
TEST = "DOCUMENT DE TEST, fictif, genere pour tester le CRM LUMECAV. Sans valeur commerciale."
ENTETE = ["GREEN VALLEY SAS", "Fleurs CBD indoor", "12 chemin des Serres, 84000 Avignon",
          "WhatsApp : +33 6 12 34 56 78", "SIRET : 000 000 000 00000"]


def pdf(nom, titre, lignes, entete=ENTETE):
    c = canvas.Canvas(os.path.join(OUT, nom), pagesize=A4)
    y = 800
    for i, t in enumerate(entete):
        c.setFont('Helvetica-Bold' if i == 0 else 'Helvetica', 14 if i == 0 else 10)
        c.drawString(50, y, t); y -= 16
    y -= 14
    c.setFont('Helvetica-Bold', 18); c.drawString(50, y, titre); y -= 30
    c.setFont('Helvetica', 11)
    for t in lignes:
        c.drawString(50, y, t); y -= 18
    c.setFont('Helvetica-Oblique', 8); c.drawString(50, 40, TEST)
    c.save()


def image(nom, fond, textes, taille=(1200, 900)):
    im = Image.new('RGB', taille, fond)
    d = ImageDraw.Draw(im)
    try:
        f = ImageFont.truetype('arial.ttf', 48)
    except OSError:
        f = ImageFont.load_default()
    for i, t in enumerate(textes):
        d.text((60, 80 + i * 80), t, fill='black', font=f)
    d.text((60, taille[1] - 60), 'IMAGE DE TEST, fictive', fill='black', font=f)
    im.save(os.path.join(OUT, nom), quality=85)


pdf('Preuve_virement_GV-2026-014.pdf', 'AVIS DE VIREMENT EMIS', [
    "Banque : BANQUE TEST", "Donneur d'ordre : LUMECAV", "Date d'execution : 13/09/2026",
    "Beneficiaire : GREEN VALLEY SAS", "IBAN beneficiaire : FR76 3000 6000 0112 3456 7890 189",
    "BIC : AGRIFRPP", "Montant : 7 000,00 EUR", "Libelle : Devis GV-2026-014",
    "Reference : VIR-TEST-0001"], entete=["BANQUE TEST", "Avis d'operation"])

for produit, thc, cbd, lot in [('Amnesia', '0,21 %', '18,4 %', 'GV-AMN-0914'),
                               ('Lemon Haze', '0,18 %', '16,9 %', 'GV-LHZ-0914')]:
    pdf('Analyse_%s.pdf' % produit.replace(' ', ''), "CERTIFICAT D'ANALYSE", [
        "Laboratoire : LABO TEST ANALYSES", "Produit : %s (fleur)" % produit, "Lot : %s" % lot,
        "Fournisseur : GREEN VALLEY SAS", "Date d'analyse : 10/09/2026",
        "Delta-9 THC : %s (conforme, < 0,3 %%)" % thc, "CBD : %s" % cbd,
        "Metaux lourds : conforme", "Pesticides : non detectes", "Conclusion : CONFORME"],
        entete=["LABO TEST ANALYSES", "Laboratoire fictif", "Rapport n. LT-2026-%s" % lot[-4:]])

pdf('Avoir_GreenValley_2026-014.pdf', 'AVOIR', [
    "N. avoir : AV-2026-0021", "Date : 20/09/2026", "Ref. facture : FA-2026-0314",
    "Ref. devis : GV-2026-014", "Motif : litige qualite, Lemon Haze (humidite)",
    "Produit : Lemon Haze, fleur, 1 kg a 0,50 EUR/g", "Montant de l'avoir : 500,00 EUR",
    "Deduit de la prochaine commande."])

image('Photo_carton.jpg', (205, 170, 125), ['CARTON GREEN VALLEY', 'CMD GV-2026-014', '2 sacs, 15 kg'])
image('Photo_produit_Amnesia.jpg', (170, 200, 150), ['Amnesia', 'fleur CBD indoor'])
image('Photo_produit_LemonHaze.jpg', (220, 220, 140), ['Lemon Haze', 'fleur CBD indoor'])
image('Photo_echantillon_1.jpg', (190, 210, 170), ['Echantillon 1', 'Amnesia, sachet 10 g'], (900, 900))
image('Photo_echantillon_2.jpg', (225, 215, 160), ['Echantillon 2', 'Lemon Haze, sachet 10 g'], (900, 900))

with open(os.path.join(OUT, 'Mauvais_format.txt'), 'w') as f:
    f.write('Fichier texte: le CRM doit le refuser (formats acceptes: PDF, JPEG, PNG, WebP).\n')
