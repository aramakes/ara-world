# ARA World

A side-view town to explore: visit places floor by floor, dress people up, feed them and the pets, build and
decorate houses, and open the post box for a gift every day.

**Play:** https://aramakes.github.io/ara-world/

It's one of the [ARA Games](https://aramakes.github.io/ara-games/), made from Ara's notebook pages: her lists and
drawings are the spec, and on ARA Makes she checks the game against them.

## What's in it

| | |
|---|---|
| Places | 50, on a town map with day, night and snow: a water animal zoo, theme park, waterpark, airport, kingdom in the clouds, candy cave, shops, a school, homes and more. Swipe up and down through their floors |
| People | 12 characters to dress up, give hairstyles and feed. Tap someone for a wheel of 16 feelings |
| Houses | 11 designs to build on the map, then furnish in build mode |
| Things | Over 3,600: furniture, decorations, plants, toys and food. Fridges, boxes and shelves open, and their things are inside |
| Every day | 366 daily gifts at the post office. Miss a day and you get two the next day |
| Read aloud | A speaker button narrates the welcome, every place and floor sign, and 40 featured things you can tap. The clips are cut by a local voice model (`npm run voice`); with the voice off, or a clip missing, the game stays silent and fully playable |
| Draw pad | Draw your own objects and put them in the world |

It works offline and can be installed to a tablet's home screen. Coins are shared with the other ARA games through
the same player profile in the browser.

## Run it

Needs Node.js 22 or later.

```
npm install
npm run dev        # play it at the address Vite prints
npm run check      # type-check, unit tests, and every data file checked against its rules
npm run voice      # cut the read-aloud clips into public/audio (downloads a voice model once, into .hf-cache)
npm run build      # the site, in dist/ (relative paths, works from any folder)
npm run e2e        # headless play tests in a hidden browser (run `npx playwright install chromium` once first)
```

Every push to `main` is checked, built and published to GitHub Pages ([`.github/workflows/pages.yml`](.github/workflows/pages.yml)).

## What's where

| Path | What it is |
|---|---|
| `src/app/` | The game itself: its scenes, saving, and the shared player |
| `src/world/` | Inside a place: its scene, the people in it and what they do |
| `src/ui/` | The screens: title, map, menus, wardrobe, builder, draw pad, post box, feelings wheel, music |
| `src/art/` | Drawing the people, places and things |
| `src/data/*.json` | The content: places, characters, houses, items, daily gifts, feelings and shelf stock |
| `schemas/` | The rules each kind of content must follow, with tests |
| `tools/validate-data.ts` | Checks every data file against its rules (`npm run validate`) |
| `tools/seo.ts` | Single source for production SEO/AI-discovery tags, `robots.txt`, `sitemap.xml`, and `llms.txt` (wired in `vite.config.ts`) |
| `tools/voicegen.ts` | Cuts the read-aloud clips (`npm run voice`); the game and the tests check the result |
| `tools/smoke.ts`, `play-test.ts`, `menu-test.ts`, `draw-test.ts`, `build-test.ts` | The headless play tests (`npm run e2e`) |
| [`ROADMAP.md`](ROADMAP.md) | What's done and what's next |

## Adding content

Content is data, not code. Each kind of entry has a validator in `schemas/`, and `npm run check` fails on anything
that breaks one, so new places, items or gifts are written to those rules and checked before they ship. Some older
tools here (`npm run gen`, `prompts/`) wrote content with a local model, which is no longer available; content is now
written by hand to the same rules.

## Rules

- "Ara" only: no full names, school or home anywhere in the code, the site or the commits.
- The games are for children: no ads, no purchases and no accounts.
- Analytics: production builds load third-party, cookie-free Cloudflare Web Analytics (`static.cloudflareinsights.com`) for aggregate traffic and performance metrics (page views, referrers, and Core Web Vitals). The game itself does not store personal information, and Cloudflare Web Analytics is designed to measure aggregate metrics without cookies, browser fingerprinting, or cross-site user profiles. Override the public site token at build time with `VITE_CF_BEACON_TOKEN` (or set it to an empty string to disable the beacon).
