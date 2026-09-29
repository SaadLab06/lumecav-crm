/**
 * 0730: the Slack drain (docs/gaps.md P0-1). The n8n workflow reserves rows with
 * public.notif_reserver, posts them, then reports Slack's answer with public.notif_marquer; this
 * file checks the database half without Slack or n8n.
 *
 * Each case runs inside a transaction that is rolled back, through the local db container,
 * as tests/horloge.test.ts does, so the switch, the channel map and the outbox are left as
 * they were. pg_temp.essai runs one statement as a given caller and returns its value, or
 * 'ERR:<sqlstate>:<message>' instead of aborting the transaction. 'notif' runs as the role
 * n8n connects with (lumecav_notif), which postgres may only become after the in-transaction
 * `grant lumecav_notif to postgres` below (rolled back with the rest).
 *
 * Every case starts from app.slack_activer(), which gives up whatever the local database
 * already had queued, so the rows a case inserts are the only pending ones.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ligneEtatSlack, resumeEtatSlack } from '@/hooks/slack';
import type { EtatSlack } from '@/hooks/slack';

const LUKASZ = '11111111-1111-4111-8111-111111111111';
const JAY = '55555555-5555-4555-8555-555555555555';
const ADMIN = '66666666-6666-4666-8666-666666666666';
const LIGNE_A = 'a7300000-0000-4000-8000-00000000000a';
const LIGNE_B = 'a7300000-0000-4000-8000-00000000000b';
/** The link a #produits row of line A ends with (screen K, the product sheet). */
const FICHE_A = ` // <https://crm.example.test/produits?ligne=${LIGNE_A}|Ouvrir la fiche>`;

const ESSAI = `
grant lumecav_notif to postgres;
create function pg_temp.essai(p_uid text, p_sql text) returns text language plpgsql as $f$
declare v text;
begin
  if p_uid = 'postgres' then
    null;
  elsif p_uid in ('anon', 'service_role', 'notif') then
    -- What PostgREST does for a JWT carrying only a role (the n8n token has no sub).
    perform set_config('request.jwt.claims', json_build_object('role',
      case p_uid when 'notif' then 'lumecav_notif' else p_uid end)::text, true);
    perform set_config('role', case p_uid when 'notif' then 'lumecav_notif' else p_uid end, true);
  else
    perform set_config('request.jwt.claims',
      json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', 'aal2')::text, true);
    perform set_config('role', 'authenticated', true);
  end if;
  begin
    execute p_sql into v;
  exception when others then
    v := 'ERR:' || sqlstate || ':' || sqlerrm;
  end;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  return v;
end $f$;`;

/** Runs `corps` as postgres in a rolled-back transaction; returns every output line prefixed `R:`. */
function sql(corps: string): string[] {
  const sortie = execFileSync(
    'docker',
    ['exec', '-i', 'supabase_db_Lumecav', 'psql', '-U', 'postgres', '-tA', '-q', '-v', 'ON_ERROR_STOP=1'],
    { input: `begin;\n${ESSAI}\n${corps}\nrollback;\n`, encoding: 'utf8' },
  );
  return sortie
    .split('\n')
    .map((s) => s.trim())
    .filter((s) => s.startsWith('R:'))
    .map((s) => s.slice(2));
}

function essai(cle: string, uid: string, requete: string): string {
  return `select 'R:${cle}=' || coalesce(pg_temp.essai('${uid}', $q$${requete}$q$), '<null>');`;
}

function valeur(lignes: string[], cle: string): string | undefined {
  return lignes.find((l) => l.startsWith(cle + '='))?.slice(cle.length + 1);
}

/** The four channels, two mapped mentions (@Lukasz and @Gauthier stay unmapped). */
const CONFIG = `
delete from app.slack_reglage;
delete from app.slack_canal;
delete from app.slack_membre;
insert into app.slack_canal values ('#achats', 'C0ACHATS1'), ('#reception', 'C0RECEP01'),
  ('#produits', 'C0PROD001'), ('#stock', 'C0STOCK01');
insert into app.slack_membre values ('@Karol', '<@U0KAROL1>'), ('@LUMECAV', '<!subteam^S0LUMECAV>');`;
const ACTIVER = `${CONFIG} select app.slack_activer('https://crm.example.test/');`;

