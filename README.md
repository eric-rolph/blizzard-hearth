# Blizzard Hearth

Dig in, pitch a hot tent and keep the stove burning through an alpine blizzard. A first-person 3D survival game that runs in your browser.

**[Play Blizzard Hearth](https://blizzard-hearth.ericrolph.workers.dev/)**

It needs a browser with WebGL2, and a keyboard or gamepad to move around.

## Surviving the night

1. **The whiteout.** Shovel a flat pad in the snow and unroll the two-room inflatable tent.
2. **Pressurize the shelter.** Pump up the air beams, then hammer in four corner stakes.
3. **First flame.** Light the wood stove, zip the door shut and tune the damper until the tent warms up.
4. **Twilight sanctuary.** Cook some ramen. The smell may bring your pup to the window.

If your core warmth reaches 0%, the storm wins and you start again. Once the tent is warm, rest at a cot for the expedition summary or carry on in free roam.

## Controls

| Action | Keyboard and mouse | Gamepad |
| --- | --- | --- |
| Move | `WASD`, or `↑` `↓` | Left stick |
| Sprint | `Shift` | `L3` |
| Look | Mouse (locked pointer or drag) | Right stick |
| Look without a mouse | `←` `→` or `Q` `Z` to turn, `R` `F` or `PgUp` `PgDn` to tilt | |
| Shovel or mallet | `Space` or left click | `A` or `RT` |
| Interact | `E`, hold to inflate | `X` |
| Stove damper | `[` `]` | `LB` `RB` |
| Mute | `M` | `Back` |
| Pause and settings | `Esc` | `Start` |

Settings cover look sensitivity, volume, field of view, inverted look, reduced motion and graphics quality.

## Run it locally

You need Node.js and npm.

```bash
npm install
npm run build
npm run dev
```

Then open `http://127.0.0.1:8787`. Run `npm run build` again after changing anything in `web/js/`.

## How it's made

The game uses Three.js with procedural GLSL shaders, snow that deforms as you dig, and sound synthesized with Web Audio.

| What | Where |
| --- | --- |
| Game code | `web/js/`, bundled by esbuild into `web/dist/game.bundle.js` |
| 3D models | `web/assets/` |
| Blender 4.5 scripts that build or clean up the models, some of which began as Meshy output | `blender_gen/` |
| Hosting on Cloudflare Workers static assets | `wrangler.jsonc` |

`npm run deploy` rebuilds the bundle and publishes `web/` with Wrangler. `web/.assetsignore` keeps the unbundled `js/` folder and source maps out of the upload.
