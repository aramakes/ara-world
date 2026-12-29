import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildCloudflareBeaconScript,
  buildJsonLd,
  buildLlmsTxt,
  buildRobotsTxt,
  buildSitemapXml,
  CLOUDFLARE_BEACON_SCRIPT,
  CLOUDFLARE_BEACON_TOKEN,
  GAME_TITLE,
  GAME_URL,
  HUB_URL,
  injectSeoIntoHtml,
} from './seo.ts';

const ROOT = resolve(import.meta.dirname, '..');
const readRepoFile = (relPath: string) => readFileSync(resolve(ROOT, relPath), 'utf8');

describe('SEO kit for ARA World', () => {
  describe('buildJsonLd', () => {
    it('produces valid JSON with VideoGame and BreadcrumbList', () => {
      const parsed = JSON.parse(buildJsonLd());
      expect(parsed['@context']).toBe('https://schema.org');
      const types = parsed['@graph'].map((n: { '@type': string }) => n['@type']);
      expect(types).toContain('VideoGame');
      expect(types).toContain('BreadcrumbList');
    });

    it('VideoGame has correct name, url, genre, and free offer', () => {
      const parsed = JSON.parse(buildJsonLd());
      const game = parsed['@graph'].find((n: { '@type': string }) => n['@type'] === 'VideoGame');
      expect(game.name).toBe('ARA World');
      expect(game.url).toBe(GAME_URL);
      expect(game.genre).toBe('Life Simulation');
      expect(game.isAccessibleForFree).toBe(true);
      expect(game.offers.price).toBe('0');
      expect(game.isPartOf.name).toBe('ARA Games');
      expect(game.isPartOf.url).toBe(HUB_URL);
    });

    it('escapes < characters for safe inline embedding', () => {
      const jsonLd = buildJsonLd();
      expect(jsonLd).not.toContain('<script');
    });
  });

  describe('buildRobotsTxt', () => {
    it('allows all bots and declares the sitemap', () => {
      const txt = buildRobotsTxt();
      expect(txt).toContain('User-agent: *\nAllow: /');
      expect(txt).toContain('User-agent: Googlebot\nAllow: /');
      expect(txt).toContain('User-agent: ClaudeBot\nAllow: /');
      expect(txt).toContain(`Sitemap: ${GAME_URL}sitemap.xml`);
    });
  });

  describe('buildSitemapXml', () => {
    it('lists the game URL', () => {
      const xml = buildSitemapXml();
      expect(xml).toContain('<?xml version="1.0" encoding="UTF-8"?>');
      expect(xml).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');
      expect(xml).toContain(`<loc>${GAME_URL}</loc>`);
    });
  });

  describe('buildLlmsTxt and README privacy alignment', () => {
    it('describes the game and links to hub and play URL', () => {
      const txt = buildLlmsTxt();
      expect(txt).toContain('# ARA World');
      expect(txt).toContain(GAME_URL);
      expect(txt).toContain(HUB_URL);
      expect(txt).toContain('Safety & Privacy');
    });

    it('accurately discloses third-party Cloudflare Web Analytics in llms.txt and README.md', () => {
      const docs: Array<[string, string]> = [
        ['llms.txt', buildLlmsTxt()],
        ['README.md', readRepoFile('README.md')],
      ];
      for (const [label, content] of docs) {
        expect(content, label).toMatch(/third-party/i);
        expect(content, label).toMatch(/Cloudflare Web Analytics/i);
        expect(content, label).toContain('static.cloudflareinsights.com');
        expect(content, label).toMatch(/cookie-free/i);
        expect(content, label).toMatch(/aggregate traffic and performance metrics/i);
        expect(content, label).toMatch(/does not store personal information/i);
        expect(content, label).not.toMatch(/no personal data collected/i);
        expect(content, label).not.toMatch(/no cross-site tracking/i);
        expect(content, label).not.toMatch(/\bno tracking\b/i);
      }
      expect(readRepoFile('README.md')).toContain('VITE_CF_BEACON_TOKEN');
    });
  });

  describe('Cloudflare beacon', () => {
    it('has the default public site token and script URL', () => {
      expect(CLOUDFLARE_BEACON_SCRIPT).toContain('https://static.cloudflareinsights.com/beacon.min.js');
      expect(CLOUDFLARE_BEACON_SCRIPT).toContain(JSON.stringify({ token: CLOUDFLARE_BEACON_TOKEN }));
      expect(CLOUDFLARE_BEACON_SCRIPT).toContain('data-cf-beacon');
    });

    it('supports disabling via empty/whitespace token and safely escapes custom tokens', () => {
      expect(buildCloudflareBeaconScript('')).toBe('');
      expect(buildCloudflareBeaconScript('   ')).toBe('');

      const custom = buildCloudflareBeaconScript(`abc'123<&>`);
      expect(custom).toContain('static.cloudflareinsights.com/beacon.min.js');
      expect(custom).toContain('&#39;');
      expect(custom).toContain('&lt;');
      expect(custom).toContain('&amp;');
      expect(custom).toContain('&gt;');
      expect(custom).not.toContain(`abc'123<&>`);
    });
  });

  describe('injectSeoIntoHtml', () => {
    const baseHtml = `<!doctype html>
<html lang="en">
  <head>
    <title>ARA World</title>
  </head>
  <body>
    <script type="module" src="/src/main.ts"></script>
  </body>
</html>`;

    it('replaces the title and adds meta tags', () => {
      const out = injectSeoIntoHtml(baseHtml);
      expect(out).toContain(`<title>${GAME_TITLE}</title>`);
      expect(out).toContain('name="description"');
      expect(out).toContain('rel="canonical"');
      expect(out).toContain('property="og:title"');
      expect(out).toContain('name="twitter:card"');
      expect(out).not.toContain('<title>ARA World</title>');
    });

    it('injects JSON-LD and Cloudflare beacon before </head>', () => {
      const out = injectSeoIntoHtml(baseHtml);
      expect(out).toContain('application/ld+json');
      expect(out).toContain('static.cloudflareinsights.com/beacon.min.js');
      expect(out).toContain(CLOUDFLARE_BEACON_TOKEN);
      const headClose = out.indexOf('</head>');
      const jsonLdPos = out.indexOf('application/ld+json');
      const beaconPos = out.indexOf('cloudflareinsights');
      expect(jsonLdPos).toBeLessThan(headClose);
      expect(beaconPos).toBeLessThan(headClose);
    });

    it('omits the beacon when beaconToken is empty or whitespace', () => {
      for (const token of ['', '   ']) {
        const out = injectSeoIntoHtml(baseHtml, { beaconToken: token });
        expect(out).toContain('application/ld+json');
        expect(out).not.toContain('cloudflareinsights');
      }
    });

    it('escapes < in the JSON-LD payload', () => {
      const out = injectSeoIntoHtml(baseHtml);
      const jsonLdMatch = out.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
      expect(jsonLdMatch).not.toBeNull();
      expect(jsonLdMatch![1]).not.toContain('<');
    });

    it('fails loudly if required HTML markers are missing', () => {
      expect(() => injectSeoIntoHtml('<html><head><title>Other</title></head></html>')).toThrow(/title/);
      expect(() => injectSeoIntoHtml('<html><title>ARA World</title></html>')).toThrow(/<\/head>/);
    });
  });

  describe('single source of truth wiring', () => {
    it('keeps index.html free of duplicated SEO tags and transforms cleanly', () => {
      const html = readRepoFile('index.html');
      expect(html).toContain('<title>ARA World</title>');
      expect(html).not.toContain('application/ld+json');
      expect(html).not.toContain('cloudflareinsights');
      expect(html).not.toContain('property="og:');
      expect(html).not.toContain('name="twitter:');
      expect(html).not.toContain('rel="canonical"');
      expect(html).not.toContain('name="description"');

      const out = injectSeoIntoHtml(html);
      expect(out).toContain(`<title>${GAME_TITLE}</title>`);
      expect(out).toContain('application/ld+json');
      expect(out).toContain('static.cloudflareinsights.com/beacon.min.js');
    });

    it('does not keep duplicate static SEO files under public/', () => {
      for (const name of ['robots.txt', 'sitemap.xml', 'llms.txt']) {
        expect(existsSync(resolve(ROOT, 'public', name)), `public/${name} should be emitted by Vite build`).toBe(false);
      }
    });

    it('wires tools/seo.ts into vite.config.ts as a build-only plugin', () => {
      const config = readRepoFile('vite.config.ts');
      expect(config).toContain("from './tools/seo.ts'");
      expect(config).toContain("apply: 'build'");
      expect(config).toContain('transformIndexHtml');
      expect(config).toContain('generateBundle');
      expect(config).toContain('VITE_CF_BEACON_TOKEN');
      expect(config).toContain("fileName: 'robots.txt'");
      expect(config).toContain("fileName: 'sitemap.xml'");
      expect(config).toContain("fileName: 'llms.txt'");
    });
  });
});