const uuid = (n: number) => `a7300000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** One outbox row, `age` seconds old, as app.notifier writes it. */
function notif(
  n: number,
  age: number,
  o: { canal?: string; mention?: string[]; titre?: string; lignes?: string[]; cmd?: string; rec?: string; ligne?: string } = {},
): string {
  const tableau = (xs: string[]) => `array[${xs.map((x) => `$t$${x}$t$`).join(', ')}]::text[]`;
  return `insert into public.notification (id, col, canal, mention, titre, lignes, cmd_id, reception_id, ligne_id, created_at)
    values ('${uuid(n)}', '${n}', '${o.canal ?? '#stock'}', ${tableau(o.mention ?? [])}, $t$${o.titre ?? 'Titre ' + n}$t$,
            ${tableau(o.lignes ?? [])}, ${o.cmd ? `'${o.cmd}'` : 'null'}, ${o.rec ? `'${o.rec}'` : 'null'},
            ${o.ligne ? `'${o.ligne}'` : 'null'}, now() - interval '${age} seconds');`;
}

/** `n|channel|thread_ts|racine` per reserved row, in the order the function returned them. */
const RESERVER = (cle: string, max = 20) => `
select 'R:${cle}=' || coalesce((select string_agg(right(r.id::text, 3) || '|' || r.channel || '|'
    || coalesce(r.thread_ts, '-') || '|' || r.racine, ',' order by r.o)
  from public.notif_reserver(${max}) with ordinality r(id, channel, texte, thread_ts, racine, o)), '<rien>');`;
/** The rendered text of each reserved row, newlines shown as ' // '. */
const TEXTES = (cle: string) => `
select 'R:${cle}:' || right(r.id::text, 3) || '=' || replace(r.texte, E'\\n', ' // ')
  from public.notif_reserver(20) r;`;
const ETAT = (cle: string, n: number) => `
select 'R:${cle}=' || coalesce(tentatives::text, '?') || '|' || (sent_at is not null) || '|' || (abandonne_le is not null)
  || '|' || coalesce(erreur, '-') || '|' || coalesce(round(extract(epoch from reserve_jusqu_a - now()) / 60)::text, '-')
  || '|' || driver || '|' || coalesce(slack_ts, '-')
  from public.notification where id = '${uuid(n)}';`;
/** The call expression, to put after `select 'R:cle=' || `. */
const MARQUER = (n: number, ok: boolean, ts = 'null', channel = 'null', erreur = 'null') =>
  `public.notif_marquer('${uuid(n)}', ${ok}, ${ts}, ${channel}, ${erreur});`;

describe('0730 éteint par défaut', () => {
  it("ne réserve rien et ne touche à rien tant que Slack n'est pas activé, même avec les canaux configurés", () => {
    const r = sql(`${CONFIG} ${notif(1, 60)}
      select 'R:actif=' || app.slack_actif();
      select 'R:avant=' || md5(string_agg(to_jsonb(n)::text, '' order by id)) from public.notification n;
      ${RESERVER('off')}
      select 'R:apres=' || md5(string_agg(to_jsonb(n)::text, '' order by id)) from public.notification n;
      insert into app.slack_reglage (actif) values (true) on conflict (id) do update set actif = true;
      ${RESERVER('on')}`);
    expect(valeur(r, 'actif')).toBe('false');
    expect(valeur(r, 'off')).toBe('<rien>');
    expect(valeur(r, 'apres')).toBe(valeur(r, 'avant'));
    // The switch alone (no slack_activer, so the backlog is sent too) is what turned it on.
    expect(valeur(r, 'on')).toContain('001|C0STOCK01|-|false');
  });
});

describe("0730 coupure d'urgence", () => {
  it('actif = false après la mise en service coupe tout ; actif = true reprend et envoie ce qui a attendu', () => {
    const r = sql(`${ACTIVER} ${notif(1, 30)}
      update app.slack_reglage set actif = false;
      select 'R:avant=' || md5(string_agg(to_jsonb(n)::text, '' order by id)) from public.notification n;
      ${RESERVER('coupe')}
      select 'R:apres=' || md5(string_agg(to_jsonb(n)::text, '' order by id)) from public.notification n;
      ${essai('etat', LUKASZ, `select (e ->> 'actif') || '|' || (e ->> 'active_le' is not null) || '|' || (e ->> 'en_attente') from public.slack_etat() e`)}
      update app.slack_reglage set actif = true;
      ${RESERVER('reprise')}
      ${ETAT('e1', 1)}`);
    expect(valeur(r, 'coupe')).toBe('<rien>');
    expect(valeur(r, 'apres')).toBe(valeur(r, 'avant'));
    expect(valeur(r, 'etat')).toBe('false|true|1');
    expect(valeur(r, 'reprise')).toBe('001|C0STOCK01|-|false');
    expect(valeur(r, 'e1')).toBe('1|false|false|-|5|log|-');
  });

  it("slack_activer après une coupure reprend aussi : n'abandonne rien, renvoie 0, garde l'adresse du CRM", () => {
    const r = sql(`${ACTIVER} ${notif(1, 3600)}
      update app.slack_reglage set actif = false;
      select 'R:activer=' || app.slack_activer();
      select 'R:reglage=' || actif || '|' || url_crm || '|' || (active_le is not null) from app.slack_reglage;
      ${ETAT('e1', 1)}
      ${RESERVER('reprise')}`);
    expect(valeur(r, 'activer')).toBe('0');
    expect(valeur(r, 'reglage')).toBe('true|https://crm.example.test/|true');
    expect(valeur(r, 'e1')).toBe('0|false|false|-|-|log|-');
    expect(valeur(r, 'reprise')).toBe('001|C0STOCK01|-|false');
  });
});

describe('0730 rendu Slack', () => {
  it('mentions (reliées ou en clair), titre en gras, lignes échappées, lien vers le Parcours', () => {
    const r = sql(`${ACTIVER}
      ${notif(1, 60, { canal: '#reception', mention: ['@LUMECAV', '@Karol', '@Lukasz'], titre: 'Colis <en> route & co',
                       lignes: ['Fournisseur : A&B <@U999>', '  Tarmac · 8 kg'], cmd: 'CMD-2026-099' })}
      ${notif(2, 50, { canal: '#stock', mention: [], titre: 'Fin de variété proche', lignes: ['Réf. CBDOO : AMNESIA'] })}
      ${notif(3, 40, { canal: '#reception', mention: ['@LUMECAV'], titre: 'Colis reçu', rec: 'REC-2026-007' })}
      ${TEXTES('t')}`);
    expect(valeur(r, 't:001')).toBe(
      '<!subteam^S0LUMECAV> <@U0KAROL1> @Lukasz *Colis &lt;en&gt; route &amp; co* // Fournisseur : A&amp;B &lt;@U999&gt;'
        + ' //   Tarmac · 8 kg // <https://crm.example.test/parcours/CMD-2026-099|Ouvrir CMD-2026-099>',
    );
    // No order and no parcel: no link. No mention: the title opens the message.
    expect(valeur(r, 't:002')).toBe('*Fin de variété proche* // Réf. CBDOO : AMNESIA');
    expect(valeur(r, 't:003')).toBe(
      '<!subteam^S0LUMECAV> *Colis reçu* // <https://crm.example.test/parcours/REC-2026-007|Ouvrir REC-2026-007>',
    );
  });

  it("#produits d'une ligne : lien vers sa fiche produit (écran K) ; ailleurs, toujours le Parcours", () => {
    const r = sql(`${ACTIVER}
      ${notif(1, 60, { canal: '#produits', mention: ['@Gauthier'], titre: 'Nouveau produit', lignes: ['Nom proposé : Amnesia'],
                       cmd: 'CMD-2026-099', ligne: LIGNE_A })}
      ${notif(2, 50, { canal: '#reception', titre: 'Litige', cmd: 'CMD-2026-099', ligne: LIGNE_B })}
      ${notif(3, 40, { canal: '#produits', titre: 'Sans ligne', cmd: 'CMD-2026-099' })}
      ${TEXTES('t')}`);
    expect(valeur(r, 't:001')).toBe('@Gauthier *Nouveau produit* // Nom proposé : Amnesia' + FICHE_A);
    expect(valeur(r, 't:002')).toBe('*Litige* // <https://crm.example.test/parcours/CMD-2026-099|Ouvrir CMD-2026-099>');
    expect(valeur(r, 't:003')).toBe('*Sans ligne* // <https://crm.example.test/parcours/CMD-2026-099|Ouvrir CMD-2026-099>');
  });

  it("sans url_crm, pas de lien", () => {
    const r = sql(`${CONFIG} select app.slack_activer();
      ${notif(1, 60, { canal: '#achats', titre: 'Devis reçu', cmd: 'CMD-2026-099' })}
      ${TEXTES('t')}`);
    expect(valeur(r, 't:001')).toBe('*Devis reçu*');
  });
});

describe('0730 réservation', () => {
  it("le plus ancien d'abord, jamais un canal sans correspondance, au plus p_max", () => {
    const r = sql(`${ACTIVER}
      ${notif(1, 30)} ${notif(2, 90)} ${notif(3, 60, { canal: '#alertes' })} ${notif(4, 10, { canal: '#achats' })}
      ${RESERVER('deux', 2)}
      ${RESERVER('reste')}
      ${ETAT('e3', 3)}`);
    expect(valeur(r, 'deux')).toBe('002|C0STOCK01|-|false,001|C0STOCK01|-|false');
    expect(valeur(r, 'reste')).toBe('004|C0ACHATS1|-|false');
    // #alertes has no Slack channel: never reserved, still pending.
    expect(valeur(r, 'e3')).toBe('0|false|false|-|-|log|-');
  });

  it('un bail de 5 minutes : la ligne réservée ne revient pas, puis revient une fois le bail échu', () => {
    const r = sql(`${ACTIVER} ${notif(1, 60)}
      ${RESERVER('un')}
      ${ETAT('bail', 1)}
      ${RESERVER('deux')}
      update public.notification set reserve_jusqu_a = now() - interval '1 second' where id = '${uuid(1)}';
      ${RESERVER('trois')}
      ${ETAT('apres', 1)}`);
    expect(valeur(r, 'un')).toBe('001|C0STOCK01|-|false');
    expect(valeur(r, 'bail')).toBe('1|false|false|-|5|log|-');
    expect(valeur(r, 'deux')).toBe('<rien>');
    expect(valeur(r, 'trois')).toBe('001|C0STOCK01|-|false');
    expect(valeur(r, 'apres')?.split('|')[0]).toBe('2');
  });

  it('sans aucune réponse : bail de 5, 10 puis 20 minutes, abandonnée après la 3e réservation', () => {
    const echu = `update public.notification set reserve_jusqu_a = now() - interval '1 second' where id = '${uuid(1)}';`;
    const r = sql(`${ACTIVER} ${notif(1, 60)}
      ${RESERVER('r1')} ${ETAT('e1', 1)} ${echu}
      ${RESERVER('r2')} ${ETAT('e2', 1)} ${echu}
      ${RESERVER('r3')} ${ETAT('e3', 1)} ${echu}
      ${RESERVER('r4')} ${ETAT('e4', 1)}`);
    for (const k of ['r1', 'r2', 'r3']) expect(valeur(r, k), k).toBe('001|C0STOCK01|-|false');
    expect(valeur(r, 'e1')).toBe('1|false|false|-|5|log|-');
    expect(valeur(r, 'e2')).toBe('2|false|false|-|10|log|-');
    expect(valeur(r, 'e3')).toBe('3|false|false|-|20|log|-');
    expect(valeur(r, 'r4')).toBe('<rien>');
    expect(valeur(r, 'e4')).toBe('3|false|true|aucune réponse après 3 essais|-|log|-');
  });

  it("un canal jamais relié : attend un jour, puis abandonné (canal Slack non configuré) ; rien de tel Slack éteint", () => {
    const r = sql(`${ACTIVER}
      ${notif(1, 2 * 86400, { canal: '#alertes' })} ${notif(2, 3600, { canal: '#alertes' })} ${notif(3, 2 * 86400)}
      ${RESERVER('r')}
      ${ETAT('e1', 1)} ${ETAT('e2', 2)}
      ${essai('etat', LUKASZ, `select (e ->> 'sans_canal') || '|' || (e ->> 'abandonnes_7j') from public.slack_etat() e`)}
      update app.slack_reglage set actif = false;
      ${notif(4, 2 * 86400, { canal: '#alertes' })}
      ${RESERVER('off')}
      ${ETAT('e4', 4)}`);
    // An old row on a mapped channel is not concerned: it is sent.
    expect(valeur(r, 'r')).toBe('003|C0STOCK01|-|false');
    expect(valeur(r, 'e1')).toBe('0|false|true|canal Slack non configuré|-|log|-');
    expect(valeur(r, 'e2')).toBe('0|false|false|-|-|log|-');
    // Row 2 still waits (sans_canal); row 1 is reported among this week's abandoned rows.
    expect(valeur(r, 'etat')).toBe('1|1');
    expect(valeur(r, 'off')).toBe('<rien>');
    expect(valeur(r, 'e4')).toBe('0|false|false|-|-|log|-');
  });
});

describe('0730 fil produit (champ 44)', () => {
  it("le premier message d'une ligne ouvre le fil, les suivants attendent puis partent en réponse", () => {
    const r = sql(`${ACTIVER}
      ${notif(1, 90, { canal: '#produits', mention: ['@Lukasz', '@Gauthier'], titre: 'Nouveau produit', ligne: LIGNE_A, cmd: 'CMD-2026-099' })}
      ${notif(2, 60, { canal: '#produits', mention: ['@Gauthier'], titre: 'Thread #produits · Amnesia Haze', lignes: ['Nom validé'], ligne: LIGNE_A })}
      ${notif(3, 30, { canal: '#produits', mention: ['@Karol'], titre: 'Thread #produits · Amnesia Haze', lignes: ['Fiche rédigée'], ligne: LIGNE_A })}
      ${notif(4, 70, { canal: '#produits', mention: [], titre: 'Thread #produits · Tarmac', lignes: ['Fiche close'], ligne: LIGNE_B })}
      ${RESERVER('racines')}
      select 'R:fil_avant=' || count(*) from app.slack_fil where ligne_id in ('${LIGNE_A}', '${LIGNE_B}');
      select 'R:m1=' || ${MARQUER(1, true, "'1700000000.000100'", "'C0PROD001'")}
      select 'R:fil=' || channel_id || '|' || thread_ts from app.slack_fil where ligne_id = '${LIGNE_A}';
      ${TEXTES('t')}
      select 'R:m2=' || ${MARQUER(2, true, "'1700000000.000200'", "'C0PROD001'")}
      select 'R:fil_apres=' || channel_id || '|' || thread_ts from app.slack_fil where ligne_id = '${LIGNE_A}';
      ${ETAT('e2', 2)}`);
    // Line A: only its oldest row (the root); line B's only row is its own root.
    expect(valeur(r, 'racines')).toBe('001|C0PROD001|-|true,004|C0PROD001|-|true');
    expect(valeur(r, 'fil_avant')).toBe('0');
    expect(valeur(r, 'm1')).toBe('envoyé');
    expect(valeur(r, 'fil')).toBe('C0PROD001|1700000000.000100');
    // Replies: the thread ts, no 'Thread ...' title. Line B's root is still leased.
    expect(valeur(r, 't:002')).toBe('@Gauthier // Nom validé' + FICHE_A);
    expect(valeur(r, 't:003')).toBe('<@U0KAROL1> // Fiche rédigée' + FICHE_A);
    expect(r.filter((l) => l.startsWith('t:'))).toHaveLength(2);
    // A reply's own ts never replaces the thread.
    expect(valeur(r, 'm2')).toBe('envoyé');
    expect(valeur(r, 'fil_apres')).toBe('C0PROD001|1700000000.000100');
    expect(valeur(r, 'e2')).toBe('1|true|false|-|-|slack|1700000000.000200');
  });

  it("la réponse porte le thread_ts, et une racine sans 'Nouveau produit' prend le nom du produit pour titre", () => {
    const r = sql(`${ACTIVER}
      ${notif(1, 90, { canal: '#produits', mention: ['@Karol'], titre: 'Thread #produits · Amnesia Haze', lignes: ['Photos OK'], ligne: LIGNE_A })}
      ${TEXTES('racine')}
      select 'R:m1=' || ${MARQUER(1, true, "'1700000000.000100'", "'C0PROD001'")}
      ${notif(2, 10, { canal: '#produits', mention: [], titre: 'Thread #produits · Amnesia Haze', lignes: ['Fiche close'], ligne: LIGNE_A })}
      ${RESERVER('reponse')}`);
    expect(valeur(r, 'racine:001')).toBe('<@U0KAROL1> *Amnesia Haze* // Photos OK' + FICHE_A);
    expect(valeur(r, 'reponse')).toBe('002|C0PROD001|1700000000.000100|false');
  });

  it('une réponse part dans le canal de sa racine, même après que #produits a été relié ailleurs', () => {
    const r = sql(`${ACTIVER}
      ${notif(1, 90, { canal: '#produits', titre: 'Nouveau produit', ligne: LIGNE_A })}
      ${RESERVER('racine')}
      select 'R:m1=' || ${MARQUER(1, true, "'1700000000.000100'", "'C0PROD001'")}
      update app.slack_canal set channel_id = 'C0PRODNEW' where canal = '#produits';
      ${notif(2, 10, { canal: '#produits', titre: 'Thread #produits · Amnesia', lignes: ['Fiche close'], ligne: LIGNE_A })}
      ${notif(3, 5, { canal: '#produits', titre: 'Nouveau produit', ligne: LIGNE_B })}
      ${RESERVER('apres')}`);
    expect(valeur(r, 'racine')).toBe('001|C0PROD001|-|true');
    expect(valeur(r, 'm1')).toBe('envoyé');
    // The reply follows its thread; a new product opens its thread in the new channel.
    expect(valeur(r, 'apres')).toBe('002|C0PROD001|1700000000.000100|false,003|C0PRODNEW|-|true');
  });
});

describe('0730 échecs', () => {
  it('une erreur est gardée et réessayée plus tard, puis abandonnée au 8e essai', () => {
    const r = sql(`${ACTIVER} ${notif(1, 60)}
      ${RESERVER('un')}
      select 'R:m1=' || ${MARQUER(1, false, 'null', 'null', "'fatal_error'")}
      ${ETAT('e1', 1)}
      update public.notification set tentatives = 8, reserve_jusqu_a = now() where id = '${uuid(1)}';
      select 'R:m8=' || ${MARQUER(1, false, 'null', 'null', "'fatal_error'")}
      ${ETAT('e8', 1)}
      update public.notification set reserve_jusqu_a = null where id = '${uuid(1)}';
      ${RESERVER('jamais')}`);
    expect(valeur(r, 'm1')).toBe('réessai');
    expect(valeur(r, 'e1')).toBe('1|false|false|fatal_error|2|log|-');
    expect(valeur(r, 'm8')).toBe('abandonné');
    expect(valeur(r, 'e8')).toBe('8|false|true|fatal_error|-|log|-');
    expect(valeur(r, 'jamais')).toBe('<rien>');
  });

  it("une limite de débit ou une erreur de configuration Slack ne compte pas comme un essai", () => {
    const r = sql(`${ACTIVER} ${notif(1, 60)} ${notif(2, 50)}
      ${RESERVER('deux')}
      select 'R:m1=' || ${MARQUER(1, false, 'null', 'null', "'ratelimited'")}
      select 'R:m2=' || ${MARQUER(2, false, 'null', 'null', "'not_in_channel'")}
      ${ETAT('e1', 1)} ${ETAT('e2', 2)}`);
    expect(valeur(r, 'deux')).toBe('001|C0STOCK01|-|false,002|C0STOCK01|-|false');
    expect(valeur(r, 'm1')).toBe('réessai');
    expect(valeur(r, 'm2')).toBe('réessai');
    expect(valeur(r, 'e1')).toBe('0|false|false|ratelimited|1|log|-');
    expect(valeur(r, 'e2')).toBe('0|false|false|not_in_channel|10|log|-');
  });

  it("réservée 8 fois sans succès : abandonnée à la réservation suivante ; à 7 après un échec répondu, encore réessayée", () => {
    const r = sql(`${ACTIVER} ${notif(1, 60)} ${notif(2, 50)}
      update public.notification set tentatives = 8, erreur = 'fatal_error', reserve_jusqu_a = now() - interval '1 second'
       where id = '${uuid(1)}';
      update public.notification set tentatives = 7, erreur = 'fatal_error', reserve_jusqu_a = now() - interval '1 second'
       where id = '${uuid(2)}';
      ${RESERVER('r')}
      ${ETAT('e1', 1)} ${ETAT('e2', 2)}`);
    expect(valeur(r, 'r')).toBe('002|C0STOCK01|-|false');
    // The last error Slack gave is kept; an answered failure keeps the plain 5-minute lease.
    expect(valeur(r, 'e1')).toBe('8|false|true|fatal_error|-|log|-');
    expect(valeur(r, 'e2')).toBe('8|false|false|fatal_error|5|log|-');
  });

  it('marquer une ligne inconnue ou déjà envoyée ne change rien', () => {
    const r = sql(`${ACTIVER} ${notif(1, 60)}
      select 'R:inconnu=' || public.notif_marquer('${uuid(999)}', true, '1.2', 'C0STOCK01', null);
      select 'R:ok=' || ${MARQUER(1, true, "'1.2'", "'C0STOCK01'")}
      select 'R:encore=' || ${MARQUER(1, false, 'null', 'null', "'fatal_error'")}
      ${ETAT('e1', 1)}`);
    expect(valeur(r, 'inconnu')).toBe('inconnu');
    expect(valeur(r, 'ok')).toBe('envoyé');
    expect(valeur(r, 'encore')).toBe('déjà envoyé');
    expect(valeur(r, 'e1')).toBe('0|true|false|-|-|slack|1.2');
  });
});

describe('0730 mise en service', () => {
  it("refuse sans canal, puis abandonne l'arriéré seulement et envoie ce qui arrive après", () => {
    const r = sql(`delete from app.slack_reglage; delete from app.slack_canal;
      ${notif(1, 3600)}
      ${essai('sans_canal', 'postgres', 'select app.slack_activer()::text')}
      ${CONFIG}
      select 'R:attente=' || count(*) from public.notification where sent_at is null and abandonne_le is null;
      select 'R:activer=' || app.slack_activer('https://crm.example.test');
      select 'R:reste=' || count(*) from public.notification where sent_at is null and abandonne_le is null;
      ${ETAT('e1', 1)}
      ${notif(2, 0)}
      select 'R:encore=' || app.slack_activer();
      ${RESERVER('apres')}`);
    expect(valeur(r, 'sans_canal')).toBe('ERR:55000:Slack : aucun canal dans app.slack_canal, rien à activer');
    expect(Number(valeur(r, 'attente'))).toBeGreaterThanOrEqual(1);
    expect(valeur(r, 'activer')).toBe(valeur(r, 'attente'));
    expect(valeur(r, 'reste')).toBe('0');
    expect(valeur(r, 'e1')).toBe('0|false|true|antérieur à la mise en service Slack|-|log|-');
    // Already on: a second call gives nothing up, and the new row goes out.
    expect(valeur(r, 'encore')).toBe('0');
    expect(valeur(r, 'apres')).toBe('002|C0STOCK01|-|false');
  });
});

describe('0730 droits', () => {
  it("lumecav_notif : pas de connexion directe, joignable par PostgREST, les deux RPC du drain et rien d'autre", () => {
    const r = sql(`${ACTIVER} ${notif(1, 60)}
      select 'R:role=' || rolcanlogin || '|' || pg_has_role('authenticator', 'lumecav_notif', 'member')
        || '|' || rolsuper || rolcreaterole || rolcreatedb || rolbypassrls
        from pg_roles where rolname = 'lumecav_notif';
      select 'R:fonctions=' || string_agg(p.pronamespace::regnamespace || '.' || p.proname
               || '(' || pg_get_function_identity_arguments(p.oid) || ')', ',' order by p.proname)
        from pg_proc p
       where p.pronamespace in ('public'::regnamespace, 'app'::regnamespace)
         and has_function_privilege('lumecav_notif', p.oid, 'execute');
      -- The schemas PostgREST exposes (public, storage, graphql_public) plus app.
      select 'R:schemas=' || string_agg(n || ':' || has_schema_privilege('lumecav_notif', n, 'usage'), ',' order by n)
        from unnest(array['app', 'graphql_public', 'storage']) n;
      select 'R:tables=' || count(*) from pg_class c
       where c.relnamespace in ('public'::regnamespace, 'app'::regnamespace, 'storage'::regnamespace)
         and c.relkind in ('r', 'v', 'm', 'p')
         and (has_table_privilege('lumecav_notif', c.oid, 'select') or has_table_privilege('lumecav_notif', c.oid, 'insert')
              or has_table_privilege('lumecav_notif', c.oid, 'update') or has_table_privilege('lumecav_notif', c.oid, 'delete'));
      ${essai('reserver', 'notif', 'select count(*)::text from public.notif_reserver(20)')}
      ${essai('marquer', 'notif', `select public.notif_marquer('${uuid(1)}', true, '1.5', 'C0STOCK01', null)`)}
      ${essai('lire', 'notif', 'select count(*)::text from public.notification')}
      ${essai('ecrire', 'notif', `update public.notification set sent_at = now() where id = '${uuid(1)}' returning 'x'`)}
      ${essai('retour', 'notif', 'select public.retour()')}
      ${essai('etat', 'notif', 'select public.slack_etat()::text')}
      ${essai('activer', 'notif', 'select app.slack_activer()::text')}
      ${essai('canal', 'notif', 'select count(*)::text from app.slack_canal')}`);
    expect(valeur(r, 'role')).toBe('false|true|falsefalsefalsefalse');
    expect(valeur(r, 'fonctions')).toBe(
      'public.notif_marquer(p_id uuid, p_ok boolean, p_ts text, p_channel text, p_erreur text),'
        + 'public.notif_reserver(p_max integer)',
    );
    expect(valeur(r, 'schemas')).toBe('app:false,graphql_public:false,storage:false');
    expect(valeur(r, 'tables')).toBe('0');
    expect(valeur(r, 'reserver')).toBe('1');
    expect(valeur(r, 'marquer')).toBe('envoyé');
    for (const cle of ['lire', 'ecrire', 'retour', 'etat', 'activer', 'canal']) {
      expect(valeur(r, cle), cle).toMatch(/^ERR:42501:/);
    }
  });

  it("aucun rôle client, ni service_role, n'exécute le drain ou la mise en service", () => {
    const r = sql(`
      select 'R:acl=' || r || ':' || f || '=' || has_function_privilege(r, f, 'execute')
        from unnest(array['anon', 'authenticated', 'service_role']) r,
             unnest(array['public.notif_reserver(integer)', 'public.notif_marquer(uuid,boolean,text,text,text)',
                          'app.slack_activer(text)', 'public.slack_etat()']) f;
      ${essai('jay', JAY, 'select count(*)::text from public.notif_reserver(20)')}
      ${essai('admin', ADMIN, `select public.notif_marquer('${uuid(1)}', true, '1', 'C0STOCK01', null)`)}
      ${essai('anon', 'anon', 'select count(*)::text from public.notif_reserver(20)')}
      ${essai('service', 'service_role', 'select count(*)::text from public.notif_reserver(20)')}`);
    expect(r.filter((l) => l.startsWith('acl='))).toEqual([
      'acl=anon:public.notif_reserver(integer)=false',
      'acl=anon:public.notif_marquer(uuid,boolean,text,text,text)=false',
      'acl=anon:app.slack_activer(text)=false',
      'acl=anon:public.slack_etat()=false',
      'acl=authenticated:public.notif_reserver(integer)=false',
      'acl=authenticated:public.notif_marquer(uuid,boolean,text,text,text)=false',
      'acl=authenticated:app.slack_activer(text)=false',
      'acl=authenticated:public.slack_etat()=true',
      'acl=service_role:public.notif_reserver(integer)=false',
      'acl=service_role:public.notif_marquer(uuid,boolean,text,text,text)=false',
      'acl=service_role:app.slack_activer(text)=false',
      'acl=service_role:public.slack_etat()=true',
    ]);
    for (const cle of ['jay', 'admin', 'anon', 'service']) {
      expect(valeur(r, cle), cle).toMatch(/^ERR:42501:/);
    }
  });

  it("slack_etat : refusé à Jay, répond à Lukasz et à Admin avec les compteurs", () => {
    const r = sql(`${ACTIVER}
      ${notif(1, 60)} ${notif(2, 50, { canal: '#alertes' })} ${notif(3, 40)} ${notif(4, 30)}
      select public.notif_marquer('${uuid(3)}', false, null, null, 'not_in_channel');
      select public.notif_marquer('${uuid(4)}', true, '1.7', 'C0STOCK01', null);
      ${essai('jay', JAY, 'select public.slack_etat()::text')}
      ${essai('anon', 'anon', 'select public.slack_etat()::text')}
      ${essai('lukasz', LUKASZ, `select (e - 'dernier_envoi' - 'active_le')::text || '|' || (e ? 'dernier_envoi')
                                        || '|' || (e ->> 'active_le' is not null) from public.slack_etat() e`)}
      ${essai('admin', ADMIN, `select (e ->> 'en_attente') || '|' || (e ->> 'dernier_envoi' is not null) from public.slack_etat() e`)}`);
    expect(valeur(r, 'jay')).toBe('ERR:42501:Réservé au Journal (R)');
    expect(valeur(r, 'anon')).toMatch(/^ERR:42501:/);
    expect(valeur(r, 'lukasz')).toBe(
      '{"actif": true, "canaux": 4, "en_erreur": 1, "en_retard": 0, "en_attente": 3, "sans_canal": 1, "abandonnes_7j": 0}|true|true',
    );
    expect(valeur(r, 'admin')).toBe('3|true');
  });

  it("slack_etat : en retard = plus de 15 minutes sur un canal relié, sans erreur (personne ne vide la file)", () => {
    const r = sql(`${ACTIVER}
      ${notif(1, 20 * 60)} ${notif(2, 20 * 60, { canal: '#alertes' })} ${notif(3, 20 * 60)} ${notif(4, 14 * 60)}
      ${notif(5, 30 * 60)}
      select public.notif_marquer('${uuid(3)}', false, null, null, 'fatal_error');
      select public.notif_marquer('${uuid(5)}', true, '1.9', 'C0STOCK01', null);
      ${essai('etat', LUKASZ, `select (e ->> 'en_retard') || '|' || (e ->> 'en_erreur') || '|' || (e ->> 'en_attente') from public.slack_etat() e`)}`);
    // 1 counts; 2 is sans_canal, 3 is en_erreur, 4 is recent, 5 was delivered.
    expect(valeur(r, 'etat')).toBe('1|1|4');
  });
});

/*
 * The path n8n really takes: the gateway, then PostgREST switching to lumecav_notif on a JWT
 * that carries only that role (deploy/slack-install.sh signs the same claims on the VPS). The
 * local stack's well known demo secret and anon key (tests/rls.test.ts uses the same key) are
 * worthless anywhere else. Read-only: Slack is off locally, so the reserve returns [], and the
 * mark targets an id that does not exist.
 */
const API = 'http://127.0.0.1:54321';
const ANON_DEMO =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';
const SECRET_DEMO = 'super-secret-jwt-token-with-at-least-32-characters-long';

/** HS256 with Web Crypto (no @types/node here), the same claims slack-install.sh signs. */
async function jwt(claims: Record<string, unknown>): Promise<string> {
  const b64url = (octets: Uint8Array) =>
    btoa(String.fromCharCode(...octets)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const texte = (o: unknown) => b64url(new TextEncoder().encode(JSON.stringify(o)));
  const corps = `${texte({ alg: 'HS256', typ: 'JWT' })}.${texte(claims)}`;
  const cle = await crypto.subtle.importKey('raw', new TextEncoder().encode(SECRET_DEMO), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', cle, new TextEncoder().encode(corps)));
  return `${corps}.${b64url(signature)}`;
}

async function appel(chemin: string, jeton: string, corps?: unknown): Promise<{ statut: number; texte: string }> {
  const r = await fetch(`${API}/rest/v1/${chemin}`, {
    method: corps === undefined ? 'GET' : 'POST',
    headers: { apikey: ANON_DEMO, Authorization: `Bearer ${jeton}`, 'Content-Type': 'application/json' },
    body: corps === undefined ? undefined : JSON.stringify(corps),
  });
  return { statut: r.status, texte: await r.text() };
}

describe("0730 par l'API, comme n8n", () => {
  const maintenant = Math.floor(Date.now() / 1000);
  const NOTIF = jwt({ role: 'lumecav_notif', iss: 'supabase', iat: maintenant, exp: maintenant + 300 });
  const INCONNU = { p_id: '00000000-0000-4000-8000-000000000000', p_ok: true, p_ts: '1.1', p_channel: 'C0STOCK01' };

  it('le signataire du test reproduit la clé anon de démonstration (même secret que la pile)', async () => {
    const charge = ANON_DEMO.split('.')[1] ?? '';
    const claims = JSON.parse(atob(charge.replace(/-/g, '+').replace(/_/g, '/'))) as Record<string, unknown>;
    expect(await jwt(claims)).toBe(ANON_DEMO);
  });

  it('le jeton lumecav_notif appelle les deux RPC du drain', async () => {
    expect(await appel('rpc/notif_reserver', await NOTIF, { p_max: 1 })).toEqual({ statut: 200, texte: '[]' });
    expect(await appel('rpc/notif_marquer', await NOTIF, INCONNU)).toEqual({ statut: 200, texte: '"inconnu"' });
  });

  it("et rien d'autre : ni table, ni autre RPC", async () => {
    for (const [chemin, corps] of [
      ['notification?select=id', undefined],
      ['journal?select=id', undefined],
      ['rpc/retour', {}],
      ['rpc/slack_etat', {}],
    ] as const) {
      const r = await appel(chemin, await NOTIF, corps);
      expect(r.statut, chemin).toBeGreaterThanOrEqual(400);
      expect(r.texte, chemin).toContain('42501');
    }
  });

  it('la clé anon ne peut pas appeler le drain', async () => {
    const r = await appel('rpc/notif_reserver', ANON_DEMO, { p_max: 1 });
    expect(r.statut).toBeGreaterThanOrEqual(400);
    expect(r.texte).toContain('42501');
  });
});

describe("0730 ligne d'état du Journal", () => {
  const BASE: EtatSlack = {
    actif: false, active_le: null, canaux: 0, en_attente: 0, en_erreur: 0, sans_canal: 0, en_retard: 0, abandonnes_7j: 0,
    dernier_envoi: null,
  };
  const MAINTENANT = new Date('2026-09-28T12:00:00Z');

  it("éteint : gris, dit que rien n'est envoyé", () => {
    expect(resumeEtatSlack({ ...BASE, en_attente: 12 }, MAINTENANT)).toEqual({
      ton: 'gris', texte: "Slack pas encore branché : 12 messages en attente, rien n'est envoyé.",
    });
    expect(resumeEtatSlack({ ...BASE, en_attente: 1 }, MAINTENANT).texte).toBe(
      "Slack pas encore branché : 1 message en attente, rien n'est envoyé.",
    );
  });

  it("actif sans erreur : vert, avec l'heure de Paris du dernier envoi", () => {
    expect(resumeEtatSlack({ ...BASE, actif: true, canaux: 4, dernier_envoi: '2026-09-28T09:05:00+00:00' }, MAINTENANT))
      .toEqual({ ton: 'vert', texte: 'Slack actif, dernier envoi à 11:05.' });
    expect(resumeEtatSlack({ ...BASE, actif: true, canaux: 4, dernier_envoi: '2026-09-26T21:30:00+00:00' }, MAINTENANT).texte)
      .toBe('Slack actif, dernier envoi le 26/09 à 23:30.');
    expect(resumeEtatSlack({ ...BASE, actif: true, canaux: 4, en_attente: 2 }, MAINTENANT).texte)
      .toBe("Slack actif, aucun message envoyé pour l'instant, 2 en attente.");
  });

  it('actif avec erreurs, canal manquant ou abandons : orange', () => {
    expect(resumeEtatSlack({ ...BASE, actif: true, canaux: 4, en_erreur: 3, sans_canal: 1, abandonnes_7j: 2 }, MAINTENANT))
      .toEqual({
        ton: 'orange',
        texte: 'Slack : 3 messages en erreur, 1 message sans canal Slack configuré, 2 messages abandonnés ces 7 derniers jours.',
      });
    expect(resumeEtatSlack({ ...BASE, actif: true, canaux: 4, en_erreur: 1 }, MAINTENANT).ton).toBe('orange');
  });

  it("actif mais plus rien ne part depuis 15 minutes : orange, jamais un faux vert", () => {
    const dernier = '2026-09-28T09:05:00+00:00';
    expect(resumeEtatSlack({ ...BASE, actif: true, canaux: 4, en_attente: 6, en_retard: 5, dernier_envoi: dernier }, MAINTENANT))
      .toEqual({
        ton: 'orange',
        texte: "Slack : 5 messages en attente depuis plus de 15 minutes (l'envoi semble arrêté).",
      });
    expect(resumeEtatSlack({ ...BASE, actif: true, canaux: 4, en_attente: 1, en_retard: 1 }, MAINTENANT).texte)
      .toBe("Slack : 1 message en attente depuis plus de 15 minutes (l'envoi semble arrêté).");
    // Off: the backlog is old by nature, the line stays grey.
    expect(resumeEtatSlack({ ...BASE, en_attente: 6, en_retard: 6 }, MAINTENANT).ton).toBe('gris');
    // Waiting, but for less than 15 minutes: still green.
    expect(resumeEtatSlack({ ...BASE, actif: true, canaux: 4, en_attente: 2, dernier_envoi: dernier }, MAINTENANT))
      .toEqual({ ton: 'vert', texte: 'Slack actif, dernier envoi à 11:05, 2 en attente.' });
  });

  it("coupé après la mise en service : orange, jamais « pas encore branché »", () => {
    const coupe = { ...BASE, active_le: '2026-09-20T10:00:00+00:00', canaux: 4 };
    expect(resumeEtatSlack({ ...coupe, en_attente: 4 }, MAINTENANT)).toEqual({
      ton: 'orange', texte: "Slack coupé : 4 messages en attente, rien n'est envoyé.",
    });
    expect(resumeEtatSlack(coupe, MAINTENANT).texte).toBe("Slack coupé : aucun message en attente, rien n'est envoyé.");
    // Never switched on: still the grey line.
    expect(resumeEtatSlack({ ...BASE, canaux: 4, en_attente: 4 }, MAINTENANT).ton).toBe('gris');
  });

  it("la ligne du Journal : rien pendant le chargement, orange si l'état est illisible, jamais un vert périmé", () => {
    const vert = { ...BASE, actif: true, canaux: 4, dernier_envoi: '2026-09-28T09:05:00+00:00' };
    expect(ligneEtatSlack({ isError: false }, MAINTENANT)).toBeNull();
    const indisponible = { ton: 'orange', texte: "État de l'envoi Slack indisponible." };
    expect(ligneEtatSlack({ isError: true }, MAINTENANT)).toEqual(indisponible);
    // A failed refetch keeps the last data in TanStack Query: it is not shown.
    expect(ligneEtatSlack({ isError: true, data: vert }, MAINTENANT)).toEqual(indisponible);
    expect(ligneEtatSlack({ isError: false, data: vert }, MAINTENANT)).toEqual(resumeEtatSlack(vert, MAINTENANT));
  });
});

describe('0730 déploiement', () => {
  const migration = readFileSync(new URL('../supabase/migrations/0730_slack_envoi.sql', import.meta.url), 'utf8');
  const code = migration
    .split('\n')
    .filter((l) => !/^\s*--/.test(l))
    .join('\n');

  it("échoue vite derrière une sauvegarde plutôt que de bloquer la file : lock_timeout local avant l'ALTER TABLE", () => {
    const m = code.match(/^set local lock_timeout = '(\d+)s';$/m);
    expect(m).not.toBeNull();
    expect(Number(m?.[1])).toBeLessThanOrEqual(10);
    const delai = m?.index ?? -1;
    expect(delai).toBeLessThan(code.indexOf('alter table public.notification'));
    expect(delai).toBeLessThan(code.indexOf('create index if not exists notification_a_envoyer'));
    // Local to the file's own transaction (psql --single-transaction on the VPS), never session wide.
    expect(code).not.toMatch(/^\s*set (session )?lock_timeout/m);
  });
});

describe('0730 côté navigateur', () => {
  const journal = readFileSync(new URL('../src/screens/transverse/Journal.tsx', import.meta.url), 'utf8');
  const sources = import.meta.glob<string>(['../src/**/*.ts', '../src/**/*.tsx', '!../src/lib/types.generated.ts'], {
    query: '?raw',
    import: 'default',
    eager: true,
  });

  it("la ligne d'état n'est montée qu'après la garde de l'écran R (slack_etat refuse les autres)", () => {
    const garde = journal.indexOf("if (!peutVoir('R'))");
    const ligne = journal.indexOf('<EtatSlack />');
    expect(garde).toBeGreaterThan(0);
    expect(ligne).toBeGreaterThan(garde);
  });

  it("la ligne d'état reçoit toute la requête (erreur comprise), pas seulement ses données", () => {
    expect(journal).toContain('ligneEtatSlack(useSlackEtat())');
    expect(journal).not.toMatch(/\{\s*data\s*\}\s*=\s*useSlackEtat\(\)/);
  });

  it("le navigateur n'écrit jamais dans la file des messages Slack", () => {
    expect(Object.keys(sources).length).toBeGreaterThan(20);
    const fautifs = Object.entries(sources)
      .filter(([, texte]) => /from\(\s*['"]notification['"]\s*\)/.test(texte) || /rpc\(\s*['"]notif_/.test(texte))
      .map(([fichier]) => fichier);
    expect(fautifs).toEqual([]);
  });
});
