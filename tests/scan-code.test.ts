/**
 * tests/scan-code.test.ts
 *
 * Wave 14, P1-12 (docs/wave14/scan.md): the scan field of screen M. Pure functions of
 * src/lib/scan.ts, no database and no browser: what a keyboard-wedge scanner or the phone
 * camera read, turned into the code sent to m_scan_local / m_scan_vide; the burst detector
 * behind the window listener; the camera gate and its detection loop (fake timers). The
 * last block reads Scan.tsx and ChampScan.tsx as text, the way tests/telephone.test.ts
 * does, for what a pure test cannot see: the field replaced the select, the listener is off
 * while a scan is written, the camera button depends on the browser's own QR reader.
 *
 * Nothing server side changed (one scan is one RPC), so tests/scan-annuler.test.ts and
 * tests/stock.test.ts cover the RPCs as before.
 */
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  FORMAT_ETIQUETTE,
  bloquerTouche,
  choisirCode,
  cibleEditable,
  lancerDetection,
  messageCameraScan,
  nettoyerCode,
  normaliserCode,
  premierQr,
  qrDetectable,
  remapAzerty,
  tamponScan,
  traiterTouche,
} from '@/lib/scan';
import type { CodeDetecte, DetecteurQr } from '@/lib/scan';

/** What a US-layout scanner types on a French AZERTY PC for each US character. */
const US_VERS_AZERTY: Record<string, string> = {
  '1': '&', '2': 'é', '3': '"', '4': "'", '5': '(', '6': '-', '7': 'è', '8': '_', '9': 'ç', '0': 'à', '-': ')',
  q: 'a', a: 'q', w: 'z', z: 'w', Q: 'A', A: 'Q', W: 'Z', Z: 'W', M: '?', m: ',',
};
function commeAzerty(code: string): string {
  return [...code].map((c) => US_VERS_AZERTY[c] ?? c).join('');
}

describe('nettoyerCode', () => {
  it('drops the CR, LF or Tab a scanner sends and the spaces around', () => {
    expect(nettoyerCode(' S-0001\r')).toBe('S-0001');
    expect(nettoyerCode('\u0000S-0001\t\n')).toBe('S-0001');
  });

  it('keeps the spaces inside a code (special bags)', () => {
    expect(nettoyerCode('AMNESIA HAZE-SM')).toBe('AMNESIA HAZE-SM');
  });
});

describe('normaliserCode (no known bag: only the printed label format corrects)', () => {
  it('reads S-0001 typed by a US scanner on an AZERTY PC', () => {
    expect(commeAzerty('S-0001')).toBe('S)ààà&');
    expect(normaliserCode('S)ààà&')).toBe('S-0001');
  });

  it('reads the CRM numbers the same way (S-1401)', () => {
    expect(normaliserCode(commeAzerty('S-1401'))).toBe('S-1401');
  });

  it('reads it with Caps Lock on (lower case letters) and with a keypad dash', () => {
    expect(normaliserCode('s)ààà&')).toBe('S-0001');
    expect(normaliserCode('S-ààà&')).toBe('S-0001');
    // Windows' Caps Lock on AZERTY types the number row's digits: only the dash is wrong.
    expect(normaliserCode('s)0001')).toBe('S-0001');
  });

  it('upper-cases a lower case label and drops the trailing CR', () => {
    expect(normaliserCode(' s-0001\r')).toBe('S-0001');
  });

  it('leaves legitimate codes untouched', () => {
    for (const code of ['S-1401', 'S-0001', '145A-3', '137C-4', 'QR-137C-4', 'AMNESIA HAZE-SM', 'WeNeed | TARMAC-SM']) {
      expect(normaliserCode(code)).toBe(code);
    }
  });

  it('never rewrites a name with an apostrophe or brackets into something else', () => {
    expect(normaliserCode("L'ORANGE (2)")).toBe("L'ORANGE (2)");
    expect(normaliserCode('sac (reste)')).toBe('sac (reste)');
  });

  it('keeps the label format strict', () => {
    expect(FORMAT_ETIQUETTE.test('S-0001')).toBe(true);
    expect(FORMAT_ETIQUETTE.test('S-14010')).toBe(true);
    expect(FORMAT_ETIQUETTE.test('S-001')).toBe(false);
    expect(FORMAT_ETIQUETTE.test('S60001')).toBe(false);
  });
});

