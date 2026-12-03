# Piece Together

A Progressive Web App that turns any picture into a jigsaw puzzle.

On an iPhone, open the app's link in Safari and tap **Share → Add to Home Screen**. It then runs full-screen and works offline. A puzzle in progress is saved on the device, so you can leave and come back.

## Playing

- Pick a photo (from the camera roll, the camera, or by dropping or pasting one on a computer), or use a sample. A preview shows the picture with the actual cut drawn on it.
  - **Random online photo** fetches a random photo from [Lorem Picsum](https://picsum.photos), whose photos come from Unsplash and are free to use. Only the image request goes out; nothing about you or your device is sent. With no connection it falls back to a drawn sample.
  - **Drawn sample** paints a colourful countryside in code (patchwork fields, balloons, houses, a rainbow some of the time), with colours spread around the colour wheel so every area of the puzzle looks different. Works offline.
- Choose 12, 24, 48, 96, 150 or 300 pieces. The grid is picked so pieces stay square, so the real count can be a little off (96 on a 4:3 photo gives 11 × 8 = 88). The edges of the picture are trimmed to fit the grid.
- Drag pieces into the frame. A piece snaps into place when it's close to its spot, and two pieces snap together when they fit, anywhere on the table. Joined pieces move as one.
- Pinch or use the mouse wheel to zoom; drag the empty table to pan.
- Tools: **Peek** shows the whole picture, **Guide** shows a faint copy in the frame, **Edges** hides loose middle pieces, **Spread** lays loose pieces out again, **Fit** zooms back out.

Sounds are synthesized in the browser, so there are no audio files. Turn them off on the start screen.

## Code

- `shapes.js`: the cut. A seeded random generator gives every inner edge a tab direction, offset and size, and builds each piece's outline from bezier curves. No page code, so it also loads in Node.
- `app.js`: the start screen, building the pieces (one canvas each), drag, snap and join logic, pan and zoom, saving, and the sample picture (drawn in code).
- Saving uses IndexedDB: the trimmed picture as a JPEG plus a small state record (piece positions, groups, time). Nothing leaves the device.

## Icons

The icons are drawn by `tools/make-icons.ps1` (Windows):

```
pwsh tools/make-icons.ps1
```

## Developing

```
node serve.js
```

then open http://localhost:8089. Bump `CACHE` in `sw.js` when you change app files, so installed copies pick up the update.
