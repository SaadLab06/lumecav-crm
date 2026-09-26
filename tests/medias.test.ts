/**
 * Pure helpers behind live capture and the preview before upload (src/lib/medias.ts,
 * wave 11, docs/wave11/medias.md). No browser: the recorder's support test is passed in.
 */
import { describe, expect, it } from 'vitest';
import {
  TAILLE_MAX_FICHIER,
  TYPES_STOCKABLES,
  choisirFormatVideo,
  dureeTexte,
  estCheminStocke,
  extensionPour,
  formatsLisibles,
  genreFichier,
  messageCamera,
  messageEnvoi,
  nomCapture,
  refusFichier,
  sourcesPour,
  tailleTexte,
  typeAccepte,
  typeDuFichier,
  typeStockable,
} from '@/lib/medias';

const f = (name: string, type = '', size = 1000) => ({ name, type, size });

describe('choisirFormatVideo', () => {
  it('prend mp4 quand le navigateur le sait (Safari, Chrome récent)', () => {
    expect(choisirFormatVideo(() => true)).toBe('video/mp4');
  });
  it('sinon webm vp9 + opus, puis webm', () => {
    expect(choisirFormatVideo((t) => t !== 'video/mp4')).toBe('video/webm;codecs=vp9,opus');
    expect(choisirFormatVideo((t) => t === 'video/webm')).toBe('video/webm');
  });
  it('null quand rien ne passe, et un test qui lève compte comme non pris en charge', () => {
    expect(choisirFormatVideo(() => false)).toBeNull();
    expect(
      choisirFormatVideo((t) => {
        if (t === 'video/mp4') throw new Error('codecs');
        return t === 'video/webm';
      }),
    ).toBe('video/webm');
  });
});

describe('nomCapture', () => {
  // Built from local components, so the expectation holds in any time zone.
  const quand = new Date(2026, 8, 26, 7, 5, 9);
  it('photo_AAAAMMJJ-HHMMSS.jpg en heure locale', () => {
    expect(nomCapture('photo', 'jpg', quand)).toBe('photo_20260926-070509.jpg');
  });
  it('video_AAAAMMJJ-HHMMSS.webm', () => {
    expect(nomCapture('video', 'webm', quand)).toBe('video_20260926-070509.webm');
  });
  it('reste un nom que cheminFichier garde tel quel', () => {
    expect(nomCapture('video', 'mp4', quand)).toMatch(/^[\w.-]+$/);
  });
});

describe('types', () => {
  it('le type nu, sans paramètres, sinon celui de l’extension', () => {
    expect(typeDuFichier(f('v.webm', 'video/webm;codecs=vp9,opus'))).toBe('video/webm');
    expect(typeDuFichier(f('IMG_0001.HEIC', ''))).toBe('image/heic');
    expect(typeDuFichier(f('clip.MOV', ''))).toBe('video/quicktime');
    expect(typeDuFichier(f('page.html', 'text/html'))).toBe('text/html');
    expect(typeDuFichier(f('sans-extension', ''))).toBe('');
  });
  it('stockable = la liste de 0714, pas plus', () => {
    expect(TYPES_STOCKABLES).toHaveLength(9);
    expect(typeStockable(f('a.pdf', 'application/pdf'))).toBe(true);
    expect(typeStockable(f('a.webm', 'video/webm;codecs=vp9'))).toBe(true);
    expect(typeStockable(f('a.gif', 'image/gif'))).toBe(false);
    expect(typeStockable(f('a.html', 'text/html'))).toBe(false);
  });
  it('extensionPour', () => {
    expect(extensionPour('video/webm;codecs=vp9,opus')).toBe('webm');
    expect(extensionPour('video/mp4;codecs=avc1')).toBe('mp4');
    expect(extensionPour('image/jpeg')).toBe('jpg');
    expect(extensionPour('video/quicktime')).toBe('mov');
  });
  it('genreFichier', () => {
    expect(genreFichier(f('a.jpg', 'image/jpeg'))).toBe('image');
    expect(genreFichier(f('a.mov', ''))).toBe('video');
    expect(genreFichier(f('a.pdf', 'application/pdf'))).toBe('autre');
  });
});

describe('accept', () => {
  it('typeAccepte lit les jokers, les types et les extensions', () => {
    expect(typeAccepte(f('a.jpg', 'image/jpeg'), 'image/*')).toBe(true);
    expect(typeAccepte(f('a.pdf', 'application/pdf'), 'image/*')).toBe(false);
    expect(typeAccepte(f('a.pdf', 'application/pdf'), 'application/pdf,image/*')).toBe(true);
    expect(typeAccepte(f('a.heic', ''), 'image/jpeg,image/png,image/webp')).toBe(false);
    expect(typeAccepte(f('a.PDF', ''), '.pdf')).toBe(true);
    expect(typeAccepte(f('a.bin', ''), undefined)).toBe(true);
  });
  it('sourcesPour : photo si les images passent, vidéo si les vidéos passent', () => {
    expect(sourcesPour('image/*')).toEqual({ photo: true, video: false });
    expect(sourcesPour('application/pdf,image/*')).toEqual({ photo: true, video: false });
    expect(sourcesPour('video/*')).toEqual({ photo: false, video: true });
    expect(sourcesPour('application/pdf')).toEqual({ photo: false, video: false });
    expect(sourcesPour(undefined)).toEqual({ photo: true, video: true });
  });
  it('formatsLisibles', () => {
    expect(formatsLisibles('image/jpeg,image/png,image/webp')).toBe('JPEG, PNG ou WebP');
    expect(formatsLisibles('application/pdf,image/*')).toBe('PDF ou photo');
    expect(formatsLisibles('video/*')).toBe('vidéo');
  });
});

