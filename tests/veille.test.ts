/**
 * tests/veille.test.ts
 *
 * P1-7, the server watchdog (wave 14, docs/wave14/ops.md).
 *
 * 1. The banner (src/components/AlertesServeur.tsx), rendered to static markup in node with
 *    the session, the access matrix and the alerts set in the query cache by hand, as
 *    tests/simbtn.test.ts does: only for a screen S modifier (the matrix, not a name), only
 *    with something open, nothing while loading or after a failed read.
 * 2. The script deploy/veille/lumecav-veille.sh read as text: every check, no `set -e`, no
 *    secret on a command line, Slack and ping off by default.
 * 3. The script run for real in a throwaway container of the local database image (bash,
 *    GNU find and date, no docker inside): a 30 h old dump is an alerte, a fresh one ok, a
 *    tiny one and a plain fallback are alertes, and a failing check never stops the others.
 *    The container is removed by `docker run --rm`; nothing touches the shared stack.
 *    Every docker call below passes an argument array (no shell) with fixed input.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AlertesServeur } from '@/components/AlertesServeur';
import { CLE_VEILLE, libelleDepuis, titreAlertes, type AlerteServeur } from '@/hooks/veille';
import { CLE_SESSION } from '@/lib/session';
import { CLE_ACCES, type MatriceAcces } from '@/lib/acces';

const MATRICE: MatriceAcces = {
  S: { Lukasz: 'voir', Karol: 'rien', LUMECAV: 'rien', Gauthier: 'rien', Jay: 'rien', Admin: 'modifier' },
};

const ALERTES: AlerteServeur[] = [
  {
    cle: 'site',
    etat: 'critique',
    titre: 'Site injoignable',
    detail: 'https://exemple/ répond HTTP 000',
    depuis: '2026-09-28T02:30:00Z',
    maj_le: '2026-09-28T02:40:00Z',
  },
  {
    cle: 'sauvegarde_db',
    etat: 'alerte',
    titre: 'Sauvegarde de la base trop ancienne',
    detail: 'dernière : 2026-09-26.dump.gpg, il y a 30 h',
    depuis: '2026-09-27T09:00:00Z',
    maj_le: '2026-09-28T02:40:00Z',
  },
];

type Veille = AlerteServeur[] | 'chargement' | 'erreur';

function rendu(role: string, veille: Veille, matrice: MatriceAcces = MATRICE): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(CLE_SESSION, { userId: 'u', email: 'x@y', role, nom: null });
  client.setQueryData(CLE_ACCES, matrice);
  if (Array.isArray(veille)) {
    client.setQueryData(CLE_VEILLE, veille);
  } else if (veille === 'erreur') {
    client
      .getQueryCache()
      .build(client, { queryKey: CLE_VEILLE })
      .setState({ status: 'error', error: new Error('refusé'), data: undefined } as never);
  }
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(AlertesServeur)));
}

describe('bandeau des alertes serveur', () => {
  it('montre les alertes ouvertes à qui modifie S (Admin)', () => {
    const html = rendu('Admin', ALERTES);
    expect(html).toContain('id="alertes-serveur"');
    expect(html).toContain('class="critique"');
    expect(html).toContain('Serveur : 2 alertes dont 1 critique');
    expect(html).toContain('Site injoignable');
    expect(html).toContain('Sauvegarde de la base trop ancienne');
    expect(html).toContain('depuis le 28/09 à 04:30');
    expect(html).toContain('role="alert"');
  });

  it('ne montre rien quand tout va bien', () => {
    expect(rendu('Admin', [])).toBe('');
  });

  it('ne montre rien à qui ne modifie pas S, même avec des alertes en cache', () => {
    for (const role of ['Lukasz', 'Karol', 'LUMECAV', 'Gauthier', 'Jay']) {
      expect(rendu(role, ALERTES)).toBe('');
    }
  });

  it('suit la matrice, pas le nom : Karol avec S modifier voit le bandeau', () => {
    const matrice: MatriceAcces = { S: { ...MATRICE.S, Karol: 'modifier' } };
    expect(rendu('Karol', ALERTES, matrice)).toContain('id="alertes-serveur"');
  });

  it('ne montre rien pendant le chargement ni après une lecture en échec', () => {
    expect(rendu('Admin', 'chargement')).toBe('');
    expect(rendu('Admin', 'erreur')).toBe('');
  });

  it("la veille qui n'a jamais rendu compte : pas de date inventée", () => {
    const jamais: AlerteServeur = {
      cle: 'veille',
      etat: 'alerte',
      titre: "La veille du serveur n'a jamais rendu compte",
      detail: 'Aucun passage enregistré.',
      depuis: null,
      maj_le: null,
    };
    const html = rendu('Admin', [jamais]);
    expect(html).toContain('La veille du serveur n&#x27;a jamais rendu compte');
    expect(html).not.toContain('depuis le');
    expect(html).not.toContain('as-depuis');
  });

  it('une seule alerte non critique : pas de rouge', () => {
    const html = rendu('Admin', [ALERTES[1] as AlerteServeur]);
    expect(html).toContain('Serveur : 1 alerte');
    expect(html).not.toContain('class="critique"');
  });

  it('est monté entre la barre du haut et le menu', () => {
    const layout = readFileSync(new URL('../src/components/Layout.tsx', import.meta.url), 'utf8');
    expect(layout).toMatch(/<TopBar \/>\s*<AlertesServeur \/>\s*<div id="layout">/);
  });
});

describe('libellés', () => {
  it('titreAlertes', () => {
    expect(titreAlertes([ALERTES[1] as AlerteServeur])).toBe('Serveur : 1 alerte');
    expect(titreAlertes(ALERTES)).toBe('Serveur : 2 alertes dont 1 critique');
    expect(titreAlertes([ALERTES[0] as AlerteServeur])).toBe('Serveur : 1 alerte critique');
    expect(titreAlertes([ALERTES[0] as AlerteServeur, ALERTES[0] as AlerteServeur])).toBe(
      'Serveur : 2 alertes critiques',
    );
  });

  it('libelleDepuis parle en heure de Paris', () => {
    expect(libelleDepuis('2026-09-28T02:30:00Z')).toBe('depuis le 28/09 à 04:30');
    expect(libelleDepuis('2026-01-15T23:05:00Z')).toBe('depuis le 16/01 à 00:05');
    expect(libelleDepuis('pas une date')).toBe('');
    expect(libelleDepuis(null)).toBe('');
  });
});

// ------------------------------------------------------------------------------ script

const SCRIPT = readFileSync(new URL('../deploy/veille/lumecav-veille.sh', import.meta.url), 'utf8');
const EXEMPLE = readFileSync(new URL('../deploy/veille/veille.env.example', import.meta.url), 'utf8');
const REMOTE = readFileSync(new URL('../deploy/remote-install.sh', import.meta.url), 'utf8');
const CHECKS = [
  'disque',
  'sauvegarde_db',
  'sauvegarde_fichiers',
  'sauvegarde_n8n',
  'conteneurs',
  'site',
  'certificat',
  'taches_quotidiennes',
  'lecture_ocr',
  'deux_facteurs',
  'exercice',
  'rapatriement',
  'slack',
  'ventes_export',
];

describe('deploy/veille/lumecav-veille.sh (texte)', () => {
  it('a une fonction par vérification, toutes dans la liste', () => {
    const liste = SCRIPT.match(/^TOUTES="([^"]+)"/m)?.[1]?.split(' ') ?? [];
    expect(liste).toEqual(CHECKS);
    for (const c of CHECKS) expect(SCRIPT).toContain(`verif_${c}() {`);
  });

  it('set -u sans set -e : une vérification en échec ne coupe pas les autres', () => {
    expect(SCRIPT).toMatch(/^set -u$/m);
    expect(SCRIPT).not.toMatch(/^set -[a-z]*e/m);
    // Each check runs in its own command substitution, and a result that is not
    // ok/alerte/critique/ignore becomes an alerte of its own.
    expect(SCRIPT).toContain('res=$(verif_"$c" 2>/dev/null | tail -n 1)');
    expect(SCRIPT).toContain("la vérification $c n'a pas abouti");
  });

  it("n'écrit en base que par app.veille_noter, avec des variables psql", () => {
    expect(SCRIPT).toContain("select app.veille_noter(:'cle', :'etat', :'titre', :'detail');");
    expect(SCRIPT).not.toMatch(/insert into app\.veille|update app\.veille|delete from app\.veille/i);
  });

  it('ne met aucun secret sur une ligne de commande', () => {
    // The anon key goes to curl through a root-only header file, the Slack webhook and the
    // ping URL through a root-only curl config file.
    expect(SCRIPT).toContain('-H @"$hdr"');
    expect(SCRIPT).toContain('-K "$cfg"');
    expect(SCRIPT).not.toMatch(/-H\s+["']?apikey:/);
    // curl itself never gets them as an argument; only the curl_secret helper does, which
    // writes them to that config file.
    expect(SCRIPT).not.toMatch(/\bcurl\s[^\n]*\$\{?VEILLE_(SLACK_WEBHOOK|PING_URL)/);
    expect(SCRIPT).toContain(`printf 'url = "%s"\\n' "$url" > "$cfg"`);
    expect(SCRIPT).not.toMatch(/echo[^\n]*\$(cle|VEILLE_SLACK_WEBHOOK|VEILLE_PING_URL)\b/);
  });

  it('Slack et le ping sont vides par défaut', () => {
    expect(SCRIPT).toContain(': "${VEILLE_SLACK_WEBHOOK:=}"');
    expect(SCRIPT).toContain(': "${VEILLE_PING_URL:=}"');
    expect(EXEMPLE).toMatch(/^VEILLE_SLACK_WEBHOOK=$/m);
    expect(EXEMPLE).toMatch(/^VEILLE_PING_URL=$/m);
    expect(EXEMPLE).toMatch(/^LUMECAV_HOST=/m);
  });

  it('lit le drain Slack et l export des ventes sans rien \u00e9crire (vague 14)', () => {
    const slack = SCRIPT.slice(SCRIPT.indexOf('verif_slack() {'), SCRIPT.indexOf('verif_ventes_export() {'));
    // public.slack_etat() needs a screen R session: through psql as postgres it raises 42501.
    expect(slack).not.toMatch(/slack_etat\(\)\s*[;,)]/);
    expect(slack).toContain('when not app.slack_actif() then');
    expect(slack).toContain("eteint) r ignore");
    expect(slack).not.toMatch(/\b(insert|update|delete)\b/i);
    // 0730 is probed in a query of its own: Postgres resolves every name of a statement before
    // it evaluates a CASE, so a probe beside app.slack_actif() could never skip.
    const requete = slack.slice(slack.indexOf("<<'SQL'"), slack.indexOf('\nSQL\n'));
    expect(requete).toContain('app.slack_actif()');
    expect(requete).not.toContain('to_regprocedure');
    expect(slack).toContain(`psql_db -c "select to_regprocedure('app.slack_actif()') is not null"`);
    expect(slack).toContain('[ "$existe" = t ] || { r ignore "migration 0730 absente"; return; }');
    const ventes = SCRIPT.slice(SCRIPT.indexOf('verif_ventes_export() {'));
    expect(ventes).toContain("'?mode=ro', uri=True");
    expect(ventes).toContain("workflowId = 'LumecavVentesExp'");
    expect(ventes).toContain('r alerte "Export des ventes non v\u00e9rifi\u00e9" "base n8n illisible"');
  });

  it("n'a pas de tiret cadratin", () => {
    expect(SCRIPT.includes('\u2014')).toBe(false);
    expect(EXEMPLE.includes('\u2014')).toBe(false);
  });

  it("l'heure de l'exercice annonc\u00e9e au bandeau est celle du cron", () => {
    const annonce = SCRIPT.match(/automatique le dimanche \u00e0 (\d{2}):(\d{2}) UTC/);
    const cron = REMOTE.match(/^(\d+) (\d+) \* \* 0 root \/opt\/lumecav\/bin\/lumecav-exercice\.sh/m);
    expect(annonce).not.toBeNull();
    expect(cron).not.toBeNull();
    expect([Number(annonce?.[1]), Number(annonce?.[2])]).toEqual([Number(cron?.[2]), Number(cron?.[1])]);
  });

  it('le cron \u00e9vite les minutes o\u00f9 les autres t\u00e2ches d\u00e9marrent', () => {
    const ligne = REMOTE.match(/^(\S+) \* \* \* \* root \/opt\/lumecav\/bin\/lumecav-veille\.sh/m)?.[1] ?? '';
    const m = ligne.match(/^(\d+)-59\/10$/);
    expect(m).not.toBeNull();
    const minutes = Array.from({ length: 6 }, (_, i) => Number(m?.[1]) + 10 * i);
    // Backup 03:30, n8n backup 03:40, pg_cron 04:00 and Sunday 04:30, drill Sunday 05:15.
    for (const pris of [30, 40, 0, 15]) expect(minutes).not.toContain(pris);
  });

  it('est du bash valide (bash -n dans le conteneur de la base locale)', () => {
    const sortie = execFileSync('docker', ['exec', '-i', 'supabase_db_Lumecav', 'bash', '-n'], {
      input: SCRIPT,
      encoding: 'utf8',
    });
    expect(sortie).toBe('');
  });
});

// ------------------------------------------------------------------ script, for real

const IMAGE = execFileSync('docker', ['inspect', '-f', '{{.Config.Image}}', 'supabase_db_Lumecav'], {
  input: '',
  encoding: 'utf8',
}).trim();

/**
 * Runs the script once in a throwaway container with a fake backup folder prepared by
 * `preparation` (bash, run first). Returns the verbose output and the exit code.
 */
