# UpZe Web 1.0

> **GitHub Pages edition (upze-web-2):** this repo also runs as a static site — the catalogue
> calls in `public/js/api.js` go browser-direct (JioSaavn via a public CORS mirror, YouTube via a
> public Invidious instance), so no server is needed for the hosted link. The original local
> server (`server.js`) is kept for running it yourself.

UpZe music for the browser — the same soft-graphite design, Aura player and screens as the Android app,
playing from **YouTube Music** and **JioSaavn**. NetEase ("EaseNet") is removed.

## Start it (2 minutes)
1. Install **Node.js 18 or newer** (LTS from https://nodejs.org). Nothing else — no `npm install` needed.
2. Unzip this folder.
3. Windows: double-click **start.bat**. Mac / Linux: run `./start.sh`. Android (Termux): `pkg install nodejs`, then `sh start.sh`.
4. The app opens at **http://localhost:8787**. In Chrome/Edge use *Install app* in the address bar to get it as a desktop app.

Open it from your phone on the same Wi-Fi: `HOST=0.0.0.0 node server.js` (Windows: `set HOST=0.0.0.0 && node server.js`),
then visit `http://<your-computer's-IP>:8787`. Other port: `PORT=9000 node server.js`.

## Why there is a small local server (and why it is safe)
YouTube Music and JioSaavn don't allow other websites to read their data from a browser (no CORS), so a pure web page
cannot search them. `server.js` runs **on your own computer**, has **no dependencies**, stores **nothing on disk**, and
talks only to music.youtube.com and jiosaavn.com. It is not a third-party proxy:
- **YouTube songs** play in YouTube's **official embedded player** (youtube-nocookie.com). No stream is downloaded or deciphered.
- **JioSaavn songs** play **straight from JioSaavn's CDN** (saavncdn.com) in your browser. Audio never passes through the server.
- **Lyrics** come from LRCLIB directly.
- It listens on 127.0.0.1 only (unless you set HOST), sends strict security headers (CSP, no framing, no sniffing).
- Likes, playlists, history and settings live only in your browser's storage. Export/Import them in Settings.

## What's in it
- **Home (Spotlight):** big artwork header, shortcut bubbles, Jump back in, Quick picks (with 1–2 new songs from artists you follow, rotating), On repeat, Your top artists, YouTube Music + JioSaavn shelves.
- **Explore:** New from your artists, New releases, Charts, Moods & genres, Trending, JioSaavn charts.
- **Search:** both sources at once, suggestions, top result, songs / artists / albums / playlists / videos, recent searches.
- **Pages:** albums, playlists, artists (Follow), moods — Play, Shuffle, Save, add all to a playlist or the queue.
- **Library:** your playlists (create, rename, delete, drag to reorder), Liked songs, History, followed artists, saved albums/playlists, backup.
- **Aura Now Playing:** artwork colours drifting behind a blurred wash, breathing artwork with reflection, glass deck, thick seek bar, morphing play button, Lyrics (synced, tap a line to jump), Up next (drag to reorder), Related, Video (YouTube), Sleep timer with fade, speed. Double-click artwork to like, swipe to skip on phones.
- **Playback:** queue, play next, shuffle, repeat one/all, Infinite play, start radio, failover between sources (a YouTube song the owner blocks from embedding plays from JioSaavn instead, and the other way round), media keys and lock-screen controls, keyboard shortcuts.
- **Sound (JioSaavn audio):** 10-band EQ with presets, bass boost, volume levelling. YouTube's player can't be processed by any website.
- **Appearance:** dark / light / system, pure black, colours from artwork, accent colour, corner roundness, reduce motion. Sidebar + player bar on desktop, floating Orb dock on phones.

## Good to know
- On phones, YouTube's embedded player stops when the screen is off. Turn on **Settings › Playback › Play YouTube songs from JioSaavn when possible** for background play (and no video ads) whenever JioSaavn has the same song.
- A few YouTube songs can't be embedded by their owner; UpZe then plays the JioSaavn match, or skips if there is none.
- No accounts and no sign-in in this version, so YouTube Music Premium / your YT library aren't used.

License: GPL-3.0-or-later, like UpZe.
