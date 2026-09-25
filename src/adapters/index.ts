/**
 * The four seams between the CRM and the outside world. Each one is an interface with a
 * local driver selected by an env var, so swapping a local driver for a real one on the
 * VPS is a config change and never a code change. PLAN.md section 6.
 */
export { notifications, notificationDriver, LogDriver } from './notifications';
export type { Notification, NotificationDriver } from './notifications';

export { storage, storageAdapter, SupabaseStorageAdapter, cheminFichier, BUCKET } from './storage';
export type { StorageAdapter } from './storage';

export { wordpress, wordpressDriver, NoopWordPressDriver, idWooDepuisLien } from './wordpress';
export type { WordPressDriver } from './wordpress';

export { ai, aiDriver, FixturesAiDriver, N8nAiDriver } from './ai';
export type { AiDriver, RapportIA, LecturePiece, TypeDocument } from './ai';
