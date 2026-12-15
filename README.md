# Magic Midi Beats & Lights 🪩

Turn an **Akai APC mini mk2** into a light-up drum machine and sound-effects board. Every pad plays its own sound and sets off a light pattern that ripples across the real pads, while the screen runs a disco light show.

**▶ Play it:** https://magicmidilights.com

![Screenshot](screenshot.png)

## What you need
- **Chrome or Edge** on Mac, Windows, or Linux. Safari and Firefox don't support Web MIDI.
- An **Akai APC mini mk2**, plugged in over USB. It's optional: you can also play with your mouse or keyboard.

## How to play
1. Plug in the APC mini mk2 and open the link above.
2. Click **Start**, then click **Allow** when Chrome asks for MIDI access.
3. Hit pads! Each column is a sound, and higher rows play higher notes.

| Control | What it does |
|---|---|
| 8×8 pads | Play sounds, each with its own light pattern |
| ▲ / ▼ (bottom row, 5th and 6th buttons) | Next / previous sound bank |
| Scene buttons (right side) | Jump straight to banks 1–8 |
| Faders 1–8 | Volume for each column |
| Fader 9 | Master volume |
| Keyboard `Z`–`,` / `A`–`K` / `Q`–`I` / `1`–`8` | Bottom four rows of pads |
| Arrow keys ↑ ↓ | Change bank |

## Sound banks
1. 🔥 Fire Kit
2. 💥 808 Boom
3. 👾 Arcade 8-Bit
4. 🚀 Space Drift
5. ☕ Lo-Fi Chill
6. 🎻 Orchestra Hits
7. 🏝️ Island Steel
8. 🌀 Wobble Drop
9. 🤪 Cartoon FX
10. 🪩 Disco Inferno
11. 🎲 Mystery FX: 64 different sound effects, one per pad

Every sound is synthesized live in the browser with the Web Audio API, so there are no audio files.

## Run it offline
It's one file. Download `index.html` and open it in Chrome.

## Customize
Open `index.html` in a text editor. The `BANKS` list near the top holds each kit's sounds, colors, and light patterns.

## Credits
- Font: [Fredoka](https://fonts.google.com/specimen/Fredoka), SIL Open Font License 1.1, embedded in the page.
- APC mini mk2 LED mapping from the [Bome community forum](https://forum.bome.com/t/new-akai-pro-apc-mini-mk2-initial-led-mapping-summary/4752).
- Built with ideas from my kids and help from Claude. A family that jams together stays together.

*This is an independent fan project. It is not affiliated with or endorsed by Akai Professional or inMusic. "Akai" and "APC" are their trademarks.*

## License
[MIT](LICENSE)
