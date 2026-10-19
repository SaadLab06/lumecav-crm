-- deploy/rehearsal-0747.sql
-- Dry run of migration 0747 (six-letter bag codes) against the LIVE database, in one
-- transaction that is rolled back: nothing is kept.
--   ssh -i ~/.ssh/lumecav_vps root@72.62.233.218 "docker exec -i supabase-db psql -U postgres -P pager=off -v ON_ERROR_STOP=1" < deploy/rehearsal-0747.sql > deploy/rehearsal-0747.out 2>&1

begin;
set local lock_timeout = '5s';
create temp table avant as select count(*) as n, count(*) filter (where lieu <> 'Vide') as pleins from public.sachet;

-- ======================= 0747_code_sachet.sql, verbatim, start =======================
-- 0747_code_sachet.sql
-- Lukasz, 2026-10-19: "new stickers for stock, without n/N and with a coded identifiant,
-- not S-0001 but azndj2 ... no need to know in stickers the total amount". A label must not
-- tell how many bags exist.
--
-- The bag ID (S-0001, S-1401, ...) stays the internal key: the ledger, the history and every
-- screen use it. What the label prints and its QR holds becomes sachet.qr, a random code of
-- six letters (KBXTRE). Every scan already finds a bag by id or qr (app.verrouiller_sachet,
-- 0729; Scan.tsx maps a known qr to its bag), so the S- labels already stuck keep scanning
-- while the new ones go on.
--
-- Alphabet: the 18 letters that sit on the same key in AZERTY and QWERTY and cannot be read
-- as a digit (no A Q Z W M, no I L O), so a scanner left in the US layout on a French PC
-- still types the code right, and Caps Lock only changes the case (the CRM upper-cases).
-- 18^6 = 34 million codes; a collision with any id or qr is drawn again.
--
-- 1. app.code_sachet(): a free code. 2. A BEFORE INSERT trigger gives every new bag one
-- (j_imprimer, l_sac_entame, the special bags) when its qr is empty or a copy of its id.
-- 3. Every existing bag whose qr is its id gets a code. Re-runnable. Never an em dash.

create or replace function app.code_sachet()
  returns text
  language plpgsql
  volatile
  security definer
  set search_path = public, pg_catalog
as $$
declare
  c_lettres constant text := 'BCDEFGHJKNPRSTUVXY';
  v_code text;
begin
  loop
    select string_agg(substr(c_lettres, 1 + floor(random() * 18)::integer, 1), '')
      into v_code
      from generate_series(1, 6);
    exit when not exists (select 1 from public.sachet where id = v_code or qr = v_code);
  end loop;
  return v_code;
end;
$$;

comment on function app.code_sachet() is
  '0747: a free six-letter bag code (letters identical in AZERTY and QWERTY, none read as a digit). What the label prints and its QR holds.';
revoke execute on function app.code_sachet() from public, anon, authenticated;

create or replace function app.sachet_code_auto()
  returns trigger
  language plpgsql
  set search_path = public, pg_catalog
as $$
begin
  if new.qr is null or new.qr = new.id then
    new.qr := app.code_sachet();
  end if;
  return new;
end;
$$;
revoke execute on function app.sachet_code_auto() from public, anon, authenticated;

drop trigger if exists sachet_code_auto on public.sachet;
create trigger sachet_code_auto
  before insert on public.sachet
  for each row execute function app.sachet_code_auto();

-- One row at a time: app.code_sachet() checks the codes already given.
do $$
declare v_id text;
begin
  for v_id in select id from public.sachet where qr is null or qr = id order by id loop
    update public.sachet set qr = app.code_sachet() where id = v_id;
  end loop;
end $$;

comment on column public.sachet.qr is
  '0747: the code the label prints and its QR holds (six letters). The bag''s old S- label still scans by id.';
-- ======================= 0747_code_sachet.sql, verbatim, end =========================

create function pg_temp.verifier(p_ok boolean, p_quoi text) returns void language plpgsql as $$
begin
  if p_ok is distinct from true then raise exception 'FAIL %', p_quoi; end if;
  raise notice 'OK %', p_quoi;
end $$;

select pg_temp.verifier((select count(*) from public.sachet) = (select n from avant), 'aucun sachet ajouté ni perdu');
select pg_temp.verifier(not exists (select 1 from public.sachet where qr is null or qr = id), 'chaque sachet a un code distinct de son ID');
select pg_temp.verifier(not exists (select 1 from public.sachet where qr !~ '^[BCDEFGHJKNPRSTUVXY]{6}$'), 'chaque code : six lettres de l''alphabet');
select pg_temp.verifier((select count(distinct qr) from public.sachet) = (select n from avant), 'codes tous différents');
select pg_temp.verifier(not exists (select 1 from public.sachet a join public.sachet b on a.qr = b.id), 'aucun code égal à un ID');
select pg_temp.verifier((select (app.verrouiller_sachet(s.qr)).id = s.id from public.sachet s order by id limit 1), 'un scan du code trouve le sachet');
select pg_temp.verifier((select (app.verrouiller_sachet(s.id)).id = s.id from public.sachet s order by id limit 1), 'un scan de l''ancienne étiquette S- trouve encore le sachet');
select pg_temp.verifier((select (app.verrouiller_sachet(lower(s.qr))) is null from public.sachet s limit 1), 'le serveur ne devine pas la casse (le CRM met en majuscules)');
insert into public.sachet (id, poids_g, lieu, qr) values ('S-TEST-0747', 500, 'Vide', 'S-TEST-0747');
select pg_temp.verifier((select qr ~ '^[BCDEFGHJKNPRSTUVXY]{6}$' from public.sachet where id = 'S-TEST-0747'), 'un nouveau sachet reçoit un code');
select id, qr, ref_cbdoo from public.sachet order by id limit 3;
select 'Répétition 0747 : toutes les vérifications OK, ROLLBACK' as resultat;
rollback;
select count(*) filter (where qr = id) as encore_qr_egal_id, count(*) as total from public.sachet;
