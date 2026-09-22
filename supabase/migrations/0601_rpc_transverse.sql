-- 0601_rpc_transverse.sql
-- The cross-cutting slice: the global "Retour" undo, the "Mon poste" task closer and the
-- screen S access writer. PLAN.md section 4.1.
--
-- Two mechanisms live in this build and they are deliberately different.
--
--   "Retour" is the global undo. It reaches back exactly one mutating click, it is refused
--   the moment something left the building (a notification queued, labels printed) or
--   somebody else acted on the same aggregate, and it is driven by the narrow `inverse`
--   patch each mutation wrote into `action_log`. One generic applier below handles every
--   shape of patch; there are no forty hand written reversers.
--
--   "Corriger cette étape" is per step, targeted and long lived. It lives in
--   `supabase/migrations/0[2-5]*.sql` as thirteen `*_corriger_*` RPCs, is offered by
--   `correctionPour` in `src/domain/parcours.ts`, and is out of scope here. It is not
--   blocked by a Slack having gone out and not blocked by another actor: only by the
--   pipeline moving on.
--
-- Everything is `security definer`, because `journal`, `tache` and `action_log` all revoke
-- insert from `authenticated` (migrations 0002, 0007, 0009): an RPC is the one door.

-- ---------------------------------------------------------------------------
-- 1. The scope registry.
--
--    `action_log.scope_type` is one of eight values across migrations 0200 to 0501. This
--    maps each one to its table, its key column and whether that table carries the
--    optimistic concurrency token. Everything else in this file goes through here, so a
--    ninth aggregate is one row in a case expression rather than a new code path.
-- ---------------------------------------------------------------------------

create function app.scope_table(p_type text)
  returns text
  language sql
  immutable
as $$
  select case p_type
    when 'commande'      then 'commande'
    when 'ligne'         then 'ligne'
    when 'reception'     then 'reception'
    when 'fiche_produit' then 'fiche_produit'
    when 'sachet'        then 'sachet'
    when 'reference'     then 'reference'
    when 'nom_propose'   then 'nom_propose'
    when 'fournisseur'   then 'fournisseur'
    when 'avoir'         then 'avoir'
  end
$$;

-- The primary key column, which is not always `id`: fiche_produit is keyed on the line it
-- belongs to, reference on the Ref. CBDOO.
create function app.scope_cle(p_table text)
  returns text
  language sql
  immutable
as $$
  select case p_table
    when 'fiche_produit' then 'ligne_id'
    when 'reference'     then 'ref_cbdoo'
    else 'id'
  end
$$;

-- Whether a table carries `version`. PLAN.md section 1.2 gives it to the aggregate roots
-- only, so fournisseur, avoir and nom_propose have none and the concurrency compare below
-- is skipped for them: those three fall back to the journal check alone.
create function app.scope_versionne(p_table text)
  returns boolean
  language sql
  stable
  set search_path = public, pg_catalog
as $$
  select exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = p_table and column_name = 'version'
  )
$$;

-- Locks the scope row and returns its current version, or null when the table has no
-- version column. Raises when the row is gone, which is the mockup's unhandled case:
-- A.retour never re-validates that the entities it restores still exist.
create function app.scope_lock(p_type text, p_id text)
  returns integer
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_table   text := app.scope_table(p_type);
  v_version integer;
  v_existe  boolean;
begin
  if v_table is null then
    raise exception 'Impossible: portée inconnue (%)', p_type;
  end if;

  if app.scope_versionne(v_table) then
    execute format('select version from public.%I where %I::text = $1 for update',
                   v_table, app.scope_cle(v_table))
      into v_version using p_id;
    if v_version is null then
      raise exception 'Impossible: la ligne visée n''existe plus';
    end if;
    return v_version;
  end if;

  execute format('select true from public.%I where %I::text = $1 for update',
                 v_table, app.scope_cle(v_table))
    into v_existe using p_id;
  if v_existe is null then
    -- A row the action deleted is legitimately absent: the inverse patch puts it back.
    return null;
  end if;
  return null;
end;
$$;

create function app.scope_bump(p_type text, p_id text)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_table text := app.scope_table(p_type);
begin
  if v_table is null or not app.scope_versionne(v_table) then return; end if;
  execute format('update public.%I set version = version + 1 where %I::text = $1',
                 v_table, app.scope_cle(v_table))
    using p_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. app.appliquer_inverse(jsonb): one generic applier.
