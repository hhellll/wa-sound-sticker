# wa-sound-sticker

**Yes, WhatsApp stickers can talk.**

1 message · animated 512×512 WebP · a full Ogg Opus track embedded inside the sticker itself · 0 follow-up voice notes

`wa-sound-sticker` is a small [Baileys](https://github.com/WhiskeySockets/Baileys) library + CLI that sends **sound stickers**: a single WhatsApp message that is both an animated sticker *and* its soundtrack. Recipients on recent WhatsApp clients see a speaker badge on the sticker; tapping it plays the sound.

This started as a bar bet. The conventional wisdom in bot communities was that sound stickers were impossible for bots — something only the official app could do, if it existed at all. It exists. The official client puts the sound on the wire in a specific protobuf shape, and anything that can speak that shape can send one. This package speaks it.

## Install

```bash
npm install wa-sound-sticker   # library
git clone https://github.com/hhellll/wa-sound-sticker.git   # CLI: see below
```

The CLI additionally needs `ffmpeg` on your PATH.

## Library usage

```js
const { sendSoundSticker } = require('wa-sound-sticker');

// sock is any connected Baileys socket
await sendSoundSticker(sock, '6281234567890@s.whatsapp.net', {
  stickerBuf,  // Buffer: animated (or static) WebP, ideally 512x512
  audioBuf,    // Buffer: Ogg Opus audio
  seconds: 6,  // audio duration
});
```

Lower-level pieces are exported too: `buildSoundStickerMessage` (build the
WAMessage without sending), `patchSoundStickerProto`, and the media helpers
in `convert.js` (`videoToStickerWebp`, `extractOpusAudio`,
`imageToStickerWebp`, `probeDurationSeconds`).

## CLI usage

```bash
# From a video: first 6 seconds become the animation + the sound
node cli.js --to 6281234567890 --video clip.mp4 --seconds 6

# From ready media
node cli.js --to 6281234567890 --sticker sticker.webp --audio sound.ogg
```

The first run prints a pairing QR code; the session is stored in `./auth_info`.

## How it works

A sound sticker is an ordinary `StickerMessage` with two twists:

1. **Field 26** — the sticker carries a complete `AudioMessage` (the uploaded
   Ogg Opus track) nested inside it, next to two small fields (24/25) the
   official client also sends.
2. **Field 134** — the whole `Message` is additionally wrapped in a
   `FutureProofMessage` envelope, the shape the official client puts on the
   wire.

Baileys' bundled protobuf definitions know neither field, so
`index.js` patches the encoders at runtime (your `node_modules`
is never touched), uploads both media files through the normal Baileys media
pipeline, nests the audio into the sticker, sets `firstFrameLength` (the
WebP length before its EXIF chunk) and `isAnimated` (from the WebP `ANIM`
chunk) the way the official client does, and relays the result.

The offline tests in `test/` prove the patched encoders really emit fields
26 and 134 — no account or network needed:

```bash
npm test
```

## Credits

The wire format was reverse-engineered and first published by the
open-source [**passticker**](https://github.com/LucasInstra/passticker)
project (LucasInstra); the same field-26 embedding is used by
[DavidRamirez206/whatsapp-sound-sticker-bot](https://github.com/DavidRamirez206/whatsapp-sound-sticker-bot).
This repository packages that format as a reusable library + CLI with media
conversion helpers and encode tests, and the implementation has been running
in production in a personal WhatsApp bot since December 2026.

## Limitations & honesty box

- **Unofficial.** This is built on Baileys, an unofficial WhatsApp Web client.
  Using unofficial clients can violate WhatsApp's Terms of Service and risks
  account restrictions. Use a number you can afford to lose; no warranty.
- **Client support.** The speaker badge and tap-to-play behaviour roll out
  with the official app (first seen in WhatsApp beta 2.26.47.1). Older
  clients simply show a normal sticker.
- **The format is young.** WhatsApp can change or gate it at any time; field
  numbers here describe what the official client sends as of December 2026.

## License

MIT © hhelll
