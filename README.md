# Magic Midi Beats & Lights 🪩

Turn an **Akai APC mini mk2** into a light-up drum machine and sound-effects board. Every pad plays its own sound and sets off a light pattern that ripples across the real pads, while the screen runs a disco light show.

**▶ Play it:** https://magicmidilights.com

![Screenshot](screenshot.png)

## What you need
- **Chrome or Edge** on Mac, Windows, or Linux. Safari and Firefox don't support Web MIDI.
- An **Akai APC mini mk2**, plugged in over USB. It's optional: you can also play with your mouse, keyboard, or by touch on an iPad, iPhone, or touchscreen (multi-touch, and you can slide a finger across pads to strum).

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
2. 👾 Arcade 8-Bit
3. 🚀 Space Drift
4. ☕ Lo-Fi Chill
5. 🎻 Orchestra Hits
6. 🌀 Wobble Drop
7. 🤪 Cartoon FX
8. 🎲 Mystery FX: 64 different sound effects, one per pad
9. 🤡 Silly Sounds: 64 silly sounds, one per pad (barnyard animals, horns, body noises, springs, toys, gag drums, musical gags, cartoon action)

Every pad shows an icon for its sound. Almost every sound is synthesized live in the browser with the Web Audio API. The only recordings are the 8 Barnyard animals in Silly Sounds (see Sound credits).

## Looper
Record a beat and it plays back in a loop while you jam on top.

| Control | What it does |
|---|---|
| Bottom row button 1 | Record (overdub on top of what's there) |
| Bottom row button 2 | Play / stop |
| Bottom row button 3 | Clear |
| Bottom row button 4 | Tap tempo |
| Bottom row buttons 7 / 8 | Tempo down / up |

It's in 4/4 time with a 1, 2, or 4 bar loop, and each hit keeps the sound bank it was played in.

## Govee lights (optional)
Make Govee smart lights (like a Christmas tree) flash in each pad's color as you play.

1. In the **Govee Home** app, open the light's **Device Settings** and turn on **LAN Control**.
2. On the computer you play on, which must be on the same Wi-Fi, install [Node.js](https://nodejs.org) 18 or newer, then run:
   ```bash
   node govee-bridge/govee-bridge.mjs
   ```
   It finds your lights automatically. If it doesn't, pass the light's IP address: `node govee-bridge/govee-bridge.mjs 192.168.1.50`.
3. In the app, click **🎄 Tree lights**. If Chrome asks to let the site access devices on your local network, click **Allow**.

Why the helper? Govee's local control uses UDP, which web pages can't send, so the bridge passes each pad hit on to the lights. It only listens on your own computer and needs no Govee account or API key.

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

## Sound credits

The Silly Sounds bank's Barnyard column uses real animal recordings, all CC0 1.0 (public domain) from Freesound. They are embedded inside index.html. Full list with links: [samples/CREDITS.md](samples/CREDITS.md). Thank you to kwahmah_02, bsperan (with pete668), tuberatanka, swatkamus, Bird_man, qubodup (with Jofae), jahjahjahjah and Bidone.
