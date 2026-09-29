-- 0730_slack_envoi.sql
-- docs/gaps.md P0-1 (wave 14): the Slack drain for the notification outbox.
--
-- Every business RPC already queues its Slack message in public.notification inside its
-- own transaction (0007, app.notifier in 0200). Nothing ever delivered them: the browser
-- LogDriver only printed to the console. This file is the server half of the delivery; the
-- other half is the n8n workflow deploy/n8n/workflows/slack-envoi.json, which every minute
--   1. calls public.notif_reserver(20): up to 20 rows, oldest first, rendered as Slack
--      mrkdwn, each leased for 5 minutes so two runs never post the same row,
--   2. posts each one to chat.postMessage (bot token in an n8n credential, never here),
--   3. calls public.notif_marquer(id, ok, ts, channel, error) with Slack's answer.
--
-- n8n calls the two functions through the API gateway (http://kong:8000/rest/v1/rpc/...),
-- as the role lumecav_notif, with a JWT deploy/slack-install.sh signs on the VPS. The role
-- is NOLOGIN: it never opens a database session of its own. A direct login would inherit
-- what the platform grants PUBLIC outside our schemas (INSERT on net.http_request_queue,
-- i.e. arbitrary outbound HTTP from the database, and most pgsodium functions), which
-- postgres cannot revoke; through PostgREST it reaches only the exposed RPCs it may execute,
-- and it may execute exactly these two. No table, no other RPC (app.role() is NULL for it).
--
-- Switched OFF by default: with no row in app.slack_reglage (or actif false) the reserve
-- returns nothing, so applying this file changes nothing in production. Going live is
-- `select app.slack_activer('https://<crm host>');` as postgres, once app.slack_canal holds
-- the channel ids. The first activation skips the backlog queued before that moment (owner
-- default, wave 14) instead of flooding the channels. Kill switch:
-- `update app.slack_reglage set actif = false;`. Setting it back to true, or calling
-- slack_activer again, resumes and sends what queued meanwhile (nothing is skipped then).
--
-- Spec: v2-58 line 199 (four channels, one thread per new product), step 63 ("Crée le
-- Thread Slack produit" 44) and line 1200 (a message in that thread at every change of the
-- product sheet). The #produits rows carry ligne_id: the oldest pending one of a line opens
-- the thread, the others wait for it and are then posted as replies (app.slack_fil).
--
-- Re-appliable: add column if not exists, create table if not exists, create or replace.

-- The ALTER TABLE below needs an exclusive lock on the outbox every business RPC writes to.
-- Behind a pg_dump (the nightly backup, the restore drill) it would wait, and every CRM
-- write queueing a message would wait behind it. Fail fast instead: the deploy applies each
-- file in its own transaction (remote-install.sh, psql --single-transaction), so a timeout
-- rolls this file back whole and the deploy is simply run again. Local to this transaction.
set local lock_timeout = '5s';

/* ---------- 1. delivery state, on the outbox row itself ---------- */

-- Columns on notification rather than a side table: deploy/nettoyage-test.sql deletes the
-- outbox rows of test orders and fingerprints every kept row of public and app, so a side
-- table with a cascading key would make that cleanup refuse.
alter table public.notification add column if not exists tentatives      smallint not null default 0;
alter table public.notification add column if not exists reserve_jusqu_a timestamptz;
alter table public.notification add column if not exists slack_ts        text;
alter table public.notification add column if not exists abandonne_le    timestamptz;

comment on column public.notification.tentatives is
  'How many times the Slack drain reserved this row (0730). A rate limit or a setup error (bad token, bot not in the channel) is not counted.';
comment on column public.notification.reserve_jusqu_a is
  'Lease of the Slack drain (0730): while in the future, no other run takes the row. After a failure, the retry time.';
comment on column public.notification.slack_ts is
  'Slack message ts returned by chat.postMessage once delivered (0730).';
comment on column public.notification.abandonne_le is
  'Set when the drain gave up (8 failed tries, 3 reservations with no answer, or a channel still unmapped after a day) or when the row was queued before Slack was first switched on (app.slack_activer). Never sent after that.';

create index if not exists notification_a_envoyer
  on public.notification (created_at, id)
  where sent_at is null and abandonne_le is null;

/* ---------- 2. configuration, schema app, invisible to every client ---------- */

-- Singleton. No row means off: the go-live checks (deploy/mise-en-service.sql) require every
-- unclassified app table to be empty, so the default state holds no row at all.
create table if not exists app.slack_reglage (
  id         boolean primary key default true check (id),
  actif      boolean not null default false,
  url_crm    text check (url_crm ~ '^https://[^\s<>|]+$'),
  active_le  timestamptz
);
comment on table app.slack_reglage is
  'Slack drain switch (0730). Written only by app.slack_activer() or by hand as postgres. url_crm adds an "Ouvrir CMD-..." link to each message.';

create table if not exists app.slack_canal (
  canal      text primary key check (canal ~ '^#[a-z0-9_-]+$'),
  channel_id text not null check (channel_id ~ '^[CG][A-Z0-9]{6,}$')
);
comment on table app.slack_canal is
  'CRM channel name (#achats, #reception, #produits, #stock) to Slack channel id (0730). A row on an unmapped channel is never reserved: it waits, counted as sans_canal by slack_etat(), and while Slack is on it is given up after a day (canal Slack non configuré).';

create table if not exists app.slack_membre (
  mention text primary key check (mention ~ '^@\S+$'),
  slack   text not null check (slack ~ '^<(@[UW][A-Z0-9]+|!subteam\^[A-Z0-9]+|!here|!channel)>$')
);
comment on table app.slack_membre is
  'CRM mention (@Lukasz, @Karol, @Gauthier, @LUMECAV) to Slack mention syntax: <@U123> for a person, <!subteam^S123> for a user group (0730). An unmapped mention stays plain text.';

-- No foreign key to ligne on purpose: deploy/nettoyage-test.sql refuses to delete a test
-- line that a kept row still references.
create table if not exists app.slack_fil (
  ligne_id   uuid primary key,
  channel_id text not null,
  thread_ts  text not null,
  created_at timestamptz not null default now()
);
comment on table app.slack_fil is
  'Field 44: the Slack thread of one product line in #produits (0730). Written by public.notif_marquer when the first #produits message of the line is delivered.';

revoke all on app.slack_reglage, app.slack_canal, app.slack_membre, app.slack_fil
  from public, anon, authenticated;

/* ---------- 3. the role n8n acts as ---------- */

-- Roles belong to the cluster and survive a db reset: created only when missing. It owns
-- nothing and gets EXECUTE on the two drain functions below, nothing more. authenticator
-- (PostgREST) must be a member to switch to it when a JWT says role lumecav_notif; only
-- JWT_SECRET can sign one, and GoTrue never issues that role.
do $role$
begin
  if not exists (select 1 from pg_roles where rolname = 'lumecav_notif') then
    create role lumecav_notif nologin noinherit;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticator') then
    execute 'grant lumecav_notif to authenticator';
  end if;
end;
$role$;

-- Never a database login of its own (see the header), even if someone added one by hand.
-- PostgREST applies an impersonated role's settings when it switches to it.
alter role lumecav_notif nologin;
alter role lumecav_notif set statement_timeout = '30s';
comment on role lumecav_notif is
  'n8n Slack drain (0730), reached only through PostgREST with a JWT. Executes public.notif_reserver and public.notif_marquer only.';

/* ---------- 4. rendering ---------- */

create or replace function app.slack_echapper(p_texte text)
  returns text
  language sql
  immutable
  set search_path = pg_catalog
as $$
  -- Slack mrkdwn control characters (api.slack.com, formatting: escaping text). Data such
  -- as a supplier name can never inject a mention or a link.
  select replace(replace(replace(coalesce(p_texte, ''), '&', '&amp;'), '<', '&lt;'), '>', '&gt;')
$$;

create or replace function app.slack_actif()
  returns boolean
  language sql
  stable
  set search_path = pg_catalog
as $$
  select coalesce((select r.actif from app.slack_reglage r), false)
$$;

-- One outbox row as Slack mrkdwn:
--   <@U1> <@U2> *Titre*
--   ligne 1
--   ligne 2
--   <https://crm/parcours/CMD-2026-013|Ouvrir CMD-2026-013>
-- Inside a product thread the 'Thread #produits · Nom' title is dropped (the thread root
-- already names the product); as a thread root it becomes '*Nom*'.
-- A #produits row of a line links to that line's product sheet instead, screen K
-- (<https://crm/produits?ligne=<uuid>|Ouvrir la fiche>): the spec's step 63 card asks for
-- "Fiche produit : [lien]", step 90 for "le lien de la fiche", and the tasks of those steps
-- already open {route: '/produits', params: {ligne}}. The Parcours reads ?ligne= only
-- together with a step kind (indexPourTache), so it cannot land on one product.
create or replace function app.slack_texte(p_n public.notification, p_en_fil boolean)
  returns text
  language plpgsql
  stable
  set search_path = public, pg_catalog
as $$
declare
  v_titre    text := btrim(coalesce(p_n.titre, ''));
  v_mentions text;
  v_lignes   text;
  v_url      text;
  v_cible    text := coalesce(p_n.cmd_id, p_n.reception_id);
  v_lien     text;
  v_texte    text;
begin
  select string_agg(coalesce(m.slack, app.slack_echapper(x.mention)), ' ' order by x.ord)
    into v_mentions
    from unnest(coalesce(p_n.mention, '{}'::text[])) with ordinality x(mention, ord)
    left join app.slack_membre m on m.mention = x.mention;

  if v_titre like 'Thread %' then
    v_titre := case when p_en_fil then ''
                    else btrim(regexp_replace(substr(v_titre, 8), '^#\S+\s+·\s+', '')) end;
  end if;

  select string_agg(app.slack_echapper(l.ligne), E'\n' order by l.ord)
    into v_lignes
    from unnest(coalesce(p_n.lignes, '{}'::text[])) with ordinality l(ligne, ord);

  select nullif(rtrim(r.url_crm, '/'), '') into v_url from app.slack_reglage r;

  v_lien := case
    when v_url is null then null
    when p_n.canal = '#produits' and p_n.ligne_id is not null
      then '<' || v_url || '/produits?ligne=' || p_n.ligne_id || '|Ouvrir la fiche>'
    when v_cible is not null
      then '<' || v_url || '/parcours/' || v_cible || '|Ouvrir ' || app.slack_echapper(v_cible) || '>'
  end;

  v_texte := concat_ws(E'\n',
    nullif(concat_ws(' ', nullif(v_mentions, ''),
                     case when v_titre <> '' then '*' || app.slack_echapper(v_titre) || '*' end), ''),
    nullif(v_lignes, ''),
    v_lien);

  -- Slack refuses an empty text (no_text).
  return coalesce(nullif(v_texte, ''), 'Étape ' || coalesce(p_n.col, '?'));
end;
$$;

/* ---------- 5. the drain: reserve, then mark ---------- */

-- Up to p_max rows (1 to 100), oldest first, leased for 5 minutes. Returns nothing while
-- Slack is off. A #produits row of a line with no thread yet is returned only if it is the
-- oldest pending row of that line (it becomes the root, racine = true); the others wait one
-- run for its ts. FOR UPDATE SKIP LOCKED plus the lease: two overlapping runs never take the
-- same row.
create or replace function public.notif_reserver(p_max integer default 20)
  returns table (id uuid, channel text, texte text, thread_ts text, racine boolean)
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
#variable_conflict use_column
declare
  v_ids uuid[];
begin
  if not app.slack_actif() then
    return;
  end if;

  -- Given up once the last lease is over: 8 reservations with no success, or 3 with no
  -- answer at all (erreur still null means notif_marquer was never reached: the workflow
  -- died between the two calls, or its Marquer step fails every time). Delivery is at least
  -- once and an unanswered reservation may well have been posted, so a Marquer step that
  -- always fails costs at most three copies of a message, not eight.
  update public.notification n
     set abandonne_le = now(), reserve_jusqu_a = null,
         erreur = coalesce(n.erreur, 'aucune réponse après ' || n.tentatives || ' essais')
   where n.sent_at is null and n.abandonne_le is null and n.reserve_jusqu_a <= now()
     and (n.tentatives >= 8 or (n.erreur is null and n.tentatives >= 3));

  -- A channel the CRM writes to that nobody mapped: its rows wait a day (time to add the
  -- mapping; the Journal counts them as sans_canal meanwhile), then are given up, so they
  -- never pile up (the weekly purge reclaims them after 90 days). Only while Slack is on:
  -- while it is off everything waits for slack_activer.
  update public.notification n
     set abandonne_le = now(), reserve_jusqu_a = null, erreur = 'canal Slack non configuré'
   where n.sent_at is null and n.abandonne_le is null
     and n.created_at < now() - interval '1 day'
     and not exists (select 1 from app.slack_canal k where k.canal = n.canal);

  select array_agg(c.id order by c.created_at, c.id) into v_ids
    from (select n.id, n.created_at
            from public.notification n
            join app.slack_canal k on k.canal = n.canal
           where n.sent_at is null and n.abandonne_le is null
             and (n.reserve_jusqu_a is null or n.reserve_jusqu_a <= now())
             and not (n.canal = '#produits' and n.ligne_id is not null
                      and not exists (select 1 from app.slack_fil f where f.ligne_id = n.ligne_id)
                      and exists (select 1 from public.notification o
                                   where o.canal = '#produits' and o.ligne_id = n.ligne_id
                                     and o.sent_at is null and o.abandonne_le is null
                                     and (o.created_at, o.id) < (n.created_at, n.id)))
           order by n.created_at, n.id
           limit greatest(1, least(coalesce(p_max, 20), 100))
           for update of n skip locked) c;

  if v_ids is null then
    return;
  end if;

  -- 5 minutes; doubled for a row whose previous reservation got no answer at all (5, then
  -- 10, then 20 minutes), so a failing Marquer step does not repost it every 5 minutes.
  update public.notification n
     set reserve_jusqu_a = now() + case when n.erreur is null and n.tentatives > 0
                                        then make_interval(mins => 5 * power(2, least(n.tentatives, 4))::int)
                                        else interval '5 minutes' end,
         tentatives = n.tentatives + 1
   where n.id = any (v_ids);

  -- The texts are rendered from the rows as they were (the update above only touched the
  -- lease), in the same order. A reply goes to the channel that holds its thread root, even
  -- if #produits has been remapped since: its thread_ts exists nowhere else.
  return query
    select n.id, coalesce(f.channel_id, k.channel_id), app.slack_texte(n, f.thread_ts is not null), f.thread_ts,
           (n.canal = '#produits' and n.ligne_id is not null and f.ligne_id is null)
      from public.notification n
      join app.slack_canal k on k.canal = n.canal
      left join app.slack_fil f on f.ligne_id = n.ligne_id and n.canal = '#produits'
     where n.id = any (v_ids)
     order by n.created_at, n.id;
end;
$$;

comment on function public.notif_reserver(integer) is
  'Slack drain, step 1 (0730). Called every minute by the n8n workflow, as lumecav_notif through PostgREST.';

-- Slack's answer for one reserved row. p_ok must be Slack's own "ok" field: chat.postMessage
-- answers HTTP 200 with ok false on errors. Returns what happened, for the n8n log:
-- envoyé, réessai, abandonné, déjà envoyé or inconnu.
create or replace function public.notif_marquer(
  p_id      uuid,
  p_ok      boolean,
  p_ts      text default null,
  p_channel text default null,
  p_erreur  text default null
) returns text
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_n      public.notification;
  v_erreur text;
begin
  select * into v_n from public.notification n where n.id = p_id for update;
  if not found then
    return 'inconnu';
  end if;
  if v_n.sent_at is not null then
    return 'déjà envoyé';
  end if;

  if coalesce(p_ok, false) then
    update public.notification n
       set sent_at = now(), slack_ts = nullif(btrim(p_ts), ''), driver = 'slack',
           erreur = null, reserve_jusqu_a = null, abandonne_le = null
     where n.id = p_id;
    -- The first delivered #produits message of a line opens its thread. A reply finds the
    -- row already there and changes nothing.
    if v_n.canal = '#produits' and v_n.ligne_id is not null
       and nullif(btrim(p_ts), '') is not null and nullif(btrim(p_channel), '') is not null then
      insert into app.slack_fil (ligne_id, channel_id, thread_ts)
      values (v_n.ligne_id, btrim(p_channel), btrim(p_ts))
      on conflict (ligne_id) do nothing;
    end if;
    return 'envoyé';
  end if;

  v_erreur := left(coalesce(nullif(btrim(p_erreur), ''), 'erreur inconnue'), 500);

  -- Error codes: api.slack.com/methods/chat.postMessage. A rate limit is not the message's
  -- fault, and a setup error (token, scope, bot not invited, channel id) is fixed on the
  -- Slack side: neither counts as a try, so nothing is abandoned while the setup is wrong.
  -- The row keeps its erreur, which the Journal status line shows in orange.
  if v_erreur = 'ratelimited' then
    update public.notification n
       set erreur = v_erreur, tentatives = greatest(n.tentatives - 1, 0),
           reserve_jusqu_a = now() + interval '1 minute'
     where n.id = p_id;
    return 'réessai';
  elsif v_erreur in ('not_authed', 'invalid_auth', 'account_inactive', 'token_revoked',
                     'token_expired', 'missing_scope', 'not_in_channel', 'channel_not_found',
                     'is_archived', 'no_permission', 'team_access_not_granted',
                     'ekm_access_denied', 'restricted_action') then
    update public.notification n
       set erreur = v_erreur, tentatives = greatest(n.tentatives - 1, 0),
           reserve_jusqu_a = now() + interval '10 minutes'
     where n.id = p_id;
    return 'réessai';
  elsif v_n.tentatives >= 8 then
    update public.notification n
       set erreur = v_erreur, abandonne_le = now(), reserve_jusqu_a = null
     where n.id = p_id;
    return 'abandonné';
  end if;

  -- 2, 4, 8, 16, 32, then 60 minutes: about three hours of Slack or network outage before a
  -- message is given up.
  update public.notification n
     set erreur = v_erreur,
         reserve_jusqu_a = now() + make_interval(mins => least(power(2, greatest(v_n.tentatives, 1))::int, 60))
   where n.id = p_id;
  return 'réessai';
end;
$$;

comment on function public.notif_marquer(uuid, boolean, text, text, text) is
  'Slack drain, step 2 (0730). Records chat.postMessage''s answer for one reserved row.';

/* ---------- 6. going live ---------- */

-- Switches the drain on. The first time, it gives up every row queued before now, so the
-- channels do not receive weeks of backlog at once (owner default, wave 14). Returns how
-- many were skipped. Refuses while no channel is mapped. Called by hand as postgres
-- (deploy/slack-install.sh prints the exact line); no client role may execute it.
-- After the kill switch (active_le already set: Slack has been live) it only resumes: what
-- queued during the pause is recent and is sent, nothing is skipped, and it returns 0.
create or replace function app.slack_activer(p_url_crm text default null)
  returns integer
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_n integer;
begin
  if not exists (select 1 from app.slack_canal) then
    raise exception 'Slack : aucun canal dans app.slack_canal, rien à activer' using errcode = '55000';
  end if;
  if app.slack_actif() then
    raise notice 'Slack déjà actif : rien n''est abandonné';
    return 0;
  end if;

  if exists (select 1 from app.slack_reglage r where r.active_le is not null) then
    update app.slack_reglage r
       set actif = true, url_crm = coalesce(nullif(btrim(p_url_crm), ''), r.url_crm);
    select count(*) into v_n from public.notification n where n.sent_at is null and n.abandonne_le is null;
    raise notice 'Slack repris après une coupure : rien n''est abandonné, % message(s) en attente vont partir', v_n;
    return 0;
  end if;

  insert into app.slack_reglage (id, actif, url_crm, active_le)
  values (true, true, nullif(btrim(p_url_crm), ''), now())
  on conflict (id) do update
    set actif = true, active_le = now(),
        url_crm = coalesce(excluded.url_crm, app.slack_reglage.url_crm);

  update public.notification n
     set abandonne_le = now(), reserve_jusqu_a = null,
         erreur = 'antérieur à la mise en service Slack'
   where n.sent_at is null and n.abandonne_le is null;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

comment on function app.slack_activer(text) is
  'Turns the Slack drain on; the first time it skips the backlog, after a kill switch it only resumes (0730). Run as postgres only.';

/* ---------- 7. status for the Journal screen ---------- */

create or replace function public.slack_etat()
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path = public, pg_catalog
as $$
begin
  -- coalesce: the guard must fail closed even if peut_voir ever answers NULL again (P1-13).
  if not coalesce(app.peut_voir('R'), false) then
    raise exception 'Réservé au Journal (R)' using errcode = '42501';
  end if;

  -- en_retard: waiting more than 15 minutes on a mapped channel with no error recorded. The
  -- workflow runs every minute, so that means nobody is draining (n8n stopped, workflow
  -- unpublished, token refused by the gateway): without it the line would stay green while
  -- nothing leaves. Meaningful only while actif.
  -- active_le: when Slack was first switched on. Not actif with active_le set means the kill
  -- switch is on, which the Journal must not word as "never set up".
  return (
    select jsonb_build_object(
      'actif',        app.slack_actif(),
      'active_le',    (select r.active_le from app.slack_reglage r),
      'canaux',       (select count(*) from app.slack_canal),
      'en_attente',   count(*) filter (where n.sent_at is null and n.abandonne_le is null),
      'en_erreur',    count(*) filter (where n.sent_at is null and n.abandonne_le is null and n.erreur is not null),
      'sans_canal',   count(*) filter (where n.sent_at is null and n.abandonne_le is null and k.canal is null),
      'en_retard',    count(*) filter (where n.sent_at is null and n.abandonne_le is null and k.canal is not null
                                         and n.erreur is null and n.created_at < now() - interval '15 minutes'),
      'abandonnes_7j', count(*) filter (where n.abandonne_le > now() - interval '7 days'
                                          and n.erreur is distinct from 'antérieur à la mise en service Slack'),
      'dernier_envoi', max(n.sent_at) filter (where n.driver = 'slack'))
      from public.notification n
      left join app.slack_canal k on k.canal = n.canal);
end;
$$;

comment on function public.slack_etat() is
  'Slack drain status for the Journal screen (0730): actif, active_le, canaux, en_attente, en_erreur, sans_canal, en_retard, abandonnes_7j, dernier_envoi. Screen R only.';

/* ---------- 8. grants ---------- */

-- 0716 convention: app functions to service_role only, never to a client role;
-- slack_activer to nobody (postgres owns it). The two drain RPCs to lumecav_notif alone: not
-- to authenticated (a signed-in person could read every queued message, amounts included,
-- or mark them sent), not to anon.
revoke execute on function app.slack_echapper(text) from public, anon, authenticated;
revoke execute on function app.slack_actif() from public, anon, authenticated;
revoke execute on function app.slack_texte(public.notification, boolean) from public, anon, authenticated;
revoke execute on function app.slack_activer(text) from public, anon, authenticated, service_role;
grant execute on function app.slack_echapper(text) to service_role;
grant execute on function app.slack_actif() to service_role;
grant execute on function app.slack_texte(public.notification, boolean) to service_role;

revoke execute on function public.notif_reserver(integer) from public, anon, authenticated, service_role;
revoke execute on function public.notif_marquer(uuid, boolean, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.notif_reserver(integer) to lumecav_notif;
grant execute on function public.notif_marquer(uuid, boolean, text, text, text) to lumecav_notif;

revoke execute on function public.slack_etat() from public, anon;
grant execute on function public.slack_etat() to authenticated, service_role;

-- PostgREST picks up the new RPCs without a restart.
notify pgrst, 'reload schema';
