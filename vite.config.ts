import { defineConfig, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import {
  buildLlmsTxt,
  buildRobotsTxt,
  buildSitemapXml,
  injectSeoIntoHtml,
} from './tools/seo.ts';

// Build-time SEO & AI-engine discovery: inject meta tags, JSON-LD, and optional Cloudflare beacon
// into dist/index.html, and emit robots.txt, sitemap.xml, and llms.txt from a single source (tools/seo.ts).
// Keeps `npm run dev` and headless e2e tests completely local.
const araWorldSeo = (): Plugin => ({
  name: 'ara-world-seo',
  apply: 'build',
  transformIndexHtml(html) {
    return injectSeoIntoHtml(html, { beaconToken: process.env.VITE_CF_BEACON_TOKEN });
  },
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: 'robots.txt', source: buildRobotsTxt() });
    this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: buildSitemapXml() });
    this.emitFile({ type: 'asset', fileName: 'llms.txt', source: buildLlmsTxt() });
  },
});

export default defineConfig({
  base: './',
  plugins: [
    araWorldSeo(),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'ARA World',
        short_name: 'ARA World',
        display: 'fullscreen',
        orientation: 'landscape',
        background_color: '#ffc4dc',
        theme_color: '#ff8fb8',
        icons: [{ src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
      },
      workbox: { globPatterns: ['**/*.{js,css,html,svg,json,png,mp3}'], maximumFileSizeToCacheInBytes: 20 * 1024 * 1024 },
    }),
  ],
  test: { include: ['schemas/**/*.test.ts', 'src/**/*.test.ts', 'tools/**/*.test.ts'] },
});