describe('choisirCode (with the known bags)', () => {
  it('prefers a known code as typed over its remap', () => {
    expect(choisirCode('S)ààà&', new Set(['S)ààà&', 'S-0001']))).toBe('S)ààà&');
  });

  it('corrects to a known legacy qr, which the label format alone cannot', () => {
    const tape = commeAzerty('QR-137C-1');
    expect(tape).toBe('AR)&"èC)&');
    expect(choisirCode(tape, new Set(['QR-137C-1', '137C-1']))).toBe('QR-137C-1');
    // Unknown: sent as typed, so the server answers "Étiquette inconnue".
    expect(choisirCode(tape, new Set(['137C-2']))).toBe(tape);
  });

  it('remaps only text that shows AZERTY characters, even toward a known bag', () => {
    // AR-137C-1 has none: a different code typed correctly, never swapped to QR-137C-1.
    expect(choisirCode('AR-137C-1', new Set(['QR-137C-1']))).toBe('AR-137C-1');
    expect(choisirCode('ZONE-1', new Set(['WONE-1']))).toBe('ZONE-1');
  });

  it('corrects a special bag id with a space', () => {
    const tape = commeAzerty('AMNESIA HAZE-SM');
    expect(tape).toBe('Q?NESIQ HQWE)S?');
    expect(choisirCode(tape, new Set(['AMNESIA HAZE-SM']))).toBe('AMNESIA HAZE-SM');
  });

  it('upper-cases to a known bag', () => {
    expect(choisirCode('137c-4', new Set(['137C-4']))).toBe('137C-4');
    expect(choisirCode('137c-4', new Set(['137C-5']))).toBe('137c-4');
  });

  it('gives an empty string for an empty scan', () => {
    expect(choisirCode(' \r\n', new Set(['S-0001']))).toBe('');
  });

  it('remapAzerty maps the digit row and the swapped letters back', () => {
    expect(remapAzerty('&é"\'(-è_çà)')).toBe('1234567890-');
    expect(remapAzerty('aqzw')).toBe('qawz');
    expect(remapAzerty('S-ààà&', true)).toBe('S-0001');
  });
});

describe('tamponScan (a scanner typing while the focus is not in the field)', () => {
  function taper(t: ReturnType<typeof tamponScan>, texte: string, debut: number, ecart: number, fin = 'Enter') {
    let instant = debut;
    for (const c of texte) {
      expect(t.touche(c, instant)).toBeNull();
      instant += ecart;
    }
    return t.touche(fin, instant);
  }

  it('recognises a burst ending in Enter, and one ending in Tab', () => {
    expect(taper(tamponScan(), 'S-0001', 0, 5)).toBe('S-0001');
    expect(taper(tamponScan(), 'S-0001', 0, 5, 'Tab')).toBe('S-0001');
  });

  it('ignores slow typing (a person, not a scanner)', () => {
    expect(taper(tamponScan(), 'S-0001', 0, 120)).toBeNull();
    // Even when the person hits Enter right after the last key.
    const t = tamponScan();
    for (const [i, c] of [...'S-0001'].entries()) t.touche(c, i * 120);
    expect(t.touche('Enter', 5 * 120 + 10)).toBeNull();
  });

  it('ignores an Enter that comes too late after the last key', () => {
    const t = tamponScan();
    for (const [i, c] of [...'S-0001'].entries()) t.touche(c, i * 5);
    expect(t.touche('Enter', 25 + 200)).toBeNull();
  });

  it('ignores a burst shorter than three characters', () => {
    expect(taper(tamponScan(), 'ab', 0, 5)).toBeNull();
  });

  it('starts over after a slow key, and keeps the fast code that follows', () => {
    const t = tamponScan();
    t.touche('x', 0);
    expect(taper(t, 'S-0001', 500, 5)).toBe('S-0001');
  });

  it('lets Shift and Caps Lock pass inside a burst', () => {
    const t = tamponScan();
    let n = 0;
    for (const c of 'S-0001') {
      t.touche('Shift', n);
      t.touche(c, n + 1);
      n += 6;
    }
    expect(t.touche('Enter', n)).toBe('S-0001');
  });

  it('is empty again after a code, and after Backspace', () => {
    const t = tamponScan();
    expect(taper(t, 'S-0001', 0, 5)).toBe('S-0001');
    expect(t.touche('Enter', 40)).toBeNull();
    for (const [i, c] of [...'S-00'].entries()) t.touche(c, 100 + i * 5);
    t.touche('Backspace', 120);
    expect(t.touche('Enter', 122)).toBeNull();
  });
});

