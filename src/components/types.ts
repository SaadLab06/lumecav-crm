/**
 * The prop contract every screen module honours.
 *
 * Screen U renders C, E, F, G, H, I, J, O, K and B inline inside itself. Embedded mode
 * drops the screen's own `<h2>` header and its back button, because U supplies both. It is
 * the direct equivalent of the mockup's `S.ui.dansParcours` flag.
 *
 * Wave 2 agents import this type rather than redeclaring the prop, so all 21 screens agree
 * on its name and its meaning.
 */
export interface ScreenProps {
  embedded?: boolean;
}
