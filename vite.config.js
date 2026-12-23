import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

// FilesHelper is served from the root of https://fileshelper.github.io/
export default defineConfig({
  base: '/',
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    // pdfjs-dist 4.x uses top-level await. ES2022 is supported by every Safari
    // version that also supports OPFS (15.2+), which the app already requires.
    target: 'es2022',
    sourcemap: false,
  },
  optimizeDeps: {
    esbuildOptions: { target: 'es2022' },
  },
  plugins: [
    VitePWA({
      // Keep our own service worker logic (legacy-cache migration, update prompt)
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.js',
      registerType: 'prompt',
      injectRegister: false,
      // public/manifest.webmanifest is the single source of truth
      manifest: false,
      injectManifest: {
        globPatterns: ['**/*.{js,mjs,css,html,png,svg,ico,webmanifest}'],
        globIgnores: ['404.html', 'sw.js', '**/node_modules/**/*'],
        // The pdf.js worker is ~1.4 MB; allow it to be precached for offline use
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
      },
      devOptions: {
        enabled: false,
      },
    }),
  ],
});
