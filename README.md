# Godbox

A 3D falling sand game where you play god. Pour sand, water, lava and acid into a small voxel world, watch everything flow, burn, freeze and react, then throw a meteor at it.

**[Play it in your browser](https://goransalzmann.github.io/godbox/)**

- **80 materials**, from sand, water and oil to thermite, uranium, holy water, cloners and tesla coils
- **34 powers**: lightning, nukes, black holes, tornadoes, tsunamis, raising land, parting the sea, rewinding time and more
- **Living things**: villagers who build, pray, and love or fear you, plus sheep, wolves, birds, fish, demons and golems
- **8 worlds**: Eden, Volcano island, Dune sea, Winter valley, Doomed city, Crystal caverns, Alchemy lab and The void

## Run it locally

There is nothing to install or build. The game uses ES modules, so it has to come from a web server rather than from opening the file directly:

```bash
python3 -m http.server 8791
```

Then open <http://localhost:8791>. You need a browser with WebGL 2.

## Controls

| Input | Action |
|---|---|
| Left mouse | Use the selected material or power |
| Right mouse | Orbit |
| Middle mouse, or Shift + right mouse | Pan |
| Wheel | Zoom |
| Ctrl + wheel, or `[` and `]` | Brush size |
| `W` `A` `S` `D` `Q` `E`, arrows | Move the camera |
| `Space` / `.` | Pause / one step |
| `1`–`9` | Pick from the shelf |
| `Tab` / `/` | Next shelf / search |
| `X` | Erase |
| `Z` | Rewind |
| `F` / `G` | Flip gravity / day and night |
| `H` / `R` | Hide the interface / reset the view |
| `?` | All controls |

On a touch screen, one finger uses the tool and two fingers orbit and zoom.

## How it works

Plain JavaScript with no dependencies. The world is a 160 × 96 × 160 grid.

- The simulation (`js/world.js`, `powers.js`, `life.js`, `worlds.js`) runs in a Web Worker. Only the parts of the world where something is happening do any work.
- The renderer (`js/renderer.js`) raymarches the grid in raw WebGL 2, with light spreading from lava, fire and lamps.
- Sound (`js/audio.js`) is synthesised in the browser.

`CONTRACT.md` describes how the modules fit together.

## Tests

The simulation also runs in Node:

```bash
node test/world.test.mjs
node test/powers.test.mjs
node test/life.test.mjs
node test/rewind.test.mjs
node test/worlds.test.mjs
node test/fx.test.mjs
```

`test/ui.html` and `test/render.html` are manual test pages for the browser.

## License

[MIT](LICENSE)
