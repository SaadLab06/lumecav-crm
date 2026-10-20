-- 0752_batch_des_le_devis.sql
-- Lukasz, 2026-10-20: "I should be able to also decide of the batch at first step (but it
-- should propose me first number available). Without block me if there are 2 numbers
-- because for big and small (like here for Solero) it's the same batch."
--
-- 1. The B3 draft may write ligne.batch (0712 lists the draft's columns, 0749 added
--    ref_cbdoo). Nothing makes a batch unique: two lines may share one (0738 already freed
--    the bag IDs from it).
-- 2. public.dernier_batch(): the last number handed out, so the draft can show what an
--    empty field will get (src/screens/commandes/regles.ts batchsProposes).
-- 3. c_payer keeps a batch typed on the line and never spends a number on it. A typed
--    number above the counter moves the counter past it first, so an empty line never gets
--    a number already typed. Empty lines get the rule as before, in the order the screen
--    shows them (created_at, then id), which is the order the proposals were computed in.
-- 4. A quote's lines are inserted in one transaction, so now() gave them all the same
--    created_at and their order on screen was arbitrary (it changed after any update).
--    clock_timestamp() keeps the quote's order from now on; id breaks the old ties, here
--    and in the screens' queries.
--
-- Redefines public.c_payer (body of 0749). Never an em dash.

grant update (batch) on public.ligne to authenticated;

alter table public.ligne alter column created_at set default clock_timestamp();

create or replace function public.dernier_batch()
  returns integer
  language sql
  stable
  security definer
  set search_path = public, pg_catalog
as $$
  select valeur from public._compteur where cle = 'batch'
$$;
revoke execute on function public.dernier_batch() from public, anon;
grant execute on function public.dernier_batch() to authenticated;

