/**
 * The four seams between the CRM and the outside world. Each one is an interface with a
 * local driver selected by an env var, so swapping a local driver for a real one on the
 * VPS is a config change and never a code change. PLAN.md section 6.
 */
export { notifications, notificationDriver, LogDriver } from './notifications';
export type { Notification, NotificationDriver } from './notifications';

export { storage, storageAdapter, SupabaseStorageAdapter, cheminFichier, BUCKET } from './storage';
export type { StorageAdapter } from './storage';

export {
  wordpress,
  wordpressDriver,
  NoopWordPressDriver,
  ServeurWordPressDriver,
  analyserLienProduit,
  estLienEdition,
  normaliserLien,
  interpreterWoo,
  MESSAGE_INTROUVABLE,
  MESSAGE_LIEN_INVALIDE,
} from './wordpress';
export type { WordPressDriver, ResolutionWoo, LienProduit } from './wordpress';

export { ai, aiDriver, FixturesAiDriver, N8nAiDriver, interpreterVerification } from './ai';
export type { AiDriver, RapportIA, DemandeVerif, LecturePiece, TypeDocument } from './ai';