describe('traiterTouche and cibleEditable', () => {
  const corps = { tagName: 'BODY' };
  const bouton = { tagName: 'BUTTON' };
  const champ = { tagName: 'INPUT' };

  function envoyer(t: ReturnType<typeof tamponScan>, texte: string, cibles: unknown[], fin: unknown = corps) {
    [...texte].forEach((c, i) => traiterTouche(t, { key: c, timeStamp: i * 5, target: cibles[i % cibles.length] }));
    return traiterTouche(t, { key: 'Enter', timeStamp: texte.length * 5, target: fin });
  }

  it('takes a burst typed on the page or on a focused button', () => {
    expect(envoyer(tamponScan(), 'S-0001', [corps])).toBe('S-0001');
    expect(envoyer(tamponScan(), 'S-0001', [bouton], bouton)).toBe('S-0001');
  });

  it('leaves a burst that starts inside a focused field to that field, never its tail', () => {
    const t = tamponScan();
    expect(envoyer(t, 'S-0001', [champ, corps, corps, corps, corps, corps])).toBeNull();
    expect(envoyer(tamponScan(), 'S-0001', [champ], champ)).toBeNull();
    // The next scan, after a pause, on the page: taken.
    [...'S-0002'].forEach((c, i) => traiterTouche(t, { key: c, timeStamp: 1000 + i * 5, target: corps }));
    expect(traiterTouche(t, { key: 'Enter', timeStamp: 1030, target: corps })).toBe('S-0002');
  });

  it('drops the burst on a Ctrl shortcut and skips Alt keypad digits', () => {
    const t = tamponScan();
    traiterTouche(t, { key: 'S', timeStamp: 0, target: corps });
    traiterTouche(t, { key: 'c', timeStamp: 2, target: corps, ctrlKey: true });
    expect(traiterTouche(t, { key: 'Enter', timeStamp: 4, target: corps })).toBeNull();

    const u = tamponScan();
    [...'S-0001'].forEach((c, i) => {
      traiterTouche(u, { key: c, timeStamp: i * 6, target: corps });
      traiterTouche(u, { key: '5', timeStamp: i * 6 + 1, target: corps, altKey: true });
    });
    expect(traiterTouche(u, { key: 'Enter', timeStamp: 36, target: corps })).toBe('S-0001');
  });

  it('keeps an AltGr character inside a burst (| in a special bag qr on AZERTY), never only its tail', () => {
    // 0728 deposer_special: qr = 'QR-' || ref || '-SM', and seven refs carry "WeNeed | ".
    const code = 'QR-WeNeed | TARMAC-SM';
    const t = tamponScan();
    let n = 0;
    for (const c of code) {
      if (c === '|') {
        // Windows: AltGr arrives as Control then AltGraph, and the key itself with Ctrl and Alt.
        expect(traiterTouche(t, { key: 'Control', timeStamp: n, target: corps, ctrlKey: true })).toBeNull();
        expect(traiterTouche(t, { key: 'AltGraph', timeStamp: n + 1, target: corps, ctrlKey: true, altKey: true })).toBeNull();
        expect(traiterTouche(t, { key: '|', timeStamp: n + 2, target: corps, ctrlKey: true, altKey: true })).toBeNull();
      } else {
        expect(traiterTouche(t, { key: c, timeStamp: n, target: corps })).toBeNull();
      }
      n += 5;
    }
    expect(traiterTouche(t, { key: 'Enter', timeStamp: n, target: corps })).toBe(code);
  });

  it('drops the whole burst on a real Ctrl shortcut, never sends its tail as a shorter code', () => {
    const t = tamponScan();
    let n = 0;
    for (const c of 'S-0') traiterTouche(t, { key: c, timeStamp: (n += 5), target: corps });
    traiterTouche(t, { key: 'v', timeStamp: (n += 5), target: corps, ctrlKey: true });
    for (const c of '0001') traiterTouche(t, { key: c, timeStamp: (n += 5), target: corps });
    expect(traiterTouche(t, { key: 'Enter', timeStamp: (n += 5), target: corps })).toBeNull();
    // The next scan, after a pause, is taken whole.
    n += 500;
    for (const c of 'S-0002') traiterTouche(t, { key: c, timeStamp: (n += 5), target: corps });
    expect(traiterTouche(t, { key: 'Enter', timeStamp: (n += 5), target: corps })).toBe('S-0002');
  });

  it('knows which elements take typed text', () => {
    expect(cibleEditable({ tagName: 'INPUT' })).toBe(true);
    expect(cibleEditable({ tagName: 'textarea' })).toBe(true);
    expect(cibleEditable({ tagName: 'SELECT' })).toBe(true);
    expect(cibleEditable({ tagName: 'DIV', isContentEditable: true })).toBe(true);
    expect(cibleEditable({ tagName: 'BUTTON' })).toBe(false);
    expect(cibleEditable({ tagName: 'BODY', isContentEditable: false })).toBe(false);
    expect(cibleEditable(null)).toBe(false);
  });
});

