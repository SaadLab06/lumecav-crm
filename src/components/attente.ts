/**
 * Port of the mockup's `attenteDe(qui2)`, line 2530.
 *
 * Everyone sees every step, but not every detail. A step's real actor list collapses into
 * one of three coarse labels, and that label is all LUMECAV and Gauthier ever see of
 * someone else's step: no files, no who, no when, no amounts. CBDOO here means "someone at
 * the company other than LUMECAV and Gauthier", the CRM's own domain being cbdoo.fr.
 *
 * `src/domain/parcours.ts` owns the step derivation and exports the one implementation.
 * This module is the re-export its own TODO asked for, so the label can never drift
 * between the component and the redacted step list the server sends.
 */
export { attenteDe } from '@/domain/parcours';
