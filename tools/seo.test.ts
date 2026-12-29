import { describe, expect, it } from 'vitest';
import {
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

  describe('buildLlmsTxt', () => {
    it('describes the game and links to hub and play URL', () => {
      const txt = buildLlmsTxt();
      expect(txt).toContain('# ARA World');
      expect(txt).toContain(GAME_URL);
      expect(txt).toContain(HUB_URL);
      expect(txt).toContain('Safety & Privacy');
      expect(txt).toContain('Cloudflare Web Analytics');
    });
  });

  describe('Cloudflare beacon', () => {
    it('has the correct token and script URL', () => {
      expect(CLOUDFLARE_BEACON_SCRIPT).toContain('https://static.cloudflareinsights.com/beacon.min.js');
      expect(CLOUDFLARE_BEACON_SCRIPT).toContain(CLOUDFLARE_BEACON_TOKEN);
      expect(CLOUDFLARE_BEACON_SCRIPT).toContain('data-cf-beacon');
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

    it('escapes < in the JSON-LD payload', () => {
      const out = injectSeoIntoHtml(baseHtml);
      const jsonLdMatch = out.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
      expect(jsonLdMatch).not.toBeNull();
      expect(jsonLdMatch![1]).not.toContain('<');
    });
  });
});
