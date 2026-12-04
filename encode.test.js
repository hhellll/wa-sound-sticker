'use strict';

// Offline encode tests: no network, no WhatsApp account. They prove the
// patched Baileys protobuf encoders really emit StickerMessage field 26
// (the embedded AudioMessage) and the Message field 134 envelope — the two
// wire-format pieces that make a sticker a *sound* sticker.

const { test } = require('node:test');
const assert = require('node:assert');
const { proto } = require('@whiskeysockets/baileys');
const {
  patchSoundStickerProto,
  wrapInFutureProofEnvelope,
  webpLengthBeforeExif,
} = require('./index');

function containsVarint(buf, value) {
  // Encode the tag value as a base-128 varint and search for the byte run.
  const bytes = [];
  let v = value;
  do {
    let b = v % 128;
    v = Math.floor(v / 128);
    if (v > 0) b += 128;
    bytes.push(b);
  } while (v > 0);
  outer: for (let i = 0; i + bytes.length <= buf.length; i++) {
    for (let j = 0; j < bytes.length; j++) {
      if (buf[i + j] !== bytes[j]) continue outer;
    }
    return true;
  }
  return false;
}

const TAG_STICKER_AUDIO = 26 * 8 + 2;
const TAG_FUTURE_PROOF = 134 * 8 + 2;

test('sticker encoder emits field 26 when audioMessage is attached', () => {
  patchSoundStickerProto();
  const sticker = {
    url: 'https://example.invalid/sticker.webp',
    mimetype: 'image/webp',
    fileLength: 1234,
    audioMessage: {
      url: 'https://example.invalid/audio.ogg',
      mimetype: 'audio/ogg; codecs=opus',
      seconds: 3,
      fileLength: 5678,
    },
  };
  const buf = Buffer.from(proto.Message.StickerMessage.encode(sticker).finish());
  assert.ok(containsVarint(buf, TAG_STICKER_AUDIO), 'field 26 tag missing from encoded sticker');
});

test('plain sticker without audioMessage has no field 26', () => {
  patchSoundStickerProto();
  const buf = Buffer.from(proto.Message.StickerMessage.encode({
    url: 'https://example.invalid/plain.webp',
    mimetype: 'image/webp',
    fileLength: 99,
  }).finish());
  assert.ok(!containsVarint(buf, TAG_STICKER_AUDIO), 'field 26 must not appear without audio');
});

test('wrapped message encodes the field 134 FutureProof envelope', () => {
  patchSoundStickerProto();
  const inner = {
    stickerMessage: {
      url: 'https://example.invalid/sticker.webp',
      mimetype: 'image/webp',
      fileLength: 1234,
      audioMessage: { url: 'https://example.invalid/a.ogg', mimetype: 'audio/ogg; codecs=opus', seconds: 2 },
    },
  };
  const outer = wrapInFutureProofEnvelope(inner);
  const buf = Buffer.from(proto.Message.encode(outer).finish());
  assert.ok(containsVarint(buf, TAG_FUTURE_PROOF), 'field 134 tag missing from encoded message');
  assert.ok(containsVarint(buf, TAG_STICKER_AUDIO), 'field 26 tag missing inside envelope');
});

test('webpLengthBeforeExif stops at the EXIF chunk', () => {
  // Minimal fake WebP: RIFF header + a VP8 chunk + an EXIF chunk.
  const chunk = (name, size) => {
    const h = Buffer.alloc(8);
    h.write(name, 0, 'latin1');
    h.writeUInt32LE(size, 4);
    return h;
  };
  const buf = Buffer.concat([
    Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'),
    chunk('VP8 ', 4), Buffer.alloc(4),
    chunk('EXIF', 2), Buffer.alloc(2),
  ]);
  assert.strictEqual(webpLengthBeforeExif(buf), 12 + 8 + 4);
  const noExif = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), chunk('VP8 ', 4), Buffer.alloc(4)]);
  assert.strictEqual(webpLengthBeforeExif(noExif), noExif.length);
});