function veille(preparation: string, seulement: string): { sortie: string; code: string } {
  const commande = `cat > /tmp/v.sh
mkdir -p /tmp/b
${preparation}
export LUMECAV_VEILLE_CONF=/nonexistent LUMECAV_BACKUP_DIR=/tmp/b VEILLE_ETAT_DIR=/tmp/etat LUMECAV_N8N_DIR=/nonexistent
bash /tmp/v.sh --verbeux --seulement ${seulement}
echo "CODE=$?"`;
  const sortie = execFileSync(
    'docker',
    ['run', '--rm', '-i', '--network', 'none', '--entrypoint', 'bash', IMAGE, '-c', commande],
    { input: SCRIPT, encoding: 'utf8' },
  );
  return { sortie, code: sortie.match(/CODE=(\d+)/)?.[1] ?? '' };
}

const DUMP = (heures: number, octets = 200000) =>
  `head -c ${octets} /dev/zero > /tmp/b/2026-09-27.dump.gpg; touch -d "${heures} hours ago" /tmp/b/2026-09-27.dump.gpg`;

describe('deploy/veille/lumecav-veille.sh (exécuté)', () => {
  it('une sauvegarde de 30 h est une alerte', { timeout: 60_000 }, () => {
    const r = veille(DUMP(30), 'sauvegarde_db');
    expect(r.sortie).toMatch(/^alerte\s+sauvegarde_db\s+Sauvegarde de la base trop ancienne/m);
    expect(r.code).toBe('2');
  });

  it('une sauvegarde de 2 h est ok', { timeout: 60_000 }, () => {
    const r = veille(DUMP(2), 'sauvegarde_db');
    expect(r.sortie).toMatch(/^ok\s+sauvegarde_db\s+/m);
    expect(r.code).toBe('0');
  });

  it('deux nuits manquées sont critiques, une sauvegarde minuscule une alerte', { timeout: 60_000 }, () => {
    expect(veille(DUMP(60), 'sauvegarde_db').sortie).toMatch(/^critique\s+sauvegarde_db/m);
    expect(veille(DUMP(2, 100), 'sauvegarde_db').sortie).toMatch(
      /^alerte\s+sauvegarde_db\s+Sauvegarde de la base trop petite/m,
    );
  });

  it('une sauvegarde en clair plus récente que la chiffrée est une alerte', { timeout: 60_000 }, () => {
    const r = veille(`${DUMP(20)}; echo x | gzip > /tmp/b/2026-09-28.sql.gz`, 'sauvegarde_db');
    expect(r.sortie).toMatch(/^alerte\s+sauvegarde_db\s+Sauvegarde de la base en clair/m);
  });

  it('une vérification en échec ne coupe pas les suivantes', { timeout: 60_000 }, () => {
    // No manifest and no old archive: sauvegarde_fichiers alerts; no docker in the
    // container: conteneurs is critique; the checks after them still report.
    const r = veille(
      `${DUMP(2)}; printf 'PASS\\n' > /tmp/b/exercice-2026-09-27.txt`,
      'sauvegarde_fichiers,conteneurs,sauvegarde_db,exercice',
    );
    expect(r.sortie).toMatch(/^alerte\s+sauvegarde_fichiers\s+Aucune sauvegarde des fichiers/m);
    expect(r.sortie).toMatch(/^critique\s+conteneurs\s+Docker absent/m);
    expect(r.sortie).toMatch(/^ok\s+sauvegarde_db\s+/m);
    expect(r.sortie).toMatch(/^ok\s+exercice\s+Exercice de restauration/m);
  });

  it("un passage lancé pendant un autre s'en va sans rien vérifier (cron), le suivant tourne", { timeout: 60_000 }, () => {
    const commande = `cat > /tmp/v.sh
mkdir -p /tmp/b /tmp/etat
${DUMP(2)}
export LUMECAV_VEILLE_CONF=/nonexistent LUMECAV_BACKUP_DIR=/tmp/b VEILLE_ETAT_DIR=/tmp/etat LUMECAV_N8N_DIR=/nonexistent
flock /tmp/etat/verrou sleep 6 &
sleep 1
bash /tmp/v.sh --seulement sauvegarde_db; echo "PENDANT=$? ETAT=$(wc -l < /tmp/etat/etat 2>/dev/null || echo absent)"
wait
bash /tmp/v.sh --seulement sauvegarde_db; echo "APRES=$? ETAT=$(wc -l < /tmp/etat/etat)"`;
    const sortie = execFileSync(
      'docker',
      ['run', '--rm', '-i', '--network', 'none', '--entrypoint', 'bash', IMAGE, '-c', commande],
      { input: SCRIPT, encoding: 'utf8' },
    );
    expect(sortie).toContain('PENDANT=0 ETAT=absent');
    expect(sortie).toContain('APRES=0 ETAT=1');
  });

  it('un exercice de restauration en échec est critique', { timeout: 60_000 }, () => {
    const r = veille(
      `printf 'FAIL\\npublic.commande : 3 en direct, 2 restaurées\\n' > /tmp/b/exercice-2026-09-27.txt`,
      'exercice',
    );
    expect(r.sortie).toMatch(
      /^critique\s+exercice\s+Exercice de restauration en échec : exercice-2026-09-27\.txt : public\.commande/m,
    );
  });

  it("une sauvegarde de la base en échec est une alerte tout de suite, pas 26 h plus tard", { timeout: 60_000 }, () => {
    const statut = (base: string) => `printf 'date=x\\nbase=${base}\\nstockage=ok\\n' > /tmp/b/DERNIERE-SAUVEGARDE.txt`;
    const echec = veille(`${DUMP(2)}; ${statut('echec pg_dump=1 gpg=0')}`, 'sauvegarde_db');
    expect(echec.sortie).toMatch(
      /^alerte\s+sauvegarde_db\s+Sauvegarde de la base en échec : dernier passage de lumecav-backup\.sh : pg_dump=1 gpg=0, dernière réussie : 2026-09-27\.dump\.gpg/m,
    );
    expect(echec.code).toBe('2');
    // The other direction: the same fresh dump with a successful last run is ok.
    const ok = veille(`${DUMP(2)}; ${statut('ok')}`, 'sauvegarde_db');
    expect(ok.sortie).toMatch(/^ok\s+sauvegarde_db\s+/m);
    expect(ok.code).toBe('0');
    // Two missed nights stay critique whatever the last run said.
    expect(veille(`${DUMP(60)}; ${statut('echec pg_dump=1 gpg=0')}`, 'sauvegarde_db').sortie).toMatch(
      /^critique\s+sauvegarde_db/m,
    );
  });
});

