# GODBOX contract
3D falling sand god game. Plain ES modules, no build, no dependencies, no bundling. Raw WebGL2. Runs in a browser and served as separate files.
Read js/constants.js, js/materials.js, js/catalog.js, js/camera.js first: they are fixed. Do not edit files you don't own. Report any contract problem in your final message.
Cells: three Uint8Arrays of length N: `mat` (material id), `heat` (60 ambient), `life` (per-cell counter: remaining life of gas/fire, burn countdown, growth, cloner target...).

## Threads
Main: renderer, fx, audio, ui, camera. Worker: world (sim), powers, life, worlds. Sim target 60 ticks/s; total worker budget ~12 ms/tick on a busy world.
No SharedArrayBuffer. Worker sends only dirty chunks.

## js/world.js  (worker, pure, also runs in node)
`export class World`
- fields: mat, heat, life, tick, gravity (1 normal, -1 flipped), wind [x,z] cells-ish/tick (0 default), night (0..1), events (array), chunkActive Uint8Array(CN), chunkDirty Uint8Array(CN) (set when any mat/heat visible change; worker.js clears it after sending), counts Uint32Array(256) (per-material cell counts, refreshed at least every 30 ticks)
- barrier: null or a function (x,y,z)=>bool; when set, LIQUID cells may not move into cells where it is true (Part the sea)
- get(x,y,z) -> id (bedrock if out of bounds), set(x,y,z,id,heat?,life?) (bounds-safe; default heat = h0, default life random in the material's range; marks dirty, wakes), setI(i,id,heat?,life?), wake(x,y,z) (that chunk and any neighbour chunk within 1 cell), addHeat(x,y,z,dh)
- rand() fast 0..1 PRNG, randInt(n)
- surfaceY(x,z) -> y of the highest non-empty, non-gas, non-fire cell in the column, or -1
- sphere(cx,cy,cz,r,fn(x,y,z,dist)) in-bounds iteration
- explode(x,y,z,r,opts{fire=true,heat=..,launch=1,ev=true}): destroys by `hard`, launches much of the ejecta as debris, chains explosives, shockwave to `onBlast` listeners, emits 'explosion'
- launch(x,y,z,vx,vy,vz): lifts the cell out of the grid as flying debris (velocity cells/tick), which lands back in the grid as the same material. spawnDebris(matId,x,y,z,vx,vy,vz,heat). Debris capped at 6000; past the cap it just falls in place. `debris` is {n, x,y,z,vx,vy,vz: Float32Array, mat, heat: Uint8Array}
- bolt(x,z): lightning strike from the sky: finds the surface, sparks, ignites, glass from sand, small explode, onStrike listeners, emits 'lightning'
- onBlast: array of fn(x,y,z,r) ; onStrike: array of fn(x,y,z,r)
- emit(type,x,y,z,power=1,extra) pushes {type,x,y,z,power,...extra}; drops beyond 64 a frame, and rate limits 'sizzle','freeze','ignite'
- step(): one tick (cells + debris + spouts etc). clear(). snapshot()/restore(s) (compact copies for rewind)
- writeBoxes(arr, offset) -> new offset: debris as BOX rows

## js/powers.js (worker)
`export class Powers { constructor(world, life); down(id,p); move(id,p); up(id,p); update(); writeBoxes(arr,off)->off; clear(); state }`
p = {x,y,z (hit cell), nx,ny,nz (face normal), r (radius), s (strength 0.2..3), ox,oy,oz, dx,dy,dz (cursor ray), hit: bool}. tap powers get only down().
`hold` powers get move() roughly every frame even when the cursor is still. update() runs each tick and drives lasting effects (tornado, black hole...).
Not handled by powers.js: timestop, gravity, daynight, rewind (worker.js and main do them), and the 'Life' group (worker calls life.spawn).
`state`: plain-JSON array sent to main each frame for fx/audio of lasting effects: [{type:'tornado'|'blackhole'|'beam'|'hand'|'rain'|'blizzard'|'volcano'|'tsunami'|'parting'|'wind', x,y,z,r,power, t (0..1 progress)}]

## js/life.js (worker)
`export class Life { constructor(world); spawn(kind,x,y,z,count); update(); writeBoxes(arr,off)->off; grab(x,y,z,r)->handles ; moveGrabbed(handles,x,y,z); release(handles,vx,vy,vz); impulse(x,y,z,r,vx,vy,vz); heal(x,y,z,r); clear(); stats; notePower(id,x,y,z) }`
stats = {people, sheep, wolves, birds, fish, demons, golems, huts, worship, love (0..1), fear (0..1), born, died, prayer: null | {text, id, x,y,z}}

## js/worlds.js (worker) `export function generate(world, life, id, seed)`

## Worker protocol (worker.js, main.js: the integrator writes these)
main->worker {t:'world',id,seed} {t:'brush',mode:'place'|'pour'|'erase'|'replace'|'heat'|'cool',mat,x,y,z,nx,ny,nz,r,shape:'sphere'|'cube'|'disc',density} {t:'power',phase:'down'|'move'|'up',id,p} {t:'set',paused,speed,gravity,night,wind} {t:'step'} {t:'rewind'} {t:'mark'} (snapshot before an action) {t:'ack'}
worker->main {t:'frame',ids:Uint16Array,chunks:Uint8Array(ids.length*CHUNK_BYTES),boxes:Float32Array,nboxes,events:[...],power:[...],stats:{...life.stats,tick,ms,active,debris,counts?}} (chunk bytes order in constants.js)

## Event types (worker -> fx & audio)
explosion lightning sizzle freeze ignite holy splash rumble (earthquake; power, dur) meteor (spawn) impact nuke collapse eruption firework {color:[r,g,b]} chime build birth death {kind} prayer {text} answered {text} scream worship tsunami blackhole demon golem whoosh

## js/renderer.js (main)
`export class Renderer { constructor(canvas); resize(cssW,cssH,dpr); setQuality(q 0.35..1 render scale); uploadChunks(ids, chunks, mirror); render(camera, scene); }`
mirror = Uint8Array(N*2), the full current grid (mat,heat), already updated. uploadChunks gets just the changed chunks.
scene = {time (s), night (0..1), boxes: Float32Array, nboxes, fx: Float32Array, nfx (both BOX rows), lights: [{x,y,z,r,g,b,radius}] (max 16), bolts: [{pts:[x,y,z,...], width, r,g,b, a}], flash 0..1, distort: null|{x,y,z,r,strength} (black hole lens), cursor: null|{x,y,z,r,shape,r,g,b as color:[..], pulse}, storm 0..1}

## js/fx.js (main)
`export class Fx { constructor(); onEvents(events, camera); update(dt, powerState, stats, mirror, camera); boxes Float32Array; nboxes; lights; bolts; flash; distort; storm }` It adds to camera.shake.

## js/audio.js (main)
`export class Audio { start() (from a click); setVolume(0..1); onEvents(events, camera); update(dt, powerState, stats, camera, night); play(name) (ui: 'click','select','place','error') ; pour(matId|0, on) }`

## js/ui.js + index.html + style.css (main)
`export class UI { constructor(game); onFrame(stats, events, fps); }`. `game` (from main.js):
- game.state = {tool:'mat'|'power', mat:id, power:id, mode:'place'|'pour'|'erase'|'replace'|'heat'|'cool', r, shape, density, strength, paused, speed, gravity, night, quality, volume, world, seed, photo}
- game.set(patch) merges into state, applies it (sends to worker etc.) and then calls ui.sync()
- game.loadWorld(id, seed?), game.rewind(), game.stepOnce(), game.homeCamera(), game.pick -> {hit,x,y,z,nx,ny,nz,mat,heat} under the cursor, game.audio, game.focus(x,y,z)
main.js owns canvas pointer input, camera and the keys WASD/QE/arrows. UI owns all other keys and everything in the DOM apart from <canvas id="view">.
index.html loads `<link href="style.css">` and `<script type="module" src="js/main.js">`; main.js constructs everything.
