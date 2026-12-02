import { defineConfig } from 'vite';

// Relative asset paths, so the built site works from any folder (GitHub Pages serves it under /gaia/).
export default defineConfig({ base: './' });