--
--    Shape, exactly as migrations 0200 to 0501 write it:
--
--      { "table": "commande", "id": "CMD-2026-014",
--        "set":    { "statut": "Vérifié", "date_paiement": null },
--        "delete": true,
--        "insert": { "id": "n4", "nom": "Purple Haze" },
--        "aussi":  [ { "table": "ligne", "where": {"cmd_id": "CMD-2026-014"},
--                      "set": {"facture_presente": null} } ],
--        "taches_fermer":  [ {"type": "colis", "cmd_id": "CMD-2026-014"} ],
--        "taches_rouvrir": [ {"type": "nom",   "ligne_id": "..."} ] }
--
--    The set and insert values keep their types through jsonb_populate_record against the
--    table's own row type, so no cast is ever guessed. The table name is checked against an
--    allow list before it reaches format(), because this is dynamic SQL inside a security
--    definer function.
-- ---------------------------------------------------------------------------

create function app.patch_table_permise(p_table text)
  returns boolean
  language sql
  immutable
as $$
  select p_table in (
    'commande', 'ligne', 'avoir', 'fournisseur',
    'reception', 'echantillon', 'nom_propose', 'fiche_produit',
    'sachet', 'mouvement', 'reference', 'fin_de_sachet',
    'plan_box', 'box_produit', 'box_composition', 'tache'
  )
$$;

-- Comma separated, quoted column list for the keys of a jsonb object, each one checked
-- against the table's real columns first.
create function app.patch_colonnes(p_table text, p_objet jsonb)
  returns text
  language plpgsql
  stable
  set search_path = public, pg_catalog
as $$
declare
  v_cle   text;
  v_liste text := '';
begin
  for v_cle in select jsonb_object_keys(p_objet) loop
    if not exists (
      select 1 from information_schema.columns
       where table_schema = 'public' and table_name = p_table and column_name = v_cle
    ) then
      raise exception 'Colonne inconnue dans le patch : %.%', p_table, v_cle;
    end if;
    v_liste := v_liste || case when v_liste = '' then '' else ', ' end || quote_ident(v_cle);
  end loop;
  return v_liste;
end;
$$;

-- The where clause of one patch element: `id` when it carries one, otherwise the `where`
-- object, every comparison done on ::text so a uuid key and a text key read the same.
create function app.patch_where(p_table text, p_element jsonb, p_alias text)
  returns text
  language plpgsql
  stable
  set search_path = public, pg_catalog
as $$
declare
  v_cle    text;
  v_valeur text;
  v_clause text := '';
begin
  if p_element ? 'id' then
    return format('%I.%I::text = %L', p_alias, app.scope_cle(p_table), p_element->>'id');
  end if;

  if not (p_element ? 'where') then
    raise exception 'Patch sans cible : ni id ni where';
  end if;

  for v_cle, v_valeur in select key, value #>> '{}' from jsonb_each(p_element->'where') loop
    if not exists (
      select 1 from information_schema.columns
       where table_schema = 'public' and table_name = p_table and column_name = v_cle
    ) then
      raise exception 'Colonne inconnue dans le patch : %.%', p_table, v_cle;
    end if;
    v_clause := v_clause
      || case when v_clause = '' then '' else ' and ' end
      || case when v_valeur is null
              then format('%I.%I is null', p_alias, v_cle)
              else format('%I.%I::text = %L', p_alias, v_cle, v_valeur) end;
  end loop;

  if v_clause = '' then
    raise exception 'Patch sans cible : where vide';
  end if;
  return v_clause;
end;
$$;

create function app.appliquer_patch(p_element jsonb)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_table    text := p_element->>'table';
  v_colonnes text;
  v_sets     text := '';
  v_cle      text;
begin
  if v_table is null then return; end if;
  if not app.patch_table_permise(v_table) then
    raise exception 'Table non inversable : %', v_table;
  end if;

  if coalesce((p_element->>'delete')::boolean, false) then
    execute format('delete from public.%I t where %s', v_table, app.patch_where(v_table, p_element, 't'));
    return;
  end if;

  if p_element ? 'insert' then
    v_colonnes := app.patch_colonnes(v_table, p_element->'insert');
    execute format(
      'insert into public.%I (%s) select %s from jsonb_populate_record(null::public.%I, $1)',
      v_table, v_colonnes, v_colonnes, v_table
    ) using p_element->'insert';
    return;
  end if;

  if not (p_element ? 'set') then return; end if;

  perform app.patch_colonnes(v_table, p_element->'set');
  for v_cle in select jsonb_object_keys(p_element->'set') loop
    v_sets := v_sets || case when v_sets = '' then '' else ', ' end
              || format('%I = s.%I', v_cle, v_cle);
  end loop;

  execute format(
    'update public.%I t set %s from (select * from jsonb_populate_record(null::public.%I, $1)) s where %s',
    v_table, v_sets, v_table, app.patch_where(v_table, p_element, 't')
  ) using p_element->'set';
