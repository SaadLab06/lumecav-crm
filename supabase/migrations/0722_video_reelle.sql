-- 0722_video_reelle.sql
-- Step 33 for real (wave 11, docs/wave11/medias.md).
--
-- Until now the opening video was simulated: public.f_video (0300) set
-- reception.enregistrement on "Enregistrer la Vidéo" and, on "Arrêter la Vidéo", wrote the
-- bare name 'video_' || id || '.mp4' into reception.video. No file was ever recorded or
-- stored. The CRM now records the video in the page (or takes one filmed with the phone's
-- camera app), shows it back for review, uploads it to the `fichiers` bucket under
-- reception/{id}/video/{file} (src/adapters/storage.ts cheminFichier) and only then calls
-- this function, which records that path.
--
-- public.f_video_fichier(p_reception_id, p_chemin) keeps every guard of f_video:
--   * rights: F or G editable (app.peut_modifier, decision C2, no role literal);
--   * the reception exists and has no video yet;
--   * when the parcel is linked, the order is at statut 'Réception en cours';
-- and checks the file it records, as 0721 does for c_facture_lue:
--   * directly under reception/{p_reception_id}/video/, one file name, no deeper path;
--   * an object the CRM actually stored there, in bucket `fichiers`, whose stored type is a
--     video (the bucket only takes video/mp4, video/quicktime and video/webm as videos, 0714).
-- It then sets video = p_chemin and clears enregistrement (a simulated recording left
-- running before this wave), bumps version once, writes the same two Journal lines as
-- f_video, and traces the same Retour inverse under the same action name, so Retour puts
-- video and enregistrement back exactly as f_video's stop did.
--
-- public.f_video stays: the rows it wrote (live REC-2026-001 holds 'video_REC-2026-001.mp4')
-- and their Retour still depend on it, and tests/inverses.test.ts walks through it. The
-- screens no longer call it.
--
-- SECURITY DEFINER with the search_path its neighbours use; execute revoked from PUBLIC and
-- anon and granted to authenticated and service_role, as 0717 expects of every RPC.
-- Idempotent. Never an em dash.

create or replace function public.f_video_fichier(p_reception_id text, p_chemin text)
 returns void
 language plpgsql
 security definer
 set search_path to 'public', 'pg_catalog'
as $function$
declare
  v_avant public.reception;
  v_dossier text := 'reception/' || p_reception_id || '/video/';
  v_nom text;
begin
  if not (app.peut_modifier('F') or app.peut_modifier('G')) then
    raise exception 'Pas les droits pour la vidéo d''ouverture' using errcode = '42501';
  end if;

  select * into v_avant from public.reception where id = p_reception_id for update;
  if not found then raise exception 'Réception introuvable'; end if;
  if v_avant.video is not null then raise exception 'Vidéo déjà enregistrée'; end if;
  if v_avant.cmd_id is not null then
    if (select statut from public.commande where id = v_avant.cmd_id) <> 'Réception en cours' then
      raise exception 'Actif tant que Statut commande = Réception en cours';
    end if;
  end if;

  if coalesce(btrim(p_chemin), '') = '' then raise exception 'Fichier vidéo manquant'; end if;
  -- The video folder of this reception, one file name under it. starts_with, not LIKE, so a
  -- reception id is never read as a pattern.
  v_nom := substr(p_chemin, length(v_dossier) + 1);
  if not starts_with(p_chemin, v_dossier) or v_nom = '' or strpos(v_nom, '/') > 0 then
    raise exception 'Fichier vidéo hors du dossier de la réception (%)', v_dossier;
  end if;
  if not exists (
    select 1 from storage.objects o
     where o.bucket_id = 'fichiers' and o.name = p_chemin
       and coalesce(o.metadata->>'mimetype', '') like 'video/%'
  ) then
    raise exception 'Fichier vidéo introuvable dans le stockage';
  end if;

  update public.reception set video = p_chemin, enregistrement = null, version = version + 1
   where id = p_reception_id;

  perform reception_jl('Réception ' || p_reception_id, 'Vidéo d''ouverture enregistrée', '', p_chemin, '33', null, null, p_reception_id);
  if v_avant.cmd_id is not null then
    perform reception_jl('Commande ' || v_avant.cmd_id, 'Vidéo d''ouverture enregistrée (' || p_reception_id || ')', '', p_chemin, '33', 'Automatique', v_avant.cmd_id);
  end if;

  perform reception_action_log('f_video', 'reception', p_reception_id, v_avant.version,
    jsonb_build_object('table', 'reception', 'id', p_reception_id, 'set',
      jsonb_build_object('video', v_avant.video, 'enregistrement', v_avant.enregistrement)));
end;
$function$;

revoke all on function public.f_video_fichier(text, text) from public, anon;
grant execute on function public.f_video_fichier(text, text) to authenticated, service_role;
