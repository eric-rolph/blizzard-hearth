# Blizzard Hearth

Playable 3D WebGL2 winter hot-tent survival game built with Three.js, procedural GLSL shaders, Web Audio synthesis, deformable snow physics, and custom Blender 4.5 assets.

**Play Live:** https://blizzard-hearth.ericrolph.workers.dev/

## Controls

| Action | Keyboard / Mouse | Gamepad |
| --- | --- | --- |
| Move | `WASD` | Left Stick |
| Sprint | `Shift` | `L3` |
| Look | Mouse (Pointer Lock / drag), `← →` / `Q Z`, `R F` / `PgUp PgDn` | Right Stick |
| Shovel / Mallet | `Space` / Left Click | `A` / `RT` |
| Interact | `E` (hold to inflate) | `X` |
| Stove Damper | `[` / `]` | `LB` / `RB` |
| Mute Audio | `M` | `Back` |
| Pause / Settings | `Esc` | `Start` |

## Local Development

```bash
npm install
npm run build
npm run dev
```

`npm run dev` serves the built app locally via Wrangler on `http://127.0.0.1:8787`.

## Deployment

Hosted on Cloudflare Workers Static Assets (`wrangler.jsonc`, serving `./web` with unbundled `js/` and source maps excluded via `web/.assetsignore`):

```bash
npm run deploy
```

Rebuilds `web/dist/game.bundle.js` via esbuild and deploys with Wrangler.
