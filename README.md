---
title: Castaway Isle
emoji: 🏝️
colorFrom: green
colorTo: blue
sdk: docker
app_port: 7860
pinned: false
---

# Castaway Isle — Local Copy

This is the actual game — the same client code and the same game rules
(`src/logic.js`) as the hosted version at castaway-isle.higgsfield.app — running
entirely on your own machine. The only thing replaced is the backend: instead
of Higgsfield's Cloudflare Worker + Durable Object "Room", `server.js` is a
small plain Node.js process that speaks the exact same protocol. You don't
need a Higgsfield account, a Cloudflare account, or an internet connection to
*play* (only to fetch the 3D models once, during setup).

## Setup (one time)

You need [Node.js](https://nodejs.org) 18 or newer installed.

```bash
cd castaway-isle-local
npm install
npm run fetch-models
```

The second command downloads the 3D model files (~32MB: two characters, the
creature, a tree, and a ruins pillar) from the live hosted site into
`public/models/`. These are binary assets that don't fit in this package
directly. If `fetch-models` fails for any reason (e.g. no internet access
right now), you can instead open each of these in a browser and save it into
`public/models/` by hand:

- https://castaway-isle.higgsfield.app/models/castaway.glb
- https://castaway-isle.higgsfield.app/models/castaway2.glb
- https://castaway-isle.higgsfield.app/models/creature.glb
- https://castaway-isle.higgsfield.app/models/tree.glb
- https://castaway-isle.higgsfield.app/models/pillar.glb

Everything else (all the trees, ruins props, boat/car, weapons, UI) is drawn
procedurally in code — no other assets needed.

## Running it

```bash
npm start
```

Then open **http://localhost:8787** in your browser. That's it — no cloud
service involved. Note: the game still loads the Three.js 3D engine itself
from `unpkg.com` at runtime (that's a CDN, not Higgsfield), so you do need
normal internet access while playing, just not access to Higgsfield.

## What's actually different from the hosted version

Nothing, gameplay-wise. `server.js` re-implements the identical wire protocol
(`join` / `action` / `reset` in, `state` / `error` out) and calls the exact
same six functions from `src/logic.js` (`setup`, `validateAction`,
`applyAction`, `isGameOver`, `viewFor`) that the hosted Durable Object calls.
The only practical differences:

- **No persistence across restarts.** The hosted version saves your game
  state to disk so it survives a page refresh or closed tab. This local
  server keeps state in memory only — stopping `npm start` (or closing the
  terminal) loses whatever run was in progress. Refreshing the page while the
  server keeps running is fine, though — that reconnects to the same
  in-memory room, exactly like a fresh visit currently does on the hosted
  version.
- **One process = one shared world.** Every browser tab that connects to this
  server while it's running joins the same room (`main`, unless you add
  `?room=something` to the URL). That matches how the hosted version behaves
  today.

## Files

```
castaway-isle-local/
├── server.js                 # backend: static files + game protocol over WebSocket (rooms, 2 players)
├── package.json
├── src/
│   └── logic.js              # the game's rules (pure functions, shared by the server)
├── public/
│   ├── index.html            # page shell, HUD, all menu screens
│   ├── manifest.webmanifest, icon.svg
│   ├── js/
│   │   ├── client.js         # game client: Three.js scene, input, audio, UI, co-op sync
│   │   ├── core/             # balance.js (all numbers), backpack.js (pack and shop rules)
│   │   ├── world/            # terrain.js (island, landmarks, sealed cave), caves.js (the caves)
│   │   └── entities/         # warden.js, zombie-models.js, zombie-voice.js, healthbar.js, remote-players.js
│   ├── models/               # 3D models and textures (populated by scripts/fetch-models.js)
│   └── assets/               # images and audio
├── scripts/
│   └── fetch-models.js       # one-time script to download the 3D model binaries
├── tests/                    # backpack.test.mjs
└── docs/                     # overview.md, CHANGELOG.md, AUDIT.md
```

If you want to change how the game plays, `src/logic.js` is almost always the
right place — it's deliberately small and self-contained. Visual/behavioral
changes (movement, camera, creature AI, UI) live in `public/js/client.js`.
