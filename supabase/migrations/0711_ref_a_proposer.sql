-- 0711_ref_a_proposer.sql
-- Found by the manual walkthrough (docs/walkthrough-steps-1-70.md, step 69).
--
-- c_payer (step 16) and k_corriger_fiche ("Corriger le nom") write the mockup's
-- placeholder text 'Nom à proposer' into ligne.ref_cbdoo for a new product. Every "no name
-- yet" test downstream is a null test: j_imprimer's v_sans_ref, j_reimprimer, the closure
-- gate in verifier_cloture, and the client's sansRef / peutCloturer. So a new product
-- counted as named from payment on: step 69 never offered "Attendre le nom" /
-- "Imprimer sans nom", printing would put "Nom à proposer" on every bag, and step 80 could
-- close an order whose new product was never named.
--
-- ponytail: normalise the placeholder to NULL at the table, which covers both writers and
-- any future one without retyping their bodies. The screens already render a null
-- Réf. CBDOO on a new product as "Nom à proposer" / "en attente de la Réf. CBDOO".

create or replace function app.ref_a_proposer_nulle()
returns trigger
language plpgsql
set search_path = public, pg_catalog
as $$
begin
  if new.ref_cbdoo = 'Nom à proposer' then
    new.ref_cbdoo := null;
  end if;
  return new;
end;
$$;
revoke execute on function app.ref_a_proposer_nulle() from public, anon;

drop trigger if exists ligne_ref_a_proposer on public.ligne;
create trigger ligne_ref_a_proposer
  before insert or update of ref_cbdoo on public.ligne
  for each row execute function app.ref_a_proposer_nulle();

update public.ligne set ref_cbdoo = null where ref_cbdoo = 'Nom à proposer';