describe('bloquerTouche (what the window listener cancels)', () => {
  const bouton = { tagName: 'BUTTON' };
  const champ = { tagName: 'INPUT' };

  /** Feeds a burst to the buffer the way the listener does; returns the keys it cancels. */
  function annulees(t: ReturnType<typeof tamponScan>, touches: string[], cible: unknown, debut = 0) {
    const sortie: string[] = [];
    touches.forEach((key, i) => {
      const e = { key, timeStamp: debut + i * 5, target: cible };
      if (bloquerTouche(t, e)) sortie.push(key);
      traiterTouche(t, e);
    });
    return sortie;
  }

  it('cancels a space inside a burst and its closing Enter on a focused button (Non writes at once)', () => {
    expect(annulees(tamponScan(), [...'AMNESIA HAZE-SM', 'Enter'], bouton)).toEqual([' ', 'Enter']);
    expect(annulees(tamponScan(), [...'S-0001', 'Tab'], bouton)).toEqual(['Tab']);
  });

  it('cancels the Enter of a burst dropped after a shortcut', () => {
    const t = tamponScan();
    annulees(t, [...'S-0'], bouton);
    traiterTouche(t, { key: 'v', timeStamp: 15, target: bouton, ctrlKey: true });
    expect(annulees(t, [...'001', 'Enter'], bouton, 20)).toEqual(['Enter']);
  });

  it('never holds back a key a person presses on a button, nor anything typed in a field', () => {
    const t = tamponScan();
    expect(bloquerTouche(t, { key: ' ', timeStamp: 1000, target: bouton })).toBe(false);
    expect(bloquerTouche(t, { key: 'Enter', timeStamp: 1000, target: bouton })).toBe(false);
    // A letter, then Space a human beat later: the button still works.
    traiterTouche(t, { key: 'a', timeStamp: 2000, target: bouton });
    expect(bloquerTouche(t, { key: ' ', timeStamp: 2200, target: bouton })).toBe(false);
    // In a field the field handles its own keys.
    expect(annulees(tamponScan(), [...'AMNESIA HAZE-SM', 'Enter'], champ)).toEqual([]);
  });
});

