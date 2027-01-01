# Slagfront

**Mine metal, harvest energy, and bury the enemy Commander in robots.**

Slagfront is a real-time strategy game that runs in your browser. Raise an economy, build an army of walkers, tanks, aircraft and ships, and fight the computer or your friends.

![A fortified gun platform under attack on Metal Heart](docs/screenshot.jpg)

## What's in it

- **An economy that flows.** Metal and energy stream in and out every second. Spend faster than you earn and everything you own slows down together.
- **Two factions**, each with 39 units and 33 buildings. The Accord is fast, light and cheap. The Dominion is slow, armoured and hits hard.
- **Land, sea and air**, with advanced factories that unlock heavier machines.
- **Radar that matters.** Towers, vehicles, walkers and planes extend your view, and guided missiles hit what your radar can track. Jammers hide you.
- **Very big guns.** Long-range siege cannon, nuclear missiles, and the interceptors that stop them.
- **Wreckage worth fighting over.** Reclaim the dead for metal after every battle, or send a salvage walker to bring them back on your side.
- **Six maps**, from forest passes and coral islands to a lava field and Metal Heart, a world made entirely of metal. Each also comes in a large size with more than twice the ground.
- **High ground you can read.** Hills are flat-topped plateaus with sheer cliffs. Tanks go up by the ramps. From the top, guns reach further and radar sees over the next ridge. At the bottom, hills block radar and shots.
- **Ways round a wall.** Transports fly tanks over cliffs and water. Jump-jet walkers leap up plateaus. Submarines hide from everything but sonar, and minelayers seed the ramps.
- **Shields with a weakness.** A dome stops shells and rockets. Lasers and bombs pass through, tanks can drive in underneath, and heavy fire or a power cut brings it down.
- **Mouse or touch.** Play on a computer, tablet or phone.
- **Skirmish** against up to three computer armies on easy, normal or hard. Battles save themselves so you can carry on later.
- **Online play** for up to four. Host a game, share the code, and rejoin if your connection drops.

![A growing base on Metal Heart](docs/base.jpg)

![The other five battlefields, and the large Greenhaven Pass](docs/maps.jpg)

## Run it

You need [Node.js](https://nodejs.org) 20 or newer.

```sh
npm install
npm run dev      # http://localhost:5173, hot reload, multiplayer server included
npm test         # simulation, combat, lockstep and live-server tests
npm run build && npm start   # production: one process on http://localhost:8080
```

The game draws every screen refresh up to about 60 a second. **Menu → Graphics** offers High, Balanced and Battery saver, which halves the frame rate. Auto picks High on a plugged-in computer, and Balanced on touch devices and wherever the browser reports it is running on battery. **Glow effects** can be turned off separately. The main menu and an idle paused skirmish stop drawing. A hidden online game queues server turns and catches up on return. [See the measurements and screenshots](docs/rendering.md).

`PORT` changes the port. `REJOIN_GRACE_MS` sets how long a dropped player's seat is held (default 60000).

## How to play

1. Select your Commander and put **Metal Extractors** on the grey deposits nearby.
2. Build **Solar Collectors**, or **Wind Generators** if the map is windy.
3. Build a **Walker Plant** or **Vehicle Plant**, then make two or three construction units.
4. Expand to more deposits. Steam vents, shown as orange triangles on the small map, take a **Geothermal Plant**.
5. Hold your ground with towers, then push with an army. Protect your Commander: by default, losing it loses the game. To fight on without one, set **When a Commander dies** to **The battle goes on** when you set up the battle.

| Control | Action |
| --- | --- |
| Left-click, drag | Select |
| Right-click | Move, attack, help build, reclaim |
| Shift | Queue orders, or drag a row of buildings |
| Wheel, arrow keys, middle-drag | Zoom and move the camera |
| A, W, P, G | Attack, assault-move, patrol, guard |
| L, U | Load and unload a transport. Right-clicking a transport with units selected also loads them |
| I | Revive a wreck with a salvage walker |
| Ctrl+1–9, then 1–9 | Set and recall groups |
| Space | Pause a skirmish |

**How to play** in the main menu has the full list.

### On a phone or tablet

Tap to select, then tap the ground or an enemy to give an order. Drag to move the view, pinch to zoom, and hold then drag to select a group. **Queue** stands in for Shift, and buildings wait for you to press **Build**. Landscape gives you the most room.

To install it, open the hosted game over HTTPS and choose **Add to Home Screen** in the browser's share or main menu. Installed skirmishes still load from the server, so they need a connection to start.

## Host it

One small Node process serves both the game and multiplayer over a single port. It needs WebSocket support and must run as **one instance** because rooms live in memory. The `Dockerfile` works on any container host. A restart ends matches in progress.

## How it fits together

| Path | What it does |
| --- | --- |
| `src/sim/` | The whole game, with no rendering or browser calls. Deterministic: same seed and commands, same battle |
| `src/sim/defs.js` | Every unit, cost and weapon. Balance changes go here |
| `src/sim/map.js` | Battlefield recipes. Add a map by adding an entry |
| `src/sim/ai.js` | The computer opponent |
| `src/render/`, `src/ui/` | Three.js graphics, units built in code, scanned ground and scenery materials, interface, synthesised sound |
| `src/net/`, `server/` | Lockstep multiplayer. The server relays numbered turns and never simulates |

Two rules keep online games in sync. Inside `src/sim/`, use `math.js` rather than `Math.sin`, `Math.random`, `Math.hypot` and similar (a test enforces this). Never change simulation state from the renderer or interface; send a command instead.

Because every client simulates the full battle, a modified client could reveal the map. It cannot give orders to another player's units.

`node test/play.mjs <dir>` plays a game with a real mouse, and `node test/touch.mjs <dir>` with fingers on an emulated phone (`SIZE=1180x820` for a tablet). Both save screenshots (needs `npm run build` and `PORT=8099 npm start`).

`node test/orders.mjs <dir>` loads a transport, lays mines and revives a wreck with a real mouse.

`node test/turtle.mjs <map> <seed> <easy|normal|hard>` plays the classic turtle (towers, advanced plant, one big push of heavy tanks) against the computer and prints how it went. Easy is meant to lose to it.

`node test/resume.mjs <dir> [firefox]` checks autosave, reload and Continue the same way. Skirmishes save to the browser every 30 seconds, and on pause or page close.

## Licence

The code is released under the [MIT licence](LICENSE). Units, buildings, maps and sound were made for this project and are generated in code. Ground, sky, rock and leaf scans are public domain (CC0) from [Poly Haven](https://polyhaven.com); see [the credits](public/scans/CREDITS.md). The Saira Condensed typeface is used under the SIL Open Font License.