// ------------------------------------------- transitions, syslog, Slack, the database

/**
 * Stubs on PATH that record what the script hands them: logger (syslog), curl (Slack) and
 * docker (psql). docker answers `select 1` so the script believes the database is up.
 */
const TRACES = `mkdir -p /tmp/bin /tmp/traces
cat > /tmp/bin/logger <<'FIN'
#!/bin/bash
printf '%s\\n' "$*" >> /tmp/traces/logger
FIN
cat > /tmp/bin/curl <<'FIN'
#!/bin/bash
i=$(( $(ls /tmp/traces | grep -c '^curl\\..*\\.argv$') + 1 ))
( IFS='|'; printf '%s\\n' "$*" ) > /tmp/traces/curl.$i.argv
prec=
for a in "$@"; do
  case "$prec" in
    -K) cp "$a" /tmp/traces/curl.$i.cfg ;;
    --data-binary) cp "\${a#@}" /tmp/traces/curl.$i.body ;;
  esac
  prec=$a
done
exit 0
FIN
cat > /tmp/bin/docker <<'FIN'
#!/bin/bash
( IFS='|'; printf '%s\\n' "$*" ) >> /tmp/traces/docker
case "$*" in
  *"select 1"*) echo 1 ;;
  *"cle="*) cat >> /tmp/traces/docker.stdin ;;
esac
exit 0
FIN
chmod +x /tmp/bin/*
export PATH=/tmp/bin:$PATH`;