CREATE OR REPLACE FUNCTION public.c_payer(p_cmd_id text, p_date_paiement date, p_preuve_virement text, p_aujourdhui date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_statut public.statut_commande; v_version integer; v_mode text;
  v_livraison date;
  v_ligne record;
  v_choisi text;
  v_gen_batch text;
  v_gen_ref_cbdoo text;
  v_dernier_batch text;
  v_dernier_ref_cbdoo text;
  v_m text[];
  v_base text;
  v_lettres text;
begin
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
  if not app.peut_modifier('C') then  -- 0708: role_in('Lukasz', 'Karol') dropped, C alone is exact
    raise exception 'Réservé à Lukasz ou Karol' using errcode = '42501';
  end if;
  if p_preuve_virement is null or btrim(p_preuve_virement) = '' then
    raise exception 'Actif seulement si la Preuve de virement est chargée';
  end if;

  select statut, version, mode into v_statut, v_version, v_mode from public.commande where id = p_cmd_id for update;
  if not found then raise exception 'Commande introuvable'; end if;
  if v_statut <> 'Vérifié' then raise exception 'Actif seulement si Statut commande = Vérifié'; end if;

  v_livraison := p_date_paiement + 7;

  update public.commande
     set date_paiement = p_date_paiement, paye_par = app.role(), preuve_virement = p_preuve_virement,
         statut = 'Payé', livraison_attendue = v_livraison, version = version + 1
   where id = p_cmd_id;

  perform app.jl('Commande ' || p_cmd_id, 'Marquer comme payé : Date paiement, Preuve de virement', '', p_date_paiement::text || ', ' || p_preuve_virement, '13', p_aujourdhui, app.role()::text::public.acteur, p_cmd_id);
  perform app.jl('Commande ' || p_cmd_id, 'Statut commande', 'Vérifié', 'Payé', '13', p_aujourdhui, app.role()::text::public.acteur, p_cmd_id);
  perform app.jl('Commande ' || p_cmd_id, 'Livraison attendue = Date paiement + 7 jours', '', v_livraison::text, '14', p_aujourdhui, 'Automatique'::public.acteur, p_cmd_id);

  -- 0752: numbers typed on the order are taken; the counter moves past the highest.
  update public._compteur
     set valeur = greatest(valeur, coalesce((select max(btrim(l.batch)::bigint) from public.ligne l
                                             where l.cmd_id = p_cmd_id and btrim(l.batch) ~ '^\d{1,9}$'), 0))
   where cle = 'batch';

  for v_ligne in select id, ref_fournisseur, nouveau, cmd_id, ref_cbdoo, trouve, batch
                   from public.ligne where cmd_id = p_cmd_id order by created_at, id loop
    v_dernier_batch := null;
    v_dernier_ref_cbdoo := null;
    v_choisi := nullif(btrim(v_ligne.batch), '');

    if v_ligne.nouveau = 'oui' then
      if v_choisi is null then v_gen_batch := app.next_batch(); end if;
      v_gen_ref_cbdoo := 'Nom à proposer';
    else
      select d.batch, d.ref_cbdoo into v_dernier_batch, v_dernier_ref_cbdoo from app.dernier_achat(
        (select fournisseur_id from public.commande where id = p_cmd_id), v_ligne.ref_fournisseur, p_cmd_id
      ) d;
      if v_dernier_batch is null then
        if v_choisi is null then v_gen_batch := app.next_batch(); end if;
        v_gen_ref_cbdoo := 'Nom à proposer';
      else
        -- batchSuivant(): same numeric base, letter suffix bumped one step
        -- ("142" -> "142A", "137B" -> "137C"). Mirrors src/screens/commandes/regles.ts.
        v_m := regexp_match(v_dernier_batch, '^(\d+)([A-Z]*)$');
        if v_m is null then
          v_base := v_dernier_batch;
          v_lettres := '';
        else
          v_base := v_m[1];
          v_lettres := coalesce(v_m[2], '');
        end if;
        if v_lettres = '' then
          v_gen_batch := v_base || 'A';
        else
          v_gen_batch := v_base || left(v_lettres, length(v_lettres) - 1)
                        || chr(ascii(right(v_lettres, 1)) + 1);
        end if;
        v_gen_ref_cbdoo := v_dernier_ref_cbdoo;
      end if;
    end if;
    -- 0752: the batch Lukasz chose on the line wins.
    v_gen_batch := coalesce(v_choisi, v_gen_batch);

    -- 0749: the Réf. CBDOO Lukasz chose on the line wins; else, for a product already sold,
    -- the one recognised at intake (trouve: the last purchase's, or the variety the
    -- description names); else the rule above.
    v_gen_ref_cbdoo := coalesce(nullif(btrim(v_ligne.ref_cbdoo), ''),
      case when v_ligne.nouveau = 'non' then nullif(v_ligne.trouve ->> 'ref_cbdoo', '') end,
      v_gen_ref_cbdoo);

    update public.ligne
       set date_creation_ligne = p_aujourdhui,
           facture_presente = case when v_mode <> 'Facture' then 'Non' else facture_presente end,
           batch = v_gen_batch, ref_cbdoo = v_gen_ref_cbdoo,
           version = version + 1
     where id = v_ligne.id;

    perform app.jl('Commande ' || p_cmd_id || ' · ligne ' || v_ligne.ref_fournisseur,
      case when v_choisi is null then 'Batch et Réf. CBDOO générés' else 'Batch choisi, Réf. CBDOO' end,
      '', v_gen_batch || ' / ' || v_gen_ref_cbdoo, '16', p_aujourdhui, 'Automatique'::public.acteur, p_cmd_id, null, v_ligne.id);
    perform app.jl('Commande ' || p_cmd_id || ' · ligne ' || v_ligne.ref_fournisseur, 'Date création ligne, Facture présente', '', p_aujourdhui::text, '14', p_aujourdhui, 'Automatique'::public.acteur, p_cmd_id, null, v_ligne.id);
  end loop;

  perform app.tracer('c_payer', 'commande', p_cmd_id, v_version,
    jsonb_build_object('table', 'commande', 'id', p_cmd_id,
      'set', jsonb_build_object('statut', 'Vérifié', 'date_paiement', null, 'paye_par', null, 'preuve_virement', null, 'livraison_attendue', null),
      'aussi', jsonb_build_array(jsonb_build_object('table', 'ligne', 'where', jsonb_build_object('cmd_id', p_cmd_id),
        'set', jsonb_build_object('date_creation_ligne', null, 'facture_presente', null))))
  );
end;
$function$
;
