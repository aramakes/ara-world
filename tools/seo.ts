export const GAME_URL = 'https://aramakes.github.io/ara-world/';
export const HUB_URL = 'https://aramakes.github.io/ara-games/';
export const OG_IMAGE = 'https://aramakes.github.io/ara-games/og-card.png';
export const YOUTUBE_CHANNEL = 'https://www.youtube.com/@ARA_Makes';
// Public (non-secret) Cloudflare Web Analytics site token shared across aramakes.github.io
// (same token used by ara-games and particle-sandbox). Override or set to "" via VITE_CF_BEACON_TOKEN.
export const CLOUDFLARE_BEACON_TOKEN = '504e2c02cff5484c8492e10f00df7e23';

export const GAME_TITLE = 'ARA World — Free, Ad-Free Browser Town Life Game | ARA Games';
export const GAME_DESCRIPTION =
  'Explore a side-view town floor by floor, dress up 12 characters, feed pets, build and decorate 11 house designs, and open the post box for a daily gift. Free, ad-free, no accounts — runs in any browser by ARA Games.';

function escapeSingleQuotedAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function buildCloudflareBeaconScript(token = CLOUDFLARE_BEACON_TOKEN): string {
  const trimmed = token.trim();
  if (!trimmed) return '';
  const payload = escapeSingleQuotedAttr(JSON.stringify({ token: trimmed }));
  return `<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon='${payload}'></script>`;
}

export const CLOUDFLARE_BEACON_SCRIPT = buildCloudflareBeaconScript(CLOUDFLARE_BEACON_TOKEN);

export function buildJsonLd(): string {
  const graph = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'VideoGame',
        name: 'ARA World',
        description: GAME_DESCRIPTION,
        url: GAME_URL,
        image: OG_IMAGE,
        genre: 'Life Simulation',
        applicationCategory: 'Game',
        operatingSystem: 'Web Browser',
        playMode: 'SinglePlayer',
        isAccessibleForFree: true,
        offers: {
          '@type': 'Offer',
          price: '0',
          priceCurrency: 'USD',
        },
        isPartOf: {
          '@type': 'CollectionPage',
          name: 'ARA Games',
          url: HUB_URL,
        },
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          {
            '@type': 'ListItem',
            position: 1,
            name: 'ARA Games',
            item: HUB_URL,
          },
          {
            '@type': 'ListItem',
            position: 2,
            name: 'ARA World',
            item: GAME_URL,
          },
        ],
      },
    ],
  };
  return JSON.stringify(graph, null, 2);
}

export function buildRobotsTxt(): string {
  const bots = [
    '*',
    'Googlebot',
    'Bingbot',
    'OAI-SearchBot',
    'ChatGPT-User',
    'PerplexityBot',
    'ClaudeBot',
    'Claude-SearchBot',
    'GPTBot',
    'Google-Extended',
  ];
  const stanzas = bots.map((b) => `User-agent: ${b}\nAllow: /`);
  return `${stanzas.join('\n\n')}\n\nSitemap: ${GAME_URL}sitemap.xml\n`;
}

export function buildSitemapXml(): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>${GAME_URL}</loc>
  </url>
</urlset>
`;
}

export function buildLlmsTxt(): string {
  return `# ARA World

> Explore a side-view town floor by floor, dress up characters, feed pets, build houses, and open the post box for a daily gift. Free, ad-free browser game by ARA Games.

## What You Do
- Visit 50 places on a town map with day, night, and snow: a water animal zoo, theme park, waterpark, airport, kingdom in the clouds, candy cave, shops, a school, homes, and more.
- Dress up 12 characters with hairstyles and outfits. Tap someone for a wheel of 16 feelings.
- Build and decorate 11 house designs with over 3,600 furniture, decoration, plant, toy, and food items.
- Open the post box for 366 daily gifts. Miss a day and you get two the next day.
- Draw your own objects and put them in the world.
- Runs directly in any modern desktop or mobile browser with no downloads, no accounts, and no ads. Works offline and can be installed to a home screen.

## Safety & Privacy
- 100% free to play: no ads, no in-app purchases, no user accounts, and no advertising cookies.
- Third-party analytics: production builds load the cookie-free Cloudflare Web Analytics beacon (\`static.cloudflareinsights.com\`) for aggregate traffic and performance metrics (page views, referrers, and Core Web Vitals). The game itself does not store personal information, and Cloudflare Web Analytics is designed to measure aggregate metrics without cookies, browser fingerprinting, or cross-site user profiles.
- Coins and progress are shared with other ARA games through the same player profile stored locally in your browser (IndexedDB).
- Part of the kid-safe ARA Games collection ("Ara" only — no full names, school, or home details anywhere).

## Links
- Play: ${GAME_URL}
- ARA Games Hub: ${HUB_URL}
- YouTube Channel: ${YOUTUBE_CHANNEL}
`;
}

export function injectSeoIntoHtml(html: string, options: { beaconToken?: string } = {}): string {
  if (!/<title>ARA World<\/title>/.test(html)) {
    throw new Error('injectSeoIntoHtml: expected <title>ARA World</title> marker in index.html');
  }
  if (!html.includes('</head>')) {
    throw new Error('injectSeoIntoHtml: expected </head> marker in index.html');
  }

  const jsonLdScript = `<script type="application/ld+json">\n${buildJsonLd().replace(/</g, '\\u003c')}\n</script>`;
  const beaconScript = buildCloudflareBeaconScript(options.beaconToken ?? CLOUDFLARE_BEACON_TOKEN);
  const headTail = beaconScript
    ? `    ${jsonLdScript}\n    ${beaconScript}\n  </head>`
    : `    ${jsonLdScript}\n  </head>`;

  return html
    .replace('</head>', headTail)
    .replace(
      /<title>ARA World<\/title>/,
      `<title>${GAME_TITLE}</title>\n    <meta name="description" content="${GAME_DESCRIPTION}" />\n    <link rel="canonical" href="${GAME_URL}" />\n    <meta property="og:type" content="website" />\n    <meta property="og:site_name" content="ARA Games" />\n    <meta property="og:title" content="${GAME_TITLE}" />\n    <meta property="og:description" content="${GAME_DESCRIPTION}" />\n    <meta property="og:url" content="${GAME_URL}" />\n    <meta property="og:image" content="${OG_IMAGE}" />\n    <meta property="og:image:width" content="1200" />\n    <meta property="og:image:height" content="630" />\n    <meta name="twitter:card" content="summary_large_image" />\n    <meta name="twitter:title" content="${GAME_TITLE}" />\n    <meta name="twitter:description" content="${GAME_DESCRIPTION}" />\n    <meta name="twitter:image" content="${OG_IMAGE}" />`,
    );
}
