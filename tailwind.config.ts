import type { Config } from 'tailwindcss';

/**
 * Every colour below is a pointer into the custom properties declared once in
 * `src/index.css`, which are the verbatim `:root` block of the v31 mockup. The hex
 * values live there and nowhere else, so the mockup stylesheet stays the single source
 * of truth and a token change never has to be made twice.
 *
 * Two of these are load bearing rather than decorative: `btn` (pale yellow) means
 * "do this now" and `sel` (light green) means "already done". Colour is state here.
 */
const config: Config = {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        bg: 'var(--bg)',
        card: 'var(--card)',
        ink: 'var(--ink)',
        muted: 'var(--muted)',
        line: 'var(--line)',

        lukasz: 'var(--lukasz)',
        karol: 'var(--karol)',
        lumecav: 'var(--lumecav)',
        gauthier: 'var(--gauthier)',
        jay: 'var(--jay)',

        auto: 'var(--auto)',
        data: 'var(--data)',

        orange: 'var(--orange)',
        'orange-bg': 'var(--orange-bg)',
        ok: 'var(--ok)',
        'ok-bg': 'var(--ok-bg)',
        sim: 'var(--sim)',
        'sim-bg': 'var(--sim-bg)',
        pill: 'var(--pill)',

        btn: 'var(--btn)',
        'btn-line': 'var(--btn-line)',
        'btn-hover': 'var(--btn-hover)',
        'btn-ink': 'var(--btn-ink)',
        sel: 'var(--sel)',
        'sel-line': 'var(--sel-line)',
        'sel-ink': 'var(--sel-ink)',
        next: 'var(--next)',
        'next-line': 'var(--next-line)',
      },
      fontFamily: {
        sans: ['Archivo', 'system-ui', 'sans-serif'],
      },
      fontSize: {
        base: ['14px', '1.45'],
      },
    },
  },
  plugins: [],
};

export default config;
