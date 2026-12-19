# Kestrel Post

[![make.fun bounty](https://make.fun/badge/best-flight-game-20261219-1200.svg)](https://make.fun/bounty/best-flight-game-20261219-1200)
[![rank](https://make.fun/badge/best-flight-game-20261219-1200/mjj393632-cloud/flight-game/rank.svg)](https://make.fun/bounty/best-flight-game-20261219-1200)
[![reward](https://make.fun/badge/best-flight-game-20261219-1200/mjj393632-cloud/flight-game/reward.svg)](https://make.fun/bounty/best-flight-game-20261219-1200)

The evening mail run over a golden-hour archipelago. You fly KP-07, a little
cream-and-teal mail plane, out of the strip on Kestrel Home: thread golden
hoops between the islands, parachute the post into five villages, or hop
three islands and bring her home before the fuel — and the light — run out.

Everything is procedural: the terrain, sea, sky, villages, lighthouse and
wind turbines are painted fresh each frame on a 2D canvas, and the engine,
wind and chimes are synthesized with WebAudio. No libraries, no assets, no
network requests.

## Play

```sh
node serve.ts          # then open http://localhost:8080
```

Any static file server pointed at `game/` works just as well.

### Sorties

1. **Ring Run** — eight golden hoops around the islands against par. Bank
   early, keep the speed up, and mind the stall in steep turns.
2. **Mail Drop** — drop parachuted parcels onto the glowing village greens
   with SPACE. Low and slow drops true; high drops drift with the wind.
3. **Island Hop** — take off from runway 09, log the Windward
   turbines, Tern Rock lighthouse and Gullhaven, then land back home on tight fuel.
4. **Free Flight** — no schedule. Explore, buzz the lighthouse, practise
   landings.

### Controls

| Keys | Action |
| --- | --- |
| ↑ / W, ↓ / S | Nose up / nose down |
| ← → / A D | Bank and turn |
| Q / E | Rudder (line up the strip, steer on the ground) |
| Shift / Ctrl or R / F | Throttle up / down (mouse wheel too) |
| G | Flaps — slower stall, more drag, for landing |
| SPACE | Drop a mail parcel |
| B | Wheel brakes |
| P / Esc | Pause |
| H | Help |
| M | Mute |

Stall below about 48 kt (flaps lower it): she buffets and the nose drops —
lower the nose, add power. Land heading east on runway 09 with sink under
350 ft/min for a smooth grade; the PAPI lamps beside the threshold read
white-white-red-red on the glidepath. Fuel, hull and the gusting west wind
all count, and the engine stops at empty.

## Layout

- `game/index.html`, `game/style.css` — page shell; the game is the canvas.
- `game/src/main.js` — state, input, loop, landings/crashes, screenshot states.
- `game/src/world.js` — procedural archipelago: terrain, sea, sky, runway,
  scenery, rings and drop zones.
- `game/src/plane.js` — flight model and the hand-drawn aircraft.
- `game/src/missions.js` — the three sorties, parcels, scoring and grades.
- `game/src/hud.js` — instruments, minimap, menu, help and results screens.
- `game/src/audio.js` — procedural engine, wind and event sounds.
- `game/src/util.js` — seeded randomness, noise and colour helpers.
- `screenshots/` — four real renders (`?shot=cover|runway|drop|menu`).
- `main.ts` — hand-in program: copies `game/` and `screenshots/` to the
  output directory and writes `dossier.json` via `vendor/makefun-game.ts`.
- `serve.ts` — tiny static server for local play.

MIT licensed; see `LICENSE`.