describe('qrDetectable (the camera button renders only where it is true)', () => {
  const camera = { mediaDevices: { getUserMedia: () => Promise.resolve() } };
  function detecteur(formats: string[] | (() => Promise<string[]>)) {
    const C = function () {} as unknown as { getSupportedFormats?: () => Promise<string[]> };
    C.getSupportedFormats = typeof formats === 'function' ? formats : () => Promise.resolve(formats);
    return C;
  }

  it('is true on a secure page with a camera and a native reader that lists qr_code', async () => {
    expect(await qrDetectable({ isSecureContext: true, navigator: camera, BarcodeDetector: detecteur(['ean_13', 'qr_code']) })).toBe(true);
  });

  it('is false without BarcodeDetector (Chrome on Windows, Safari on iPhone)', async () => {
    expect(await qrDetectable({ isSecureContext: true, navigator: camera })).toBe(false);
  });

  it('is false when qr_code is not among the supported formats', async () => {
    expect(await qrDetectable({ isSecureContext: true, navigator: camera, BarcodeDetector: detecteur(['ean_13']) })).toBe(false);
  });

  it('is false on an insecure page, without a camera API, or when the format list fails', async () => {
    const lecteur = detecteur(['qr_code']);
    expect(await qrDetectable({ isSecureContext: false, navigator: camera, BarcodeDetector: lecteur })).toBe(false);
    expect(await qrDetectable({ isSecureContext: true, navigator: {}, BarcodeDetector: lecteur })).toBe(false);
    expect(
      await qrDetectable({ isSecureContext: true, navigator: camera, BarcodeDetector: detecteur(() => Promise.reject(new Error('x'))) }),
    ).toBe(false);
  });

  it('is false in this Node test run itself (no window)', async () => {
    expect(await qrDetectable()).toBe(false);
  });
});

describe('premierQr', () => {
  it('takes the first QR code with a value, not another barcode', () => {
    const codes: CodeDetecte[] = [
      { format: 'ean_13', rawValue: '3760000000000' },
      { format: 'qr_code', rawValue: '' },
      { format: 'qr_code', rawValue: 'S-0001' },
      { format: 'qr_code', rawValue: 'S-0002' },
    ];
    expect(premierQr(codes)).toBe('S-0001');
    expect(premierQr([{ format: 'ean_13', rawValue: '1' }])).toBeNull();
  });
});

describe('lancerDetection (the camera loop)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /** A detector whose answers the test releases one by one. */
  function detecteurManuel() {
    const attentes: ((codes: CodeDetecte[]) => void)[] = [];
    const d: DetecteurQr = {
      detect: vi.fn(() => new Promise<CodeDetecte[]>((ok) => attentes.push(ok))),
    };
    return { d, repondre: (codes: CodeDetecte[]) => attentes.shift()?.(codes) };
  }

  it('reads every 200 ms, one detection at a time, and stops at the first QR', async () => {
    vi.useFakeTimers();
    const { d, repondre } = detecteurManuel();
    const onCode = vi.fn();
    lancerDetection(d, 'video', onCode);

    await vi.advanceTimersByTimeAsync(199);
    expect(d.detect).toHaveBeenCalledTimes(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(d.detect).toHaveBeenCalledTimes(1);
    // Still waiting for the first answer: no second call however long it takes.
    await vi.advanceTimersByTimeAsync(1000);
    expect(d.detect).toHaveBeenCalledTimes(1);

    repondre([]);
    await vi.advanceTimersByTimeAsync(200);
    expect(d.detect).toHaveBeenCalledTimes(2);

    repondre([{ format: 'qr_code', rawValue: 'S-0042' }]);
    await vi.advanceTimersByTimeAsync(0);
    expect(onCode).toHaveBeenCalledTimes(1);
    expect(onCode).toHaveBeenCalledWith('S-0042');
    await vi.advanceTimersByTimeAsync(2000);
    expect(d.detect).toHaveBeenCalledTimes(2);
  });

  it('calls nothing after stop, even when a detection answers late', async () => {
    vi.useFakeTimers();
    const { d, repondre } = detecteurManuel();
    const onCode = vi.fn();
    const arreter = lancerDetection(d, 'video', onCode);
    await vi.advanceTimersByTimeAsync(200);
    arreter();
    repondre([{ format: 'qr_code', rawValue: 'S-0042' }]);
    await vi.advanceTimersByTimeAsync(2000);
    expect(onCode).not.toHaveBeenCalled();
    expect(d.detect).toHaveBeenCalledTimes(1);
  });

  it('waits for a video frame, and keeps going after a frame the detector rejects', async () => {
    vi.useFakeTimers();
    let pret = false;
    let appels = 0;
    const d: DetecteurQr = {
      detect: vi.fn(() => {
        appels += 1;
        return appels === 1 ? Promise.reject(new Error('frame')) : Promise.resolve([{ format: 'qr_code', rawValue: 'S-0007' }]);
      }),
    };
    const onCode = vi.fn();
    lancerDetection(d, 'video', onCode, { pret: () => pret });
    await vi.advanceTimersByTimeAsync(1000);
    expect(d.detect).not.toHaveBeenCalled();
    pret = true;
    await vi.advanceTimersByTimeAsync(400);
    expect(onCode).toHaveBeenCalledWith('S-0007');
  });
});

