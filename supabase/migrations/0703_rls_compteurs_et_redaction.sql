-- 0703_rls_compteurs_et_redaction.sql
-- Wave 5, findings 5 and 2 of docs/review-wave4.md. Both are RLS, so they travel together.
--
-- Forward only: no existing migration is edited. Never an em dash.

-- ---------------------------------------------------------------------------
-- Finding 5. public.reception_seq was created in 0300 without `enable row level
-- security`, so Supabase's default grants left anon and authenticated holding INSERT,
-- UPDATE, DELETE and TRUNCATE on the counter reception_next_id() reads. The review proved
-- it with an anon insert inside a rolled-back transaction. It was the only table in public
-- reading false and false in pg_class.
--
-- Enabled and forced with no policy at all, which is the right shape for a table only
-- `security definer` functions touch: the functions are owned by postgres, which holds
-- BYPASSRLS, so reception_next_id() keeps working from inside f_nouvelle while every path
-- through PostgREST is shut. The grants are revoked as well, so the refusal happens at the
-- privilege check rather than at the policy, and the table never appears in the schema
-- PostgREST publishes.
-- ---------------------------------------------------------------------------

alter table public.reception_seq enable row level security;
alter table public.reception_seq force  row level security;
revoke all on table public.reception_seq from anon, authenticated;

comment on table public.reception_seq is
  'REC-YYYY-NNN counter, one row per calendar year. RLS enabled and forced with no policy and no grant: only reception_next_id(), reached from the security definer f_nouvelle(), writes it.';

-- The same audit over every other helper table.
--
-- public._compteur already had RLS enabled and forced in 0200, so it was never reachable,
-- but the default grants were still sitting on it. Revoked for symmetry, so the two
-- counters are protected the same way rather than one by policy and one by accident.
revoke all on table public._compteur from anon, authenticated;

-- app.horloge is the third. It was never exposed (schema app is not published over
-- PostgREST and no table grant was ever issued on it), so this is defence in depth rather
-- than a live hole, and it makes the invariant "every table in this database has RLS on"
-- true without an exception to remember.
alter table app.horloge enable row level security;
alter table app.horloge force  row level security;
revoke all on table app.horloge from anon, authenticated;

-- The three helpers 0300 declares before its RPCs are internal: they are called from
-- inside security definer functions and never by a client. They kept the default PUBLIC
-- execute grant, which put reception_next_id() on the PostgREST RPC surface as a second
-- way to bump the same counter.
revoke all on function public.reception_next_id() from public, anon, authenticated;
revoke all on function public.reception_jl(text, text, text, text, text, public.acteur, text, text, uuid)
  from public, anon, authenticated;
revoke all on function public.reception_action_log(text, text, text, int, jsonb, text)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Finding 2. LUMECAV held a direct select on commande, ligne and avoir.
--
-- PLAN.md section 1.6 resolves the redaction problem by taking the direct read away:
-- "LUMECAV and Gauthier get no direct select on commande, ligne, avoir or fiche_produit at
-- all. They read orders exclusively through parcours_etapes(p_id text)". The policies
-- shipped as peut_voir('A') or peut_voir('C') on the first two and peut_voir('C') on the
-- third, and the seeded matrix grants LUMECAV voir on C, so a PostgREST select as LUMECAV
-- returned montant, iban_lu, preuve_virement, devis_fichier, facture_fichier and
-- prix_achat_g. fiche_produit was already correct, on peut_voir('K').
--
-- Why screen A and not a role name. Decision C2 forbids a role literal in a policy, and
-- the rule we need to express is "this role is one the Parcours redacts". That set is not
-- arbitrary: `externe` is true for exactly the people who do not own the orders board, and
-- screen A, the Commandes kanban, is the matrix cell that separates the two groups.
-- Requiring peut_voir('A') therefore states the rule in the matrix's own vocabulary and
-- stays editable on screen S: grant someone A and they become an orders person, with the
-- direct read that goes with it. Screen C stays what it is, the order detail permission,
-- and still governs every write through peut_modifier('C'); it simply stops being a read
-- key for the three tables that carry the amounts.
--
-- The RPC path is untouched: parcours_etapes and every *_corriger_* function is
-- security definer and does not consult these policies, so LUMECAV's Parcours, Colis,
-- Scan and Stock screens are unaffected. What is affected, by design, is any direct
-- PostgREST select on these three tables from a LUMECAV or Gauthier session: it now
-- returns nothing, which is the point. The browser cannot decline to render what it was
-- never sent.
-- ---------------------------------------------------------------------------

drop policy commande_select on public.commande;
create policy commande_select on public.commande
  for select to authenticated
  using (app.peut_voir('A'));

drop policy ligne_select on public.ligne;
create policy ligne_select on public.ligne
  for select to authenticated
  using (app.peut_voir('A'));

drop policy avoir_select on public.avoir;
create policy avoir_select on public.avoir
  for select to authenticated
  using (app.peut_voir('A'));
