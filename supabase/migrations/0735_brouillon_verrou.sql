-- 0735_brouillon_verrou.sql
-- Wave 14, SECURITY_AUDIT.md F8 (Low): a B3 line draft edit racing Valider les lignes.
--
-- Since 0712 the only direct table write left is the B3 line draft (policies
-- ligne_brouillon_insert / _update / _delete). Each checks its parent with a plain
-- `exists (select 1 from commande c where ... statut = 'Devis reçu' and not
-- c.lignes_validees)`. b3_valider_lignes locks the commande row FOR UPDATE and reads the
-- lines without a lock. A plain SELECT never waits on that lock, so a draft write whose
-- statement began before b3 committed still saw lignes_validees = false and landed after
-- the validation: the comparisons, the Journal rows of steps 6 and 8 and Karol's "à
-- vérifier" message then described other lines than the ones stored.
--
-- 1. app.ligne_brouillon_verrou(): a BEFORE INSERT OR UPDATE OR DELETE row trigger on ligne
--    that takes FOR SHARE on the parent commande row. FOR SHARE waits for b3's FOR UPDATE;
--    under READ COMMITTED it then re-reads the committed row, so a racing draft write is
--    refused ("Lignes déjà validées : rechargez la commande", 42501) instead of landing.
--    The opposite order is covered too: a draft write holding FOR SHARE makes b3's FOR
--    UPDATE wait, and b3 then reads the committed lines.
-- 2. The trigger fires only `when (current_user = 'authenticated')`, i.e. only for a direct
--    PostgREST write. RPC writes run as their owner (postgres), service-key scripts as
--    service_role, the deploy scripts (nettoyage-test.sql, mise-en-service.sql) as postgres:
--    none of them pays for it or is changed by it.
--    The function is security definer (authenticated holds no UPDATE on commande, which FOR
--    SHARE needs) and granted to nobody: firing a trigger checks no EXECUTE privilege, so
--    no new function becomes callable by authenticated (05_catalogue's L-1 list is
--    unchanged). An earlier draft of this file exposed a helper, app.brouillon_lignes_ouvert,
--    to authenticated; it is dropped here.
-- 3. The client half (src/hooks/commandes.ts): an update or delete that the policy no
--    longer lets through matches zero rows and PostgREST answers 200; the hooks now ask for
--    the ids back and say "Lignes déjà validées : rechargez la commande" instead of nothing.
--
-- Risk kept: a deadlock is possible if an RPC locks ligne rows then the commande while a
-- draft write holds FOR SHARE on it; Postgres aborts one side and the person retries. It
-- only concerns an order still in draft.
--
-- Idempotent: create or replace, drop ... if exists. Never an em dash.

drop trigger if exists ligne_brouillon_verrou on public.ligne;
drop function if exists app.brouillon_lignes_ouvert(text);

create or replace function app.ligne_brouillon_verrou()
  returns trigger
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
begin
  perform 1
     from public.commande c
    where c.id = case when tg_op = 'DELETE' then old.cmd_id else new.cmd_id end
      and c.statut = 'Devis reçu' and not c.lignes_validees
      for share;
  if not found then
    raise exception 'Lignes déjà validées : rechargez la commande' using errcode = '42501';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

comment on function app.ligne_brouillon_verrou() is
  'F8: BEFORE row trigger on ligne for a direct write by authenticated (the B3 draft). Waits for a '
  'running Valider les lignes (FOR SHARE against its FOR UPDATE) and refuses the write once the '
  'lines are validated. RPC and service writes never fire it (0735).';

revoke execute on function app.ligne_brouillon_verrou() from public, anon, authenticated;

create trigger ligne_brouillon_verrou
  before insert or update or delete on public.ligne
  for each row
  when (current_user = 'authenticated')
  execute function app.ligne_brouillon_verrou();
