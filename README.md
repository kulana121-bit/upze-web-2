# UpZe Web Lite

The live UpZe Web 2 (v22) with the heavy features cut — original v22 design
(soft graphite, Inter, Orb dock, artwork colours) kept exactly. Made 29 Dec 2026
on Ravi's order: "sab cut", then "sirf feature cut karna tha" (design unchanged).

**Cut:** video mode, EQ/3D/limiter, visualizer, offline downloads, Stats/Wrapped,
local files, crossfade/gapless, theme presets + accent picker, voice
search, SponsorBlock, share-lyrics-card, Home Focus Bento deck/Daylist/Customize
Home/Pin to Home, big Settings categories.

**Kept:** Home shelves (recently played, On repeat, liked, playlists, feed, moods),
Explore/Browse, Search (YouTube Music + JioSaavn, type filters), player
(play/pause/next/prev/seek/shuffle/repeat/queue/Up next/Related/like, Infinite
play, radio, sleep timer, speed, MediaSession), synced lyrics (LRCLIB), Liked,
History, Playlists, Library, saved albums/artists + follows, queues, backup
export/import, PWA (network-first service worker, cache v24).

Static site: catalogue calls in `public/js/api.js` go browser-direct (JioSaavn
via a public CORS mirror, YouTube via a public Invidious instance with Piped
fallback). No server needed for the hosted site (server.js + lib/ kept in repo for local use). Your likes/playlists/history/settings from Web 2
keep working — same localStorage keys.