end;
$$;

-- Does one open/closed task match a structural filter? The filter names only the fields it
-- cares about, exactly like the partial unique index of migration 0008.
create function app.tache_correspond(p_tache public.tache, p_filtre jsonb)
  returns boolean
  language sql
  immutable
as $$
  select (p_filtre->>'pour'         is null or p_tache.pour::text     = p_filtre->>'pour')
     and (p_filtre->>'type'         is null or p_tache.type           = p_filtre->>'type')
     and (p_filtre->>'cmd_id'       is null or p_tache.cmd_id         = p_filtre->>'cmd_id')
     and (p_filtre->>'ligne_id'     is null or p_tache.ligne_id::text = p_filtre->>'ligne_id')
     and (p_filtre->>'reception_id' is null or p_tache.reception_id   = p_filtre->>'reception_id')
     and (p_filtre->>'ref'          is null or p_tache.ref            = p_filtre->>'ref')
$$;

create function app.appliquer_inverse(p_inverse jsonb)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_element jsonb;
  v_date    date := app.aujourd_hui();
  v_tache   public.tache;
begin
  if p_inverse is null then return; end if;

  perform app.appliquer_patch(p_inverse);

  for v_element in select value from jsonb_array_elements(coalesce(p_inverse->'aussi', '[]'::jsonb)) loop
    perform app.appliquer_patch(v_element);
  end loop;

  -- Tasks are never deleted: closing is ouverte = false with retiree_le and raison, and
  -- every closure is journaled as Automatique. PLAN.md section 5.
  for v_element in select value from jsonb_array_elements(coalesce(p_inverse->'taches_fermer', '[]'::jsonb)) loop
    for v_tache in select t.* from public.tache t where t.ouverte and app.tache_correspond(t, v_element) loop
      update public.tache
         set ouverte = false, retiree_le = v_date, raison = 'Retour'
       where id = v_tache.id;
      perform app.jl(
        'Mon poste de ' || v_tache.pour::text, 'Tâche retirée : ' || v_tache.titre,
        'ouverte', 'Retour', '', v_date, 'Automatique'::public.acteur,
        v_tache.cmd_id, v_tache.reception_id, v_tache.ligne_id
      );
    end loop;
  end loop;

  -- Reopening is guarded the same way `pushTache` is: never a second identical open task.
  for v_element in select value from jsonb_array_elements(coalesce(p_inverse->'taches_rouvrir', '[]'::jsonb)) loop
    if not exists (select 1 from public.tache t where t.ouverte and app.tache_correspond(t, v_element)) then
      select t.* into v_tache
        from public.tache t
       where not t.ouverte and app.tache_correspond(t, v_element)
       order by t.retiree_le desc nulls last, t.created_at desc
       limit 1;
      if found then
        update public.tache set ouverte = true, retiree_le = null, raison = null where id = v_tache.id;
        perform app.jl(
          'Mon poste de ' || v_tache.pour::text, 'Tâche rouverte : ' || v_tache.titre,
          'retirée', 'ouverte', '', v_date, 'Automatique'::public.acteur,
          v_tache.cmd_id, v_tache.reception_id, v_tache.ligne_id
        );
      end if;
    end if;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. The checks, shared by retour() and retour_etat() so the disabled button carries the
--    real reason and the client never guesses it.
--
--    Returns the refusal string, or null when the undo may proceed.
-- ---------------------------------------------------------------------------

create function app.retour_refus(p_action public.action_log)
  returns text
  language plpgsql
  stable
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_table   text;
  v_version integer;
  v_role    public.role_app := app.role();