describe('deploy/veille/lumecav-veille.sh : transitions (exécuté, avec des doublures)', () => {
  it(
    'syslog et Slack seulement au changement, le webhook jamais en argument, la base par des variables psql',
    { timeout: 120_000 },
    () => {
      const WEBHOOK = 'https://hooks.slack.com/services/T000/B000/SECRETWEBHOOK';
      const commande = `cat > /tmp/v.sh
mkdir -p /tmp/b
${TRACES}
export LUMECAV_VEILLE_CONF=/nonexistent LUMECAV_BACKUP_DIR=/tmp/b VEILLE_ETAT_DIR=/tmp/etat LUMECAV_N8N_DIR=/nonexistent
export VEILLE_SLACK_WEBHOOK='${WEBHOOK}'
n=0
for heures in 2 2 30 30 2; do
  n=$((n + 1))
  ${DUMP(0).replace('0 hours ago', '$heures hours ago')}
  bash /tmp/v.sh --seulement sauvegarde_db > /dev/null 2>&1
  echo "R$n=$? LOGGER=$(wc -l < /tmp/traces/logger 2>/dev/null || echo 0)"
done
echo "LOGGER<<"; cat /tmp/traces/logger; echo ">>"
for f in /tmp/traces/curl.*.argv; do echo "CURLARGV=$(cat "$f")"; done
for f in /tmp/traces/curl.*.cfg; do echo "CURLCFG=$(cat "$f")"; done
for f in /tmp/traces/curl.*.body; do echo "SLACK=$(cat "$f")"; done
echo "DOCKER<<"; cat /tmp/traces/docker; echo ">>"
echo "STDIN<<"; cat /tmp/traces/docker.stdin; echo ">>"`;
      const sortie = execFileSync(
        'docker',
        ['run', '--rm', '-i', '--network', 'none', '--entrypoint', 'bash', IMAGE, '-c', commande],
        { input: SCRIPT, encoding: 'utf8' },
      );
      const bloc = (nom: string) => sortie.split(nom + '<<\n')[1]?.split('\n>>')[0]?.split('\n').filter(Boolean) ?? [];
      const lignes = (cle: string) => [...sortie.matchAll(new RegExp('^' + cle + '=(.*)$', 'gm'))].map((m) => m[1] as string);

      // ok (first report, silent), ok, alerte (one message), alerte (none), ok (back to normal).
      expect(sortie).toContain('R1=0 LOGGER=0');
      expect(sortie).toContain('R2=0 LOGGER=0');
      expect(sortie).toContain('R3=2 LOGGER=1');
      expect(sortie).toContain('R4=2 LOGGER=1');
      expect(sortie).toContain('R5=0 LOGGER=2');
      const syslog = bloc('LOGGER');
      expect(syslog).toHaveLength(2);
      expect(syslog[0]).toMatch(/^-p user\.warning -t lumecav-veille ALERTE sauvegarde_db : Sauvegarde de la base trop ancienne \(/);
      expect(syslog[1]).toMatch(/^-p user\.notice -t lumecav-veille RETOUR A LA NORMALE sauvegarde_db : Sauvegarde de la base \(/);

      // Slack: one post per transition, the URL only in the root-only config file.
      expect(lignes('CURLARGV')).toHaveLength(2);
      for (const a of lignes('CURLARGV')) expect(a).toMatch(/^-sS\|-f\|-m\|10\|-o\|\/dev\/null\|-K\|/);
      expect(lignes('CURLCFG')).toEqual([`url = "${WEBHOOK}"`, `url = "${WEBHOOK}"`]);
      const slack = lignes('SLACK').map((b) => (JSON.parse(b) as { text: string }).text);
      expect(slack).toHaveLength(2);
      expect(slack[0]).toMatch(/^\[LUMECAV 72-62-233-218\.sslip\.io\] veille du serveur\nALERTE sauvegarde_db : /);
      expect(slack[1]).toMatch(/\nRETOUR A LA NORMALE sauvegarde_db : /);
      const argv = [...lignes('CURLARGV'), ...syslog, ...bloc('DOCKER')].join('\n');
      expect(argv).not.toContain('SECRETWEBHOOK');

      // The database: every run, one veille_noter per check, values as psql variables.
      const ecritures = bloc('DOCKER').filter((l) => l.includes('cle='));
      expect(ecritures).toHaveLength(5);
      expect(ecritures[0]).toContain('|-v|cle=sauvegarde_db|-v|etat=ok|-v|titre=Sauvegarde de la base|-v|detail=');
      expect(ecritures[2]).toContain('|-v|cle=sauvegarde_db|-v|etat=alerte|-v|titre=Sauvegarde de la base trop ancienne|');
      expect(bloc('STDIN')).toEqual(Array(5).fill("select app.veille_noter(:'cle', :'etat', :'titre', :'detail');"));
    },
  );

  it("n8n arrêté pour sa sauvegarde nocturne n'est pas une alerte ; arrêté sans elle, si", { timeout: 120_000 }, () => {
    const commande = `cat > /tmp/v.sh
mkdir -p /tmp/b /tmp/n8n /tmp/bin
cat > /tmp/bin/docker <<'FIN'
#!/bin/bash
case "$1" in
  ps) printf 'a\\nb\\nc\\n' ;;
  inspect) printf '/supabase-db running always -\\n/n8n exited unless-stopped -\\n/n8n-runners running unless-stopped -\\n' ;;
  *) exit 1 ;;
esac
FIN
chmod +x /tmp/bin/docker
export PATH=/tmp/bin:$PATH LUMECAV_VEILLE_CONF=/nonexistent LUMECAV_BACKUP_DIR=/tmp/b VEILLE_ETAT_DIR=/tmp/etat
export LUMECAV_N8N_DIR=/tmp/n8n VEILLE_CONTENEURS=supabase-db VEILLE_N8N_URL=http://127.0.0.1:9/x VEILLE_N8N_REESSAI_S=0
echo SANS; bash /tmp/v.sh --verbeux --seulement conteneurs,lecture_ocr
echo 'sleep 30' > /tmp/n8n/backup.sh
# A process that only names the script (a pager, an editor) is not a backup.
tail -f /tmp/n8n/backup.sh > /dev/null &
sleep 1
echo LECTURE; bash /tmp/v.sh --verbeux --seulement conteneurs,lecture_ocr
bash /tmp/n8n/backup.sh &
sleep 1
echo PENDANT; bash /tmp/v.sh --verbeux --seulement conteneurs,lecture_ocr
kill $(jobs -p) 2>/dev/null; true`;
    const sortie = execFileSync(
      'docker',
      ['run', '--rm', '-i', '--network', 'none', '--entrypoint', 'bash', IMAGE, '-c', commande],
      { input: SCRIPT, encoding: 'utf8' },
    );
    const [avant, pendant] = sortie.split('PENDANT');
    const [sans, lecture] = (avant ?? '').split('LECTURE');
    for (const texte of [sans, lecture]) {
      expect(texte).toMatch(/^alerte\s+conteneurs\s+Conteneur arrêté ou malade : n8n exited$/m);
      expect(texte).toMatch(/^alerte\s+lecture_ocr\s+n8n ne répond pas/m);
    }
    expect(pendant).toMatch(/^ok\s+conteneurs\s+Conteneurs : 3 conteneurs, n8n arrêté pour sa sauvegarde nocturne/m);
    expect(pendant).toMatch(/^ignoré\s+lecture_ocr\s+n8n arrêté pour sa sauvegarde nocturne/m);
  });
});

// ------------------------------------------- the daily jobs query, on the local database

/** The query verif_taches_quotidiennes sends, as the script holds it. */
const REQUETE_TACHES = (() => {
  const debut = SCRIPT.indexOf('verif_taches_quotidiennes() {');
  const corps = SCRIPT.slice(debut);
  return corps.slice(corps.indexOf("<<'SQL'") + corps.slice(corps.indexOf("<<'SQL'")).indexOf('\n') + 1, corps.indexOf('\nSQL\n'));
})();

/**
 * Runs that query in a transaction that is rolled back, on the shared local database, after
 * `preparation` (real clock on, cron.job_run_details rows of the daily job replaced).
 */
function taches(preparation: string): string {
  const sql = `begin;
update app.horloge set reel = true;
delete from cron.job_run_details where jobid = (select jobid from cron.job where jobname = 'lumecav_jobs_quotidiens');
${preparation}
${REQUETE_TACHES}
rollback;
`;
  return execFileSync('docker', ['exec', '-i', 'supabase_db_Lumecav', 'psql', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'postgres'], {
    input: sql,
    encoding: 'utf8',
  }).trim();
}
// runid given by hand (negative, never a real one): postgres may not use cron's sequence.
let runid = 0;
const RUN = (statut: string, debut: string, fin: string | null) =>
  `insert into cron.job_run_details (runid, jobid, status, start_time, end_time)
   values (${--runid}, (select jobid from cron.job where jobname = 'lumecav_jobs_quotidiens'), '${statut}',
           now() - interval '${debut}', ${fin ? `now() - interval '${fin}'` : 'null'});`;

describe('verif_taches_quotidiennes : la requête (base locale, transaction annulée)', () => {
  it("une exécution en cours à 04:00 n'est pas un échec : la dernière terminée compte", () => {
    expect(REQUETE_TACHES).toContain("d.status in ('succeeded', 'failed')");
    const r = taches(`${RUN('succeeded', '24 hours', '23 hours 59 minutes')} ${RUN('running', '1 minute', null)}`);
    expect(r).toMatch(/^succeeded\|\d+$/);
    expect(Math.round(Number(r.split('|')[1]) / 3600)).toBe(24);
  });

  it('un échec terminé reste un échec, une première exécution en cours est ignorée, aucune : jamais', () => {
    expect(taches(`${RUN('succeeded', '25 hours', '25 hours')} ${RUN('failed', '1 hour', '1 hour')}`)).toMatch(/^failed\|/);
    expect(taches(RUN('starting', '10 seconds', null))).toBe('en_cours');
    expect(taches('')).toBe('jamais');
  });
});