describe('refusFichier', () => {
  it('rien à redire sur une photo ou une vidéo attendue', () => {
    expect(refusFichier(f('p.jpg', 'image/jpeg'), 'image/*')).toBeNull();
    expect(refusFichier(f('v.webm', 'video/webm;codecs=vp9'), 'video/*')).toBeNull();
    expect(refusFichier(f('a.pdf', 'application/pdf'), 'application/pdf,image/*')).toBeNull();
  });
  it('au-delà de 50 Mo, en français, avant tout envoi', () => {
    expect(refusFichier(f('p.jpg', 'image/jpeg', TAILLE_MAX_FICHIER), 'image/*')).toBeNull();
    expect(refusFichier(f('p.jpg', 'image/jpeg', TAILLE_MAX_FICHIER + 1), 'image/*')).toMatch(/^Fichier trop lourd .* 50 Mo au plus/);
    expect(refusFichier(f('v.mp4', 'video/mp4', 80 * 1024 * 1024), 'video/*')).toMatch(/^Vidéo trop lourde \(80 Mo\)/);
  });
  it('un type que le bucket refuse', () => {
    expect(refusFichier(f('a.gif', 'image/gif'), 'image/*')).toMatch(/^Format non pris en charge/);
  });
  it('le mauvais genre pour ce champ', () => {
    expect(refusFichier(f('p.jpg', 'image/jpeg'), 'video/*')).toBe('Ici, une vidéo est attendue.');
    expect(refusFichier(f('a.pdf', 'application/pdf'), 'image/*')).toBe('Ici, une photo est attendue.');
    expect(refusFichier(f('v.mp4', 'video/mp4'), 'application/pdf,image/*')).toBe('Ici, un PDF ou une photo est attendu.');
  });
  it('le bon genre dans un format que ce champ ne prend pas', () => {
    expect(refusFichier(f('IMG.HEIC', ''), 'image/jpeg,image/png,image/webp')).toBe(
      'Format non accepté ici : JPEG, PNG ou WebP.',
    );
  });
  it('un fichier vide', () => {
    expect(refusFichier(f('p.jpg', 'image/jpeg', 0), 'image/*')).toBe('Fichier vide');
  });
});

describe('messages', () => {
  it('messageCamera renvoie toujours vers « Importer un fichier »', () => {
    for (const nom of ['NotAllowedError', 'NotFoundError', 'NotReadableError', 'AbsenteError', undefined]) {
      expect(messageCamera(nom)).toContain('« Importer un fichier »');
    }
    expect(messageCamera('NotAllowedError')).toMatch(/^Accès à la caméra refusé/);
    expect(messageCamera('NotFoundError')).toMatch(/^Aucune caméra/);
    expect(messageCamera('SecurityError', false)).toMatch(/https/);
  });
  it('messageEnvoi traduit les réponses du stockage', () => {
    expect(messageEnvoi(Object.assign(new Error('The object exceeded the maximum allowed size'), { status: 413 }))).toBe(
      'Fichier trop lourd : 50 Mo au plus.',
    );
    expect(messageEnvoi(new Error('mime type text/html is not supported'))).toMatch(/^Format non pris en charge/);
    expect(messageEnvoi(new Error('new row violates row-level security policy'))).toMatch(/^Envoi refusé/);
    expect(messageEnvoi(new TypeError('Failed to fetch'))).toMatch(/^Envoi interrompu/);
    expect(messageEnvoi(new Error('autre chose'))).toBe('Envoi impossible : autre chose');
  });
  it('tailleTexte et dureeTexte', () => {
    expect(tailleTexte(850 * 1024)).toBe('850 Ko');
    expect(tailleTexte(12.44 * 1024 * 1024)).toBe('12,4 Mo');
    expect(dureeTexte(7_400)).toBe('00:07');
    expect(dureeTexte(272_000)).toBe('04:32');
    expect(dureeTexte(3_723_000)).toBe('1:02:03');
  });
});

describe('estCheminStocke', () => {
  it('un chemin de stockage, pas le nom simulé d’avant la vague 11', () => {
    expect(estCheminStocke('reception/REC-2026-001/video/video_20260926-101530.webm')).toBe(true);
    expect(estCheminStocke('video_REC-2026-001.mp4')).toBe(false);
    expect(estCheminStocke(null)).toBe(false);
  });
});
