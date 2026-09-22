-- 0002_identity.sql
-- Identity (`profil`), the runtime permission matrix (`acces`) and the four `app.*`
-- helpers every RLS policy goes through.
--
-- No policy anywhere in this schema names a role literally. The only exceptions,
-- all of them stated in PLAN.md section 1.6 and decision C2, are:
--   * the 'Admin' short-circuit inside app.peut_voir / app.peut_modifier,
--   * the trigger that refuses an update to an Admin row of `acces`,
--   * the `journal` and `tache` visibility policies (migration 0009).

create table public.profil (
  id         uuid primary key references auth.users (id) on delete cascade,
  role       public.role_app not null unique,
  nom        text,
  created_at timestamptz not null default now()
);

comment on table public.profil is
  'One row per seeded account, one account per role. role is unique because the mockup treats roles as people (assumption A3).';

create table public.acces (
  ecran      char(1) not null,
  role       public.role_app not null,
  niveau     public.niveau_acces not null default 'rien',
  created_at timestamptz not null default now(),
  primary key (ecran, role)
);

comment on table public.acces is
  'Screen letter x role permission matrix, seeded from accesDefaut() and editable at runtime on screen S. The matrix is data, not a compile-time constant.';

-- ---------------------------------------------------------------------------
-- app.* helpers
--
-- security definer so they can read profil and acces without the caller needing
-- a select policy on them, and without the policies on those two tables becoming
-- mutually recursive. stable so the planner caches them per statement.
-- ---------------------------------------------------------------------------

create function app.role()
  returns public.role_app
  language sql
  stable
  security definer
  set search_path = public, pg_catalog
as $$
  select p.role from public.profil p where p.id = auth.uid()
$$;

comment on function app.role() is
  'The app role of the connected user, read from profil. Null when signed out.';

create function app.niveau(ecran char)
  returns public.niveau_acces
  language sql
  stable
  security definer
  set search_path = public, pg_catalog
as $$
  select coalesce(
    (select a.niveau
       from public.acces a
      where a.ecran = $1
        and a.role = app.role()),
    'rien'::public.niveau_acces
  )
$$;

comment on function app.niveau(char) is
  'Access level of the connected user on one screen letter. Defaults to rien when the cell is missing.';

create function app.peut_voir(ecran char)
  returns boolean
  language sql
  stable
  security definer
  set search_path = public, pg_catalog
as $$
  select app.role() = 'Admin'::public.role_app
      or app.niveau($1) in ('voir'::public.niveau_acces, 'modifier'::public.niveau_acces)
$$;

comment on function app.peut_voir(char) is
  'Read gate. Admin short-circuits to true: "Admin can click everything".';

create function app.peut_modifier(ecran char)
  returns boolean
  language sql
  stable
  security definer
  set search_path = public, pg_catalog
as $$
  select app.role() = 'Admin'::public.role_app
      or app.niveau($1) = 'modifier'::public.niveau_acces
$$;

comment on function app.peut_modifier(char) is
  'Write gate. Admin short-circuits to true: "Admin can click everything".';

-- ---------------------------------------------------------------------------
-- The Admin row of the matrix is immutable, enforced here rather than in client code.
-- ---------------------------------------------------------------------------

create function app.acces_admin_immuable()
  returns trigger
  language plpgsql
as $$
begin
  if old.role = 'Admin'::public.role_app then
    raise exception 'La ligne Admin de la matrice d''accès est immuable'
      using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

create trigger acces_admin_immuable
  before update or delete on public.acces
  for each row
  execute function app.acces_admin_immuable();

-- ---------------------------------------------------------------------------
-- Grants. RLS (migration 0009) is what actually decides who sees what; these only
-- make the helper schema reachable.
-- ---------------------------------------------------------------------------

grant usage on schema app to anon, authenticated, service_role;

grant execute on function app.role()                to anon, authenticated, service_role;
grant execute on function app.niveau(char)          to anon, authenticated, service_role;
grant execute on function app.peut_voir(char)       to anon, authenticated, service_role;
grant execute on function app.peut_modifier(char)   to anon, authenticated, service_role;
