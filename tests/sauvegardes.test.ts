/**
 * tests/sauvegardes.test.ts
 *
 * P1-8 (wave 14, docs/wave14/ops.md): backups that can be restored, files with their types,
 * a laptop copy with no window, and a weekly restore drill.
 *
 * 1. The scripts read as text: deploy/backup/lumecav-backup.sh, lumecav-exercice.sh,
 *    pull-backups.ps1, setup-laptop.ps1, deploy/nettoyage-test.sh, deploy/remote-install.sh.
 *    Plus `bash -n` on every shell script, in the local database container.
 * 2. pull-backups.ps1's pure functions (what to fetch, what to prune), dot-sourced into
 *    Windows PowerShell 5.1 (skipped off Windows).
 * 3. lumecav-backup.sh run for real in a throwaway container of the local database image
 *    (bash, GNU tar, gpg, python3): a test key, a fake storage volume with xattrs, a fake
 *    `docker` for pg_dump. Incremental mirror, bin, xattrs and sha256 after a decrypt, the
 *    fallback without a key, and the watchdog reading the result.
 * 4. lumecav-exercice.sh --controle-fichiers on fixed lists: missing file, untyped file, file
 *    out of the mirror, file newer than the backup, orphan.
 * 5. Opt-in (LUMECAV_TEST_EXERCICE=1, a few minutes): the whole drill against the local
 *    stack, once as is (PASS) and once with one row deleted inside the throwaway container
 *    (FAIL). The shared database is only read.
 * Every container here is `docker run --rm --network none`; nothing touches the shared stack.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const lire = (chemin: string) => readFileSync(new URL('../' + chemin, import.meta.url), 'utf8');
const SAUVEGARDE = lire('deploy/backup/lumecav-backup.sh');
const EXERCICE = lire('deploy/backup/lumecav-exercice.sh');
const VEILLE = lire('deploy/veille/lumecav-veille.sh');
const TIRAGE = lire('deploy/backup/pull-backups.ps1');
const INSTALLATION_PORTABLE = lire('deploy/backup/setup-laptop.ps1');
const NETTOYAGE = lire('deploy/nettoyage-test.sh');
const REMOTE = lire('deploy/remote-install.sh');
const RESTAURER = lire('deploy/backup/restore.md');

const IMAGE = execFileSync('docker', ['inspect', '-f', '{{.Config.Image}}', 'supabase_db_Lumecav'], {
  input: '',
  encoding: 'utf8',
}).trim();

/** Runs a bash script in a throwaway container of the database image, offline. */
function conteneur(script: string): string {
  return execFileSync('docker', ['run', '--rm', '-i', '--network', 'none', '--entrypoint', 'bash', IMAGE, '-s'], {
    // The watchdog's own exit code (2 on an alert) is asserted through its output instead.
    input: script + '\nexit 0\n',
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  } as { input: string; encoding: 'utf8' });
}
// @types/node is not installed (tests/node-shim.d.ts): process is read through globalThis.
const PROCESS = (globalThis as { process?: { env?: Record<string, string | undefined>; platform?: string } }).process;
/** A temporary folder, through bash (Git Bash on this machine). */
const dossierTemporaire = () => execFileSync('bash', ['-c', 'mktemp -d'], { input: '', encoding: 'utf8' }).trim();
const supprimer = (dossier: string) =>
  execFileSync('bash', ['-c', 'rm -rf -- "$1"', '_', dossier], { input: '', encoding: 'utf8' });
/** A file written inside the container script by a quoted heredoc. */
const fichier = (chemin: string, contenu: string, fin = 'FIN_FICHIER') => `cat > ${chemin} <<'${fin}'\n${contenu}\n${fin}\n`;

// ------------------------------------------------------------------------ 1. text

describe('lumecav-backup.sh (texte)', () => {
  it('archive chaque fichier avec ses attributs étendus (types de contenu)', () => {
    expect(SAUVEGARDE).toContain("tar --xattrs --xattrs-include='user.*' --format=posix");
  });

  it("n'écrit plus d'archive complète du volume chaque nuit", () => {
    // The old name only appears in the retention that ages out the last ones.
    const lignes = SAUVEGARDE.split('\n').filter((l) => l.includes('storage.tar.gpg') && !l.trim().startsWith('#'));
    expect(lignes).toEqual([`  find "$DIR" -maxdepth 1 -name '*-storage.tar.gpg' -mtime +14 -delete 2>/dev/null`]);
  });

  it('garde la corbeille 30 jours, saute multiparts, écrit un manifeste chiffré', () => {
    expect(SAUVEGARDE).toContain('CORBEILLE_JOURS=${LUMECAV_CORBEILLE_JOURS:-30}');
    expect(SAUVEGARDE).toContain('-type d -name multiparts -prune');
    expect(SAUVEGARDE).toContain('$DATE-stockage.manifeste.gpg');
    expect(SAUVEGARDE).toMatch(/^set -uo pipefail$/m);
  });
});

