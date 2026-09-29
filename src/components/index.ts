/**
 * The shared primitives, all built from the v31 mockup's CSS classes.
 *
 * PLAN.md risk R3: four agents reading four docs can produce four slightly different
 * button styles. Every button, block, pill and dot comes from here, and no screen writes
 * raw markup for a control that already exists in this list.
 */
export type { ScreenProps } from './types';
export type { EcranCRM } from './ecrans';
export { ECRANS, ecran, cheminDe } from './ecrans';

export { Btn, Actions } from './Btn';
export type { BtnProps, BtnKind } from './Btn';
export { SimBtn } from './SimBtn';
export { Block, Kv, KvLigne } from './Block';
export { Hdr, TitreEcran } from './Hdr';
export { Pill, Badge } from './Pill';
export { Dot } from './Dot';
export { Who } from './Who';
export { Table, Tr } from './Table';
export { Row } from './Row';
export { Empty } from './Empty';
export { Form, Field, Texte, Select, Zone, Check } from './Field';
export { FileField } from './FileField';
export { ChoixMedia } from './ChoixMedia';
export type { ChoixMediaProps } from './ChoixMedia';
export { Camera } from './Camera';
export { EtiquetteZebra, NoteImprimante } from './EtiquetteZebra';
export type { EtiquetteZebraProps } from './EtiquetteZebra';
export { imprimer, useImpression } from './Impression';
export type { FormatImpression } from './Impression';
export { Kanban, KanbanCol, KanbanCard } from './Kanban';
export { Toast } from './Toast';
export { toast } from './toastStore';
export { AttenteDe } from './AttenteDe';
export { SuiteEtapes } from './SuiteEtapes';
export { attenteDe } from './attente';
export { EcranNonVisible } from './EcranNonVisible';
export { EnAttenteDeLukasz } from './EnAttenteDeLukasz';
export type { CodeLukasz } from './EnAttenteDeLukasz';
export { Placeholder } from './Placeholder';
export { AuthGate, Layout, EcranParDefaut, Introuvable } from './Layout';
export { Nav } from './Nav';
export { TopBar } from './TopBar';
export { Login } from './Login';