describe('messageCameraScan', () => {
  it('says why and falls back on the ID or the handheld scanner, in the tu of screen M', () => {
    expect(messageCameraScan('NotAllowedError')).toMatch(/refusé\. Autorise .*tape l'ID ou utilise le lecteur/);
    expect(messageCameraScan('NotFoundError')).toMatch(/Aucune caméra/);
    expect(messageCameraScan('NotReadableError')).toMatch(/Ferme-la/);
    expect(messageCameraScan(undefined, false)).toMatch(/https/);
    expect(messageCameraScan('Bizarre')).toBe("Caméra indisponible : tape l'ID ou utilise le lecteur.");
  });
});

/* ---------- the screen and the field, read as text ---------- */

const scanTsx = readFileSync(new URL('../src/screens/stock/Scan.tsx', import.meta.url), 'utf8');
const champTsx = readFileSync(new URL('../src/components/ChampScan.tsx', import.meta.url), 'utf8');

describe('Scan.tsx uses the scan field', () => {
  it('imports ChampScan directly and renders it for both modes, with no select', () => {
    expect(scanTsx).toContain("import { ChampScan, IgnorerScans } from '@/components/ChampScan';");
    expect(scanTsx.match(/<ChampScan\b/g)?.length).toBe(2);
    expect(scanTsx).not.toMatch(/<select\b/);
    expect(scanTsx).not.toContain('SelecteurCandidats');
  });

  it('resolves every scan with choisirCode against every bag, special ones included', () => {
    expect(scanTsx).toMatch(/const code = choisirCode\(lu, connus\);/);
    expect(scanTsx).toMatch(/useSachetsCandidats\('vide', null\)/);
    expect(scanTsx).toMatch(/useSachetsSpeciaux\(\)/);
    // The bag's id, not the qr that was read, goes to the RPC and the follow-up calls.
    expect(scanTsx).toMatch(/const id = sachet\?\.id \?\? code;/);
  });

  it('keeps the double-submit guard and the busy flag', () => {
    expect(scanTsx).toMatch(/if \(!code \|\| scanEnVol\.current \|\| scanEnCours\) return;/);
    expect(scanTsx.match(/occupe=\{scanEnCours\}/g)?.length).toBe(2);
  });

  it('unmounts the field while the Oui / Non question is open', () => {
    expect(scanTsx).toMatch(/\{question \? \(\s*<div className="wait">[^<]*<\/div>\s*\) : \(\s*<ChampScan\b/);
  });

  it('swallows a scan while the question is open, so its Enter cannot press Oui or Non', () => {
    expect(scanTsx).toContain("import { ChampScan, IgnorerScans } from '@/components/ChampScan';");
    expect(scanTsx.match(/<IgnorerScans\b/g)?.length).toBe(1);
    const bloc = scanTsx.indexOf("{question && mode === 'vide' ? (");
    const garde = scanTsx.indexOf('<IgnorerScans');
    expect(bloc).toBeGreaterThan(-1);
    expect(garde).toBeGreaterThan(bloc);
    expect(garde).toBeLessThan(scanTsx.indexOf('Définir la small et la trim ?'));
  });
});

describe('ChampScan.tsx', () => {
  it('is a scanner-friendly text field that submits on Enter or Tab', () => {
    for (const attribut of ['autoComplete="off"', 'spellCheck={false}', 'autoCapitalize="characters"', 'enterKeyHint="go"']) {
      expect(champTsx).toContain(attribut);
    }
    expect(champTsx).toMatch(/\(e\.key === 'Enter' \|\| e\.key === 'Tab'\) && rempli/);
  });

  it('keeps listening while a scan is written, and then swallows a new burst with a toast', () => {
    // Off while busy, a burst's Enter would press the focused button; sent, it would race.
    expect(champTsx).toMatch(/useRafaleScan\(true, \(code\) => \{\s*if \(occupe\) \{\s*scanIgnore\(code\);\s*return;\s*\}\s*setCamera\(false\);\s*onCodeRef\.current\(code\);/);
    expect(champTsx).toMatch(/useEffect\(\(\) => \{\s*if \(!actif\) return;\s*const tampon = tamponScan\(\);/);
    expect(champTsx).toContain("window.addEventListener('keydown', ecouter, true);");
    expect(champTsx).toContain("return () => window.removeEventListener('keydown', ecouter, true);");
  });

  it('empties the field on a scan that comes while busy, never glues it to the next code', () => {
    expect(champTsx).toMatch(
      /function envoyer\(texte: string\) \{\s*const code = nettoyerCode\(texte\);\s*if \(!code\) return;\s*setValeur\(''\);\s*if \(occupe\) \{\s*scanIgnore\(code\);\s*return;\s*\}\s*onCodeRef\.current\(code\);\s*\}/,
    );
    expect(champTsx).toContain("toast(`Scan de ${code} ignoré : le scan précédent s'enregistre, rescanne-le`);");
  });

  it('cancels a burst key before it can press the focused button, asked before the key is fed', () => {
    expect(champTsx).toMatch(
      /const bloquer = bloquerTouche\(tampon, e\);\s*const code = nettoyerCode\(traiterTouche\(tampon, e\) \?\? ''\);\s*if \(bloquer \|\| code\) e\.preventDefault\(\);\s*if \(code\) rappelRef\.current\(code\);/,
    );
  });

  it('says tu to LUMECAV, as screen M of the stock mockup does', () => {
    expect(champTsx).toContain("'Scanne ou tape un ID'");
    expect(champTsx).toContain('Vise le QR du sachet : il est lu tout seul.');
    const scanTs = readFileSync(new URL('../src/lib/scan.ts', import.meta.url), 'utf8');
    for (const texte of [champTsx, scanTs]) expect(texte).not.toMatch(/\b(Scannez|Visez|tapez|utilisez|Autorisez|Fermez)\b/);
  });

  it('IgnorerScans only swallows: it never sends a code', () => {
    const bloc = champTsx.slice(champTsx.indexOf('export function IgnorerScans'));
    expect(bloc).toMatch(/^export function IgnorerScans[^\n]*\) \{\s*useRafaleScan\(true, onIgnore\);\s*return null;\s*\}/);
  });

  it('takes the focus on a desktop only', () => {
    expect(champTsx).toContain("window.matchMedia('(pointer: fine)').matches");
    expect(champTsx).not.toMatch(/\bautoFocus\b/);
  });

  it('shows the camera button only where the browser reads QR codes, and stops every track', () => {
    expect(champTsx).toMatch(/\{detectable \? \(\s*<Btn/);
    expect(champTsx).toContain('setDetectable(ok)');
    expect(champTsx).toContain('getTracks().forEach((t) => t.stop())');
    expect(champTsx).toContain("facingMode: { ideal: 'environment' }");
    // No QR library: the browser's own reader only.
    expect(champTsx).not.toMatch(/from '(jsqr|html5-qrcode|@zxing[^']*|qr-scanner)'/);
  });

  it('the Sac entamé label field of screen L reads a scanned label the same way (wave 14)', () => {
    // A US-layout scanner typed "S)&'(à" for S-1450; Stock.tsx stored it as typed before.
    const stockTsx = readFileSync(new URL('../src/screens/stock/Stock.tsx', import.meta.url), 'utf8');
    const bloc = stockTsx.slice(stockTsx.indexOf('async function enregistrerEntame()'));
    expect(bloc).toMatch(/^async function enregistrerEntame\(\) \{\s*const poids = Number\(entame\.poids\);[^]*?const sachetId = normaliserCode\(entame\.id\);/);
    expect(bloc.slice(0, bloc.indexOf('\n  }\n'))).not.toContain('entame.id.trim()');
    expect(stockTsx).toMatch(/placeholder="étiquette du sachet"\s*autoComplete="off"\s*spellCheck=\{false\}\s*autoCapitalize="characters"/);
    expect(normaliserCode("S)&'(à")).toBe('S-1450');
  });
});