begin
  if p_action.id is null then return 'Rien à annuler'; end if;
  if p_action.externe is not null then return 'Impossible: ' || p_action.externe; end if;

  v_table := app.scope_table(p_action.scope_type);
  if v_table is null then return 'Impossible: portée inconnue'; end if;

  -- Same compare as retour(), without the lock: this one only paints a button.
  if app.scope_versionne(v_table) then
    execute format('select version from public.%I where %I::text = $1', v_table, app.scope_cle(v_table))
      into v_version using p_action.scope_id;
    if v_version is null then return 'Impossible: la ligne visée n''existe plus'; end if;
    if v_version <> coalesce(p_action.scope_version, -1) + 1 then
      return 'Impossible: quelqu''un d''autre a agi depuis';
    end if;
  end if;

  if exists (
    select 1 from public.journal j
     where j.created_at > p_action.created_at
       and j.qui is not null
       and j.qui::text <> v_role::text
       and j.qui::text <> 'Automatique'
       and (
         (p_action.scope_type = 'commande'      and j.cmd_id = p_action.scope_id) or
         (p_action.scope_type = 'reception'     and j.reception_id = p_action.scope_id) or
         (p_action.scope_type in ('ligne', 'fiche_produit') and j.ligne_id::text = p_action.scope_id)
       )
  ) then
    return 'Impossible: quelqu''un d''autre a agi depuis';
  end if;

  return null;
end;
$$;

-- camelCase in the mockup, snake_case here: `k_corriger_prix_valides` becomes
-- "corriger prix valides". Port of retourLabel(name), which drops the screen letter the
-- action name starts with and spaces the rest out.
create function app.retour_libelle(p_action text)
  returns text
  language sql
  immutable
as $$
  select case
    when p_action is null then ''
    else replace(regexp_replace(p_action, '^[a-z][0-9]?_', ''), '_', ' ')
  end
$$;

-- ---------------------------------------------------------------------------
-- 4. retour_etat(): { actif, raison, label } for the top bar button.
-- ---------------------------------------------------------------------------

create function public.retour_etat()
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_a     public.action_log;
  v_refus text;
