-- 0714_storage_taille_et_types.sql
-- SECURITY_AUDIT.md M-2.
--
-- The `fichiers` bucket (0709) had no size or type limit of its own, so any signed-in
-- role could park an HTML page or an executable in it. It stays private, the path
-- policies of 0710 stay as they are, and the bucket now accepts only what the CRM
-- actually uploads through src/adapters/storage.ts (FileField):
--   * photos: parcel label and box (F), samples (G), product photo (H), tracking
--     capture (C), phone pictures of a quote or an invoice. HEIC/HEIF because iPhones
--     shoot in it by default;
--   * videos: the parcel opening video (G, step 33): mp4, quicktime (iPhone .mov), webm
--     (browser capture);
--   * PDFs: quotes, invoices, payment proofs, supplier analyses, credit notes.
-- 50 MiB matches the global limit in supabase/config.toml ([storage] file_size_limit),
-- which the opening video needs.

update storage.buckets
   set public = false,
       file_size_limit = 52428800,
       allowed_mime_types = array[
         'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif',
         'video/mp4', 'video/quicktime', 'video/webm',
         'application/pdf'
       ]
 where id = 'fichiers';