describe('lumecav-exercice.sh (texte)', () => {
  it('restaure dans un conteneur jetable, sans réseau, supprimé quoi qu il arrive', () => {
    expect(EXERCICE).toContain('--network none');
    expect(EXERCICE).toContain('docker rm -f -v "$NOM"');
    expect(EXERCICE).toMatch(/trap nettoyer EXIT/);
    expect(EXERCICE).toContain('cron.launch_active_jobs=off');
  });

  it('ne fait que lire la production, dans un seul instantané', () => {
    expect(EXERCICE).toContain('begin isolation level repeatable read, read only;');
    expect(EXERCICE).toContain('pg_export_snapshot()');
    expect(EXERCICE).toContain('pg_dump -U postgres -Fc --snapshot="$SNAPSHOT"');
    // pg_restore and psql writes only ever target the throwaway container.
    for (const l of EXERCICE.split('\n').filter((x) => /pg_restore|APRES" \|/.test(x) && !x.trim().startsWith('#'))) {
      expect(l).not.toContain('"$DB"');
    }
    expect(EXERCICE).not.toMatch(/docker exec[^\n]*"\$DB"[^\n]*(pg_restore|--clean)/);
  });

  it('écrit PASS ou FAIL en première ligne, le résumé en deuxième', () => {
    expect(EXERCICE).toMatch(/echo "\$verdict"\n\s*echo "\$resume"/);
  });

  it("liste les fichiers sur l'hôte d'abord, l'image seulement si elle a python3, sinon un échec clair", () => {
    const lister = EXERCICE.slice(EXERCICE.indexOf('  lister() {'), EXERCICE.indexOf('  if ! lister; then'));
    const hote = lister.indexOf('python3 -c "$LISTER" "$HOTE"');
    const image = lister.indexOf("--entrypoint sh \"$IMAGE\" -c 'command -v python3'");
    expect(hote).toBeGreaterThan(0);
    expect(image).toBeGreaterThan(hote);
    expect(lister).toContain('python3 introuvable');
    // The host folder comes from the storage container's own mount, as in lumecav-backup.sh.
    expect(EXERCICE).toContain('{{range .Mounts}}{{if eq .Destination \\"$RACINE\\"}}{{.Source}}{{end}}{{end}}');
  });
});

describe('pull-backups.ps1 et setup-laptop.ps1 (texte)', () => {
  it('liste par ssh, puis ne rapatrie que le nécessaire par sftp -b', () => {
    expect(TIRAGE).toContain("-printf '%P\\t%s\\t%T@\\n'");
    expect(TIRAGE).toContain("'-b', $lotFichier");
    expect(TIRAGE).toContain("Format-Sftp 'get -p'");
    expect(TIRAGE).not.toMatch(/&\s*scp\b|'scp'/);
    expect(TIRAGE).toContain("-path '$RemoteDir/stockage/.corbeille'");
    expect(TIRAGE).toContain("Format-Sftp 'put' @($recu, \"$RemoteDir/RAPATRIEMENT.txt\")");
    // The listing names what is copied: encrypted files and status files, never a plain dump.
    const listing = TIRAGE.slice(TIRAGE.indexOf('$liste = '), TIRAGE.indexOf("-printf '%P"));
    expect(listing).toContain("-name '*.gpg'");
    expect(listing).not.toMatch(/sql|\.gz'/);
  });

  it('la tâche tourne en arrière-plan : S4U et fenêtre cachée', () => {
    expect(INSTALLATION_PORTABLE).toContain('New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType S4U -RunLevel Highest');
    expect(INSTALLATION_PORTABLE).toContain('-WindowStyle Hidden');
    expect(INSTALLATION_PORTABLE).toContain('-Principal  $principal');
    expect(INSTALLATION_PORTABLE).toContain("New-ScheduledTaskTrigger -Daily -At '06:00'");
    expect(INSTALLATION_PORTABLE).toContain('New-ScheduledTaskTrigger -AtLogOn');
    expect(INSTALLATION_PORTABLE).toContain('-StartWhenAvailable');
  });
});

describe('nettoyage-test.sh et remote-install.sh (texte)', () => {
  it('le nettoyage archive les fichiers lui-même, xattrs compris, et exige un miroir réussi', () => {
    expect(NETTOYAGE).toContain("tar --xattrs --xattrs-include='user.*' --format=posix --exclude=multiparts");
    expect(NETTOYAGE).toContain("grep -qs '^stockage=ok' \"$DIR/DERNIERE-SAUVEGARDE.txt\"");
    expect(NETTOYAGE).not.toContain('$jour-storage.tar.gpg');
    // Not a name the watchdog could take for an old nightly archive.
    expect(NETTOYAGE).not.toMatch(/avant-nettoyage-[^\s"]*-storage\.tar\.gpg/);
  });

  it('remote-install installe les scripts du dépôt et leurs trois crons', () => {
    expect(REMOTE).not.toContain("<<'BACKUP'");
    expect(REMOTE).toContain('installer deploy/backup/lumecav-backup.sh lumecav-backup.sh');
    expect(REMOTE).toContain('installer deploy/backup/lumecav-exercice.sh lumecav-exercice.sh');
    expect(REMOTE).toContain('installer deploy/veille/lumecav-veille.sh lumecav-veille.sh');
    expect(REMOTE).toContain('30 3 * * * root /opt/lumecav/bin/lumecav-backup.sh');
    expect(REMOTE).toContain('15 5 * * 0 root /opt/lumecav/bin/lumecav-exercice.sh');
    expect(REMOTE).toContain('7-59/10 * * * * root /opt/lumecav/bin/lumecav-veille.sh');
    // The watchdog settings survive a deploy: created once, then only LUMECAV_HOST changes.
    expect(REMOTE).toContain('[ -f "$VEILLE_ENV" ] || install -m 600');
    expect(REMOTE).toContain('sed -i "s|^LUMECAV_HOST=.*|LUMECAV_HOST=$LUMECAV_HOST|" "$VEILLE_ENV"');
  });

  it("restore.md décrit le miroir, l'exercice et la phrase secrète", () => {
    expect(RESTAURER).toContain("tar --xattrs --xattrs-include='user.*'");
    expect(RESTAURER).toContain('stockage.manifeste.gpg');
    expect(RESTAURER).toContain('lumecav-exercice.sh');
    expect(RESTAURER).toContain('gpg --passwd lumecav-backup@local');
  });

  it("restore.md remet n8n où n8n le lit : le volume nommé et le .env de compose", () => {
    // backup.sh archives the n8n_n8n_data volume as data/ and /opt/lumecav/n8n/.env as
    // cfg/.env; a tar -x into /opt/lumecav/n8n restores neither.
    expect(RESTAURER).not.toMatch(/tar -xzf - -C \/opt\/lumecav\/n8n"/);
    expect(RESTAURER).toContain('-v n8n_n8n_data:/data');
    expect(RESTAURER).toContain("cp -a /src/data/. /data/ && chown -R 1000:1000 /data");
    expect(RESTAURER).toContain('install -m 600 /root/n8n-restore/cfg/.env /opt/lumecav/n8n/.env');
    // The same names as the n8n side: the archive's members and the compose volume.
    const sauvegardeN8n = lire('deploy/n8n/backup.sh');
    expect(sauvegardeN8n).toContain('-v n8n_n8n_data:/data:ro -v /opt/lumecav/n8n:/cfg:ro');
    expect(sauvegardeN8n).toContain('tar czf - -C / data cfg/.env');
  });
});

describe('remote-install.sh : les fonctions edge (exécuté)', () => {
  it('copie chaque dossier de fonction sauf parcours, ses .ts sans les tests', { timeout: 60_000 }, () => {
    const debut = REMOTE.indexOf('for d in "$REL"/supabase/functions/*/; do');
    const fin = REMOTE.indexOf('\ndone\n', debut);
    expect(debut).toBeGreaterThan(0);
    const boucle = REMOTE.slice(debut, fin + '\ndone\n'.length);
    const sortie = conteneur(`set -u
REL=/tmp/rel SB=/tmp/sb F=/tmp/rel/supabase/functions
log() { echo "LOG $*"; }
mkdir -p $F/parcours $F/lire-document $F/comptes $F/sans-index $SB/volumes/functions/comptes
echo p > $F/parcours/index.ts
echo l > $F/lire-document/index.ts
echo c > $F/comptes/index.ts; echo cl > $F/comptes/logique.ts; echo t > $F/comptes/logique.test.ts
echo x > $F/sans-index/README.md
echo vieux > $SB/volumes/functions/comptes/ancien.ts
${boucle}
echo "COPIES=$(cd $SB/volumes/functions && find . -type f | sort | paste -sd,)"
`);
    expect(sortie).toMatch(/^COPIES=\.\/comptes\/index\.ts,\.\/comptes\/logique\.ts,\.\/lire-document\/index\.ts$/m);
    expect(sortie).toContain('LOG Installing the comptes edge function');
  });
});

describe('les scripts', () => {
  const tous: Array<[string, string]> = [
    ['lumecav-backup.sh', SAUVEGARDE],
    ['lumecav-exercice.sh', EXERCICE],
    ['lumecav-veille.sh', VEILLE],
    ['nettoyage-test.sh', NETTOYAGE],
    ['remote-install.sh', REMOTE],
    ['pull-backups.ps1', TIRAGE],
    ['setup-laptop.ps1', INSTALLATION_PORTABLE],
    ['restore.md', RESTAURER],
  ];
  it.each(tous)("%s n'a pas de tiret cadratin", (_nom, texte) => {
    expect(texte.includes('\u2014')).toBe(false);
  });

  it.each(tous.filter(([n]) => n.endsWith('.sh')))('%s est du bash valide', (_nom, texte) => {
    const sortie = execFileSync('docker', ['exec', '-i', 'supabase_db_Lumecav', 'bash', '-n'], {
      input: texte,
      encoding: 'utf8',
    });
    expect(sortie).toBe('');
  });
});

// ------------------------------------------------------- 2. pull-backups.ps1 logic

describe.skipIf(PROCESS?.platform !== 'win32')('pull-backups.ps1 : ce qui est rapatrié, ce qui est purgé', () => {
  it('ne rapatrie que le manquant ou le plus récent, purge par la date du nom', { timeout: 60_000 }, () => {
    const dossier = dossierTemporaire();
    const essai = dossier + '/essai.ps1';
    const script = new URL('../deploy/backup/pull-backups.ps1', import.meta.url);
    const code = [
      `. '${decodeURIComponent(script.pathname).replace(/^\//, '')}'`,
      "$jour = [datetime]'2026-09-28'",
      '$d = @(ConvertFrom-Listing @(',
      "  \"2026-09-27.dump.gpg`t1000`t1790000000.5\",",
      "  \"stockage/stub/stub/fichiers/a/v1.tar.gpg`t50`t1790000000\",",
      "  \"../evil`t1`t1\", \"/etc/passwd`t1`t1\", \"C:/x`t1`t1\",",
      "  \"2026-06-01.dump.gpg`t9`t1\",",
      "  \"exercice-2026-09-27.txt`t20`t1790000100.9\",",
      "  \"stockage/facture-2026-01-01.pdf/v1.tar.gpg`t7`t1\",",
      "  \"pas un listing\"))",
      "'PARSED=' + (($d | % { $_.Chemin }) -join ',')",
      "$locaux = @{ 'stockage/stub/stub/fichiers/a/v1.tar.gpg' = @{ Taille = 50; Mtime = 1790000000 }; 'exercice-2026-09-27.txt' = @{ Taille = 20; Mtime = 1790000000 } }",
      "'AFAIRE=' + ((@(Get-AFaire $d $locaux $jour 60) | % { $_.Chemin }) -join ',')",
      "$p = Get-APurger @('2026-06-01.dump.gpg', '2026-09-01.dump.gpg', 'stockage/x.tar.gpg', 'stockage/y.tar.gpg', 'stockage/z.tar.gpg', 'ETAT-VEILLE.txt') @('stockage/y.tar.gpg') @{ 'stockage/x.tar.gpg' = '2026-07-01'; 'stockage/y.tar.gpg' = '2026-07-01' } $jour 60",
      "'PURGER=' + ($p.Purger -join ',')",
      "'ETAT=' + (($p.Etat.GetEnumerator() | Sort-Object Name | % { $_.Name + ':' + $_.Value }) -join ',')",
      "'SFTP=' + (Format-Sftp 'get -p' @('/var/backups/lumecav/a b.gpg', 'C:\\Users\\x\\a.gpg'))",
      // Arrival: an encrypted file needs its listed size; a status file rewritten on the VPS
      // since the listing (bigger, newer) still counts; an older or absent one does not.
      "$etatV = [pscustomobject]@{ Chemin = 'ETAT-VEILLE.txt'; Taille = 500; Mtime = 1000 }",
      "$dump = [pscustomobject]@{ Chemin = '2026-09-27.dump.gpg'; Taille = 500; Mtime = 1000 }",
      "'ARRIVE=' + ((@((Test-Arrive $etatV @{ Taille = 520; Mtime = 1600 }), (Test-Arrive $etatV @{ Taille = 500; Mtime = 400 }), (Test-Arrive $etatV $null), (Test-Arrive $dump @{ Taille = 500; Mtime = 1000 }), (Test-Arrive $dump @{ Taille = 480; Mtime = 1600 }))) -join ',')",
      // MAX_PATH: a 200-character file name maps to a short, stable local name.
      "$racine = 'C:\\Users\\LENOVO\\LumecavBackups'",
      "$long = 'stockage/stub/stub/fichiers/commande/0b8f0c1e-1a2b-4c3d-9e4f-000000000001/devis/' + ('n' * 200) + '.pdf/3f1c2b7e-1a2b-4c3d-9e4f-000000000009.tar.gpg'",
      "$l1 = Get-CheminLocal $racine $long; $l2 = Get-CheminLocal $racine $long",
      "'LONG=' + $l1 + ' ' + ($l1 -eq $l2) + ' ' + ((Join-Path $racine $l1).Length -lt 260)",
      "'COURT=' + (Get-CheminLocal $racine 'stockage/stub/stub/fichiers/a.pdf/v1.tar.gpg')",
      // The listing carries that local name, and what is here under it is not fetched again.
      "$dl = @(ConvertFrom-Listing @(\"$long`t77`t1790000000\") $racine)",
      "'LOCAL=' + ($dl[0].Local -eq $l1)",
      "'AFAIRE_LONG=' + (@(Get-AFaire $dl @{ $l1 = @{ Taille = 77; Mtime = 1790000000 } } $jour 60).Count)",
    ].join('\r\n');
    try {
      // Written by bash (Git Bash), run by Windows PowerShell 5.1 as a file, like the task does.
      execFileSync('bash', ['-c', 'cat > "$1"', '_', essai], { input: code, encoding: 'utf8' });
      const windows = execFileSync('cygpath', ['-w', essai], { input: '', encoding: 'utf8' }).trim();
      const sortie = execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', windows], {
        input: '',
        encoding: 'utf8',
      });
      const v = (cle: string) => sortie.match(new RegExp('^' + cle + '=(.*)$', 'm'))?.[1]?.trim();
      // Absolute paths, drive letters and '..' never become local paths.
      expect(v('PARSED')).toBe(
        '2026-09-27.dump.gpg,stockage/stub/stub/fichiers/a/v1.tar.gpg,2026-06-01.dump.gpg,exercice-2026-09-27.txt,stockage/facture-2026-01-01.pdf/v1.tar.gpg',
      );
      // Missing, or newer on the VPS; an old dated dump is not fetched back; a mirror entry
      // whose name holds an old date still is.
      expect(v('AFAIRE')).toBe('2026-09-27.dump.gpg,exercice-2026-09-27.txt,stockage/facture-2026-01-01.pdf/v1.tar.gpg');
      // Dated file past 60 days; mirror entry gone from the VPS since 2026-07-01. The one
      // still listed is kept, the newly gone one starts its 60 days today.
      expect(v('PURGER')).toBe('2026-06-01.dump.gpg,stockage/x.tar.gpg');
      expect(v('ETAT')).toBe('stockage/z.tar.gpg:2026-09-28');
      expect(v('SFTP')).toBe('get -p "/var/backups/lumecav/a b.gpg" "C:/Users/x/a.gpg"');
      expect(v('ARRIVE')).toBe('True,False,False,True,False');
      expect(v('LONG')).toMatch(/^stockage\/_longs\/[0-9a-f]{40}\.tar\.gpg True True$/);
      // restore.md finds that entry again with sha1sum over the same path.
      const long =
        'stockage/stub/stub/fichiers/commande/0b8f0c1e-1a2b-4c3d-9e4f-000000000001/devis/' +
        'n'.repeat(200) +
        '.pdf/3f1c2b7e-1a2b-4c3d-9e4f-000000000009.tar.gpg';
      const sha = execFileSync('bash', ['-c', `printf '%s' "$1" | sha1sum | cut -c1-40`, '_', long], {
        input: '',
        encoding: 'utf8',
      }).trim();
      expect(v('LONG')?.split(' ')[0]).toBe(`stockage/_longs/${sha}.tar.gpg`);
      expect(RESTAURER).toContain(`f="stockage/_longs/$(printf '%s' "$f" | sha1sum | cut -c1-40).tar.gpg"`);
      expect(v('COURT')).toBe('stockage/stub/stub/fichiers/a.pdf/v1.tar.gpg');
      expect(v('LOCAL')).toBe('True');
      expect(v('AFAIRE_LONG')).toBe('0');
    } finally {
      supprimer(dossier);
    }
  });
});

// -------------------------------------------------- 3. the nightly backup, for real

const PREPARATION = `set -u
mkdir -p /tmp/t/bin /tmp/t/bk && cd /tmp/t
${fichier('/tmp/t/backup.sh', SAUVEGARDE, 'FIN_SAUVEGARDE')}
${fichier('/tmp/t/veille.sh', VEILLE, 'FIN_VEILLE')}
# pg_dump through a fake docker: 60 kB of noise, over the watchdog's minimum size.
${fichier('/tmp/t/bin/docker', '#!/bin/bash\ncase "$*" in *pg_dump*) head -c 60000 /dev/urandom ;; *) exit 1 ;; esac')}
chmod +x /tmp/t/bin/docker
export PATH=/tmp/t/bin:$PATH GNUPGHOME=/tmp/t/gnupg
mkdir -m 700 $GNUPGHOME
gpg --batch --pinentry-mode loopback --passphrase '' --quick-gen-key 'Essai <essai@local>' future-default default never 2>/dev/null
gpg --armor --export essai@local > /tmp/t/pub.asc
V=/tmp/t/vol
mkdir -p $V/stub/stub/fichiers/commande/CMD-1/devis/a.pdf $V/stub/stub/fichiers/reception/R-1/photo/b.jpg $V/stub/stub/multiparts/x
printf 'contenu A' > $V/stub/stub/fichiers/commande/CMD-1/devis/a.pdf/v1
printf 'contenu B' > $V/stub/stub/fichiers/reception/R-1/photo/b.jpg/v2
printf 'partiel' > $V/stub/stub/multiparts/x/part1
python3 -c "import os; os.setxattr('$V/stub/stub/fichiers/commande/CMD-1/devis/a.pdf/v1', 'user.supabase.content-type', b'application/pdf')"
passe() {
  LUMECAV_BACKUP_PUBKEY=\${CLE:-/tmp/t/pub.asc} LUMECAV_BACKUP_DIR=\${BK:-/tmp/t/bk} LUMECAV_STORAGE_PATH=$V LUMECAV_DB=x \\
    bash /tmp/t/backup.sh > /tmp/t/passe$1.log 2>&1
  echo "PASSE$1=$?"
  sed -n "s/^\\(base\\|stockage\\)=/PASSE$1 \\1=/p" \${BK:-/tmp/t/bk}/DERNIERE-SAUVEGARDE.txt
}
`;

describe('lumecav-backup.sh (exécuté dans un conteneur jetable)', () => {
  it(
    'miroir incrémental, corbeille, attributs étendus, manifeste, et la veille le lit',
    { timeout: 180_000 },
    () => {
      const sortie = conteneur(`${PREPARATION}
passe 1
passe 2
rm $V/stub/stub/fichiers/reception/R-1/photo/b.jpg/v2
passe 3
ls /tmp/t/bk/stockage/.corbeille/*/stub/stub/fichiers/reception/R-1/photo/b.jpg/v2.tar.gpg > /dev/null && echo CORBEILLE=oui
echo "ARCHIVES_COMPLETES=$(find /tmp/t/bk -name '*-storage.tar.gpg' | wc -l)"
echo "MULTIPARTS=$(grep -c multiparts /tmp/t/bk/stockage.index.tsv)"
echo "INDEX=$(cut -f1 /tmp/t/bk/stockage.index.tsv | paste -sd,)"
echo "MANIFESTE=$(gpg --batch -q -d /tmp/t/bk/*-stockage.manifeste.gpg 2>/dev/null | cut -f1 | paste -sd,)"
echo "DUMP=$(ls /tmp/t/bk/*.dump.gpg | wc -l)"
echo "DROITS=$(stat -c %a /tmp/t/bk/stockage.index.tsv /tmp/t/bk/*.dump.gpg | sort -u | paste -sd,)"
mkdir /tmp/t/rest
gpg --batch -q -d /tmp/t/bk/stockage/stub/stub/fichiers/commande/CMD-1/devis/a.pdf/v1.tar.gpg 2>/dev/null |
  tar --xattrs --xattrs-include='user.*' -xpf - -C /tmp/t/rest
echo "SHA=$(sha256sum < $V/stub/stub/fichiers/commande/CMD-1/devis/a.pdf/v1 | cut -c1-16) $(sha256sum < /tmp/t/rest/stub/stub/fichiers/commande/CMD-1/devis/a.pdf/v1 | cut -c1-16)"
python3 -c "import os; print('TYPE=' + os.getxattr('/tmp/t/rest/stub/stub/fichiers/commande/CMD-1/devis/a.pdf/v1', 'user.supabase.content-type').decode())"
LUMECAV_VEILLE_CONF=/nonexistent LUMECAV_BACKUP_DIR=/tmp/t/bk VEILLE_ETAT_DIR=/tmp/t/etat LUMECAV_N8N_DIR=/nonexistent \\
  bash /tmp/t/veille.sh --verbeux --seulement sauvegarde_db,sauvegarde_fichiers
`);
      expect(sortie).toMatch(/^PASSE1=0$/m);
      expect(sortie).toMatch(/^PASSE1 base=ok$/m);
      expect(sortie).toMatch(/^PASSE1 stockage=ok 2 fichier\(s\), 2 nouveau\(x\), 0 à la corbeille$/m);
      // Nothing changed: nothing is encrypted again.
      expect(sortie).toMatch(/^PASSE2 stockage=ok 2 fichier\(s\), 0 nouveau\(x\), 0 à la corbeille$/m);
      // A file gone from the volume goes to the bin, not away.
      expect(sortie).toMatch(/^PASSE3 stockage=ok 1 fichier\(s\), 0 nouveau\(x\), 1 à la corbeille$/m);
      expect(sortie).toContain('CORBEILLE=oui');
      expect(sortie).toContain('ARCHIVES_COMPLETES=0');
      expect(sortie).toContain('MULTIPARTS=0');
      expect(sortie).toContain('INDEX=stub/stub/fichiers/commande/CMD-1/devis/a.pdf/v1');
      expect(sortie).toContain('MANIFESTE=stub/stub/fichiers/commande/CMD-1/devis/a.pdf/v1');
      expect(sortie).toContain('DUMP=1');
      expect(sortie).toContain('DROITS=600');
      const sha = sortie.match(/^SHA=(\S+) (\S+)$/m);
      expect(sha?.[1]).toBe(sha?.[2]);
      expect(sortie).toContain('TYPE=application/pdf');
      expect(sortie).toMatch(/^ok\s+sauvegarde_db\s/m);
      expect(sortie).toMatch(/^ok\s+sauvegarde_fichiers\s+Sauvegarde des fichiers\s*:\s*\d{4}-\d{2}-\d{2}-stockage\.manifeste\.gpg/m);
    },
  );

  it('une seule sauvegarde à la fois : la deuxième attend, puis renonce sans rien toucher', { timeout: 180_000 }, () => {
    const sortie = conteneur(`${PREPARATION}
passe 1
cp /tmp/t/bk/DERNIERE-SAUVEGARDE.txt /tmp/t/statut-avant
cp /tmp/t/bk/stockage.index.tsv /tmp/t/index-avant
# A run killed mid-file left a temporary entry behind.
touch /tmp/t/bk/stockage/stub/stub/fichiers/commande/CMD-1/devis/a.pdf/v1.tar.gpg.tmp.999
flock /tmp/t/bk/.sauvegarde.verrou sleep 8 &
sleep 1
LUMECAV_BACKUP_ATTENTE=1 LUMECAV_BACKUP_PUBKEY=/tmp/t/pub.asc LUMECAV_BACKUP_DIR=/tmp/t/bk LUMECAV_STORAGE_PATH=$V LUMECAV_DB=x \\
  bash /tmp/t/backup.sh > /tmp/t/pendant.log 2>&1
echo "PENDANT=$?"
cmp -s /tmp/t/statut-avant /tmp/t/bk/DERNIERE-SAUVEGARDE.txt && echo STATUT=inchange
cmp -s /tmp/t/index-avant /tmp/t/bk/stockage.index.tsv && echo INDEX=inchange
echo "RESTE=$(find /tmp/t/bk/stockage -name '*.tmp.*' | wc -l)"
cat /tmp/t/pendant.log
wait
passe 2
echo "RESTE_APRES=$(find /tmp/t/bk -name '*.tmp*' | wc -l)"
`);
    expect(sortie).toMatch(/^PASSE1=0$/m);
    expect(sortie).toContain('PENDANT=1');
    expect(sortie).toContain('another backup is still running, nothing done');
    expect(sortie).toContain('STATUT=inchange');
    expect(sortie).toContain('INDEX=inchange');
    expect(sortie).toContain('RESTE=1');
    // Once the lock is free, the next run works and clears the leftover.
    expect(sortie).toMatch(/^PASSE2=0$/m);
    expect(sortie).toMatch(/^PASSE2 stockage=ok 2 fichier\(s\), 0 nouveau\(x\), 0 à la corbeille$/m);
    expect(sortie).toContain('RESTE_APRES=0');
  });

  it('sans clé publique : dump en clair, aucun fichier en clair, la veille alerte', { timeout: 180_000 }, () => {
    const sortie = conteneur(`${PREPARATION}
CLE=/nonexistent BK=/tmp/t/clair passe 1
echo "CLAIR=$(ls /tmp/t/clair/*.sql.gz | wc -l) MIROIR=$(ls -d /tmp/t/clair/stockage 2>/dev/null | wc -l)"
LUMECAV_VEILLE_CONF=/nonexistent LUMECAV_BACKUP_DIR=/tmp/t/clair VEILLE_ETAT_DIR=/tmp/t/etat LUMECAV_N8N_DIR=/nonexistent \\
  bash /tmp/t/veille.sh --verbeux --seulement sauvegarde_db,sauvegarde_fichiers
`);
    expect(sortie).toMatch(/^PASSE1=0$/m);
    expect(sortie).toMatch(/^PASSE1 base=clair$/m);
    expect(sortie).toMatch(/^PASSE1 stockage=echec clé publique absente/m);
    expect(sortie).toContain('CLAIR=1 MIROIR=0');
    expect(sortie).toMatch(/^alerte\s+sauvegarde_db\s+Sauvegarde de la base en clair/m);
    expect(sortie).toMatch(/^alerte\s+sauvegarde_fichiers\s+Sauvegarde des fichiers en échec/m);
  });
});

// ---------------------------------------------- 4. the drill's file checks, on lists

describe('lumecav-exercice.sh --controle-fichiers', () => {
  it('trouve le fichier manquant, sans type, hors miroir ; tolère le récent et l orphelin', { timeout: 60_000 }, () => {
    const t = '\t';
    const objets = [
      ['fichiers', 'commande/A/a.pdf', 'v1'],
      ['fichiers', 'commande/B/b.pdf', 'v2'],
      ['fichiers', 'c/c.pdf', 'v3'],
      ['fichiers', 'd/d.pdf', 'v4'],
      ['fichiers', 'e/e.pdf', 'v5'],
    ].map((l) => l.join(t));
    const fichiers = [
      ['stub/stub/fichiers/commande/A/a.pdf/v1', '1', '1000'],
      ['stub/stub/fichiers/c/c.pdf/v3', '0', '1000'],
      ['stub/stub/fichiers/d/d.pdf/v4', '1', '1000'],
      ['stub/stub/fichiers/e/e.pdf/v5', '1', '3000'],
      ['stub/stub/fichiers/vieux/z.pdf/v9', '1', '1000'],
    ].map((l) => l.join(t));
    const index = [
      ['stub/stub/fichiers/commande/A/a.pdf/v1', '9', '1000.5', 'abc'],
      ['stub/stub/fichiers/c/c.pdf/v3', '9', '1000.5', 'def'],
      // Listed in the index but its entry is gone from the mirror: not mirrored.
      ['stub/stub/fichiers/d/d.pdf/v4', '9', '1000.5', 'ghi'],
    ].map((l) => l.join(t));
    const sortie = conteneur(`set -u
mkdir -p /tmp/m/stub/stub/fichiers/commande/A/a.pdf /tmp/m/stub/stub/fichiers/c/c.pdf
echo x > /tmp/m/stub/stub/fichiers/commande/A/a.pdf/v1.tar.gpg
echo x > /tmp/m/stub/stub/fichiers/c/c.pdf/v3.tar.gpg
${fichier('/tmp/exercice.sh', EXERCICE, 'FIN_EXERCICE')}
${fichier('/tmp/o.tsv', objets.join('\n'))}
${fichier('/tmp/f.tsv', fichiers.join('\n'))}
${fichier('/tmp/i.tsv', index.join('\n'))}
echo AVEC_MIROIR; bash /tmp/exercice.sh --controle-fichiers /tmp/o.tsv /tmp/f.tsv /tmp/i.tsv /tmp/m 2000
echo SANS_MIROIR; bash /tmp/exercice.sh --controle-fichiers /tmp/o.tsv /tmp/f.tsv /tmp/i.tsv - 0
`);
    const [avec, sans] = sortie.split('SANS_MIROIR');
    expect(avec).toContain('objets=5\nfichiers=5\nabsents=1\nsans_type=1\nhors_miroir=1\nrecents=1\norphelins=1');
    expect(avec).toContain('exemples_absents=fichiers/commande/B/b.pdf/v2');
    expect(avec).toContain('exemples_sans_type=fichiers/c/c.pdf/v3');
    expect(avec).toContain('exemples_hors_miroir=fichiers/d/d.pdf/v4');
    expect(sans).toContain('absents=1\nsans_type=1\nhors_miroir=0\nrecents=0');
  });

  it("--lister-fichiers : chaque fichier, typé ou non, sans multiparts (python3 de l'hôte)", { timeout: 60_000 }, () => {
    const sortie = conteneur(`set -u
V=/tmp/vol
mkdir -p $V/stub/stub/fichiers/a.pdf $V/stub/stub/fichiers/b.jpg $V/stub/stub/multiparts/x
printf A > $V/stub/stub/fichiers/a.pdf/v1
printf B > $V/stub/stub/fichiers/b.jpg/v2
printf P > $V/stub/stub/multiparts/x/part1
touch -d @1000 $V/stub/stub/fichiers/a.pdf/v1
python3 -c "import os; os.setxattr('$V/stub/stub/fichiers/a.pdf/v1', 'user.supabase.content-type', b'application/pdf')"
${fichier('/tmp/exercice.sh', EXERCICE, 'FIN_EXERCICE')}
bash /tmp/exercice.sh --lister-fichiers $V | sort
`);
    const lignes = sortie.trim().split('\n');
    expect(lignes[0]).toBe('stub/stub/fichiers/a.pdf/v1\t1\t1000');
    expect(lignes[1]).toMatch(/^stub\/stub\/fichiers\/b\.jpg\/v2\t0\t\d+$/);
    expect(lignes).toHaveLength(2);
  });

  it('tout va bien : aucun écart', { timeout: 60_000 }, () => {
    const sortie = conteneur(`set -u
mkdir -p /tmp/m/stub/stub/fichiers/a.pdf
echo x > /tmp/m/stub/stub/fichiers/a.pdf/v1.tar.gpg
${fichier('/tmp/exercice.sh', EXERCICE, 'FIN_EXERCICE')}
printf 'fichiers\\ta.pdf\\tv1\\n' > /tmp/o.tsv
printf 'stub/stub/fichiers/a.pdf/v1\\t1\\t1000\\n' > /tmp/f.tsv
printf 'stub/stub/fichiers/a.pdf/v1\\t9\\t1000.5\\tabc\\n' > /tmp/i.tsv
bash /tmp/exercice.sh --controle-fichiers /tmp/o.tsv /tmp/f.tsv /tmp/i.tsv /tmp/m 2000
`);
    expect(sortie).toContain('objets=1\nfichiers=1\nabsents=0\nsans_type=0\nhors_miroir=0\nrecents=0\norphelins=0');
  });
});

// ------------------------------------------- 5. opt-in: the whole drill, local stack

describe.skipIf(PROCESS?.env?.LUMECAV_TEST_EXERCICE !== '1')('exercice de restauration complet (pile locale)', () => {
  const exercice = (apres: string) => {
    const dossier = dossierTemporaire();
    try {
      const sortie = execFileSync(
        'bash',
        [
          '-c',
          'LUMECAV_DB=supabase_db_Lumecav LUMECAV_STORAGE_CONTAINER=supabase_storage_Lumecav LUMECAV_BACKUP_DIR="$1" ' +
            'LUMECAV_EXERCICE_MIROIR=0 LUMECAV_EXERCICE_APRES_RESTAURATION="$2" ' +
            'bash deploy/backup/lumecav-exercice.sh > /dev/null 2>&1; echo "CODE=$?"; cat "$1"/exercice-*.txt',
          '_',
          dossier,
          apres,
        ],
        { input: '', encoding: 'utf8' },
      );
      const code = Number(sortie.match(/^CODE=([0-9]+)$/m)?.[1] ?? -1);
      return { code, rapport: sortie.slice(sortie.indexOf('\n') + 1) };
    } finally {
      supprimer(dossier);
    }
  };

  it('PASS quand la copie restaurée est identique', { timeout: 1_200_000 }, () => {
    const r = exercice('');
    expect(r.code).toBe(0);
    expect(r.rapport.split('\n')[0]).toBe('PASS');
    expect(r.rapport.split('\n')[1]).toMatch(/^Base : \d+ tables, \d+ lignes, identiques après restauration\./);
  });

  it('FAIL quand une ligne manque dans la copie restaurée', { timeout: 1_200_000 }, () => {
    const r = exercice('delete from public.acces where ctid = (select ctid from public.acces limit 1);');
    expect(r.code).toBe(1);
    expect(r.rapport.split('\n')[0]).toBe('FAIL');
    expect(r.rapport.split('\n')[1]).toMatch(/public\.acces : (\d+) en production, \d+ restaurées/);
  });
});