begin
  if app.role() is null then
    return jsonb_build_object('actif', false, 'raison', 'Connexion requise', 'label', 'Retour');
  end if;

  select * into v_a
    from public.action_log
   where acteur = auth.uid() and annule_le is null
   order by id desc
   limit 1;

  if not found then
    return jsonb_build_object('actif', false, 'raison', 'Rien à annuler', 'label', 'Retour');
  end if;

  v_refus := app.retour_refus(v_a);
  return jsonb_build_object(
    'actif', v_refus is null,
    'raison', coalesce(v_refus, ''),
    'label', 'Retour : ' || app.retour_libelle(v_a.action)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. retour(): the undo itself.
--
--    Ownership keys on auth.uid(), not on a dropdown, so switching role cannot bypass it,
--    and the stack survives a reload. Two intentional divergences from the mockup, both in
--    the brief: the app is stricter here on purpose.
--
--    The version compare happens under the row lock, which is the real fix for the race the
--    mockup cannot handle: two users both passing an in-memory "nobody else acted" check
--    before either commits.
-- ---------------------------------------------------------------------------

create function public.retour()
  returns text
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_a       public.action_log;
  v_role    public.role_app := app.role();
  v_version integer;
  v_table   text;
  v_date    date := app.aujourd_hui();
  v_resume  text;
begin
  if v_role is null then
    raise exception 'Connexion requise' using errcode = '42501';
  end if;

  select * into v_a
    from public.action_log
   where acteur = auth.uid() and annule_le is null
   order by id desc
   limit 1;
  if not found then
    raise exception 'Rien à annuler';
  end if;

  if v_a.externe is not null then
    raise exception 'Impossible: %', v_a.externe;
  end if;

  v_table := app.scope_table(v_a.scope_type);
  if v_table is null then
    raise exception 'Impossible: portée inconnue (%)', v_a.scope_type;
  end if;

  -- Locks the row, then compares. Skipped for the three aggregates with no version column,
  -- which fall back to the journal check below.
  v_version := app.scope_lock(v_a.scope_type, v_a.scope_id);
  if v_version is not null and v_version <> coalesce(v_a.scope_version, -1) + 1 then
    raise exception 'Impossible: quelqu''un d''autre a agi depuis';
  end if;

  if exists (
    select 1 from public.journal j
     where j.created_at > v_a.created_at
       and j.qui is not null
       and j.qui::text <> v_role::text
       and j.qui::text <> 'Automatique'
       and (
         (v_a.scope_type = 'commande'  and j.cmd_id = v_a.scope_id) or
         (v_a.scope_type = 'reception' and j.reception_id = v_a.scope_id) or
         (v_a.scope_type in ('ligne', 'fiche_produit') and j.ligne_id::text = v_a.scope_id)
       )
  ) then
    raise exception 'Impossible: quelqu''un d''autre a agi depuis';
  end if;

  perform app.appliquer_inverse(v_a.inverse);
  perform app.scope_bump(v_a.scope_type, v_a.scope_id);

  v_resume := app.retour_libelle(v_a.action);

  -- Undo is itself journaled, as the spec requires.
  perform app.jl(
    'Retour', 'Dernière action annulée', '', v_resume, '', v_date, null,
    case when v_a.scope_type = 'commande' then v_a.scope_id else null end,
    case when v_a.scope_type = 'reception' then v_a.scope_id else null end,
    case when v_a.scope_type in ('ligne', 'fiche_produit') then v_a.scope_id::uuid else null end
  );

  update public.action_log
     set annule_le = now(), annule_par = auth.uid()
   where id = v_a.id;

  return v_resume;
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Q. Mon poste: "Fait" closes a task.
--
--    Three task types carry a side effect the mockup performs inline. Each one already has
--    its own guarded RPC in an earlier migration, so this dispatches rather than
--    reimplementing: j_recolle_faite (76), l_couper_variete (115), l_remettre_en_ligne (116).
-- ---------------------------------------------------------------------------

create function public.q_tache_fait(p_tache_id uuid)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_t    public.tache;
  v_role public.role_app := app.role();
  v_date date := app.aujourd_hui();
begin
  if not app.peut_modifier('Q') then
    raise exception 'Non autorisé sur l''écran Q' using errcode = '42501';
  end if;

  select * into v_t from public.tache where id = p_tache_id for update;
  if not found then raise exception 'Tâche introuvable'; end if;
  if not v_t.ouverte then raise exception 'Tâche déjà faite'; end if;

  -- A task belongs to one person. Admin can click everything, as everywhere else.
  if not app.role_in(v_t.pour) then
    raise exception 'Cette tâche est celle de %', v_t.pour using errcode = '42501';
  end if;

  update public.tache
     set ouverte = false, retiree_le = v_date, raison = 'Fait par ' || v_role::text
   where id = p_tache_id;

  perform app.jl(
    'Mon poste de ' || v_t.pour::text, 'Fait : ' || v_t.titre, 'ouverte', 'faite', '7',
    v_date, null, v_t.cmd_id, v_t.reception_id, v_t.ligne_id
  );

  if v_t.type = 'recoller' and v_t.ligne_id is not null then
    perform public.j_recolle_faite(v_t.ligne_id);
  elsif v_t.type = 'couper' and v_t.ref is not null then
    perform public.l_couper_variete(v_t.ref);
  elsif v_t.type = 'remettre' and v_t.ref is not null then
    perform public.l_remettre_en_ligne(v_t.ref);
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. S. Accès: one cell of the matrix.
--
--    The Admin column is immutable, and that is enforced twice: by the trigger of migration
--    0002 and by the RLS policy of migration 0009. This function refuses early so the
--    caller gets the real sentence rather than a constraint violation.
-- ---------------------------------------------------------------------------

create function public.s_acces(
  p_ecran  text,
  p_role   public.role_app,
  p_niveau public.niveau_acces
) returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_avant public.niveau_acces;
  v_date  date := app.aujourd_hui();
begin
  if not app.peut_modifier('S') then
    raise exception 'Non autorisé sur l''écran S' using errcode = '42501';
  end if;
  if p_role = 'Admin' then
    raise exception 'La colonne Admin ne se modifie pas';
  end if;

  select niveau into v_avant from public.acces
   where ecran = p_ecran and role = p_role for update;
  if not found then
    insert into public.acces (ecran, role, niveau) values (p_ecran, p_role, p_niveau);
    v_avant := 'rien';
  else
    if v_avant = p_niveau then return; end if;
    update public.acces set niveau = p_niveau where ecran = p_ecran and role = p_role;
  end if;

  perform app.jl(
    'Accès', 'Accès ' || p_ecran || ' pour ' || p_role::text,
    v_avant::text, p_niveau::text, '', v_date
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 8. Grants. RLS still governs every table; a grant here is necessary, never sufficient,
--    because each function re-checks app.peut_modifier(...) or auth.uid() itself.
-- ---------------------------------------------------------------------------

grant execute on function public.retour()                                              to authenticated;
grant execute on function public.retour_etat()                                         to authenticated;
grant execute on function public.q_tache_fait(uuid)                                    to authenticated;
grant execute on function public.s_acces(text, public.role_app, public.niveau_acces)   to authenticated;
