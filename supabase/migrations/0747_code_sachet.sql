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
