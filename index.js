'use strict';

// wa-sound-sticker — WhatsApp stickers that carry their own sound.
//
// The official WhatsApp client (rolling out since beta 2.26.47.1) can send a
// "sound sticker": a StickerMessage that embeds a complete AudioMessage in
// protobuf field 26, with the whole Message additionally wrapped in field
// 134 (a FutureProofMessage envelope). Clients render a speaker badge on
// such stickers; tapping the sticker plays the sound.
//
// Baileys' bundled proto knows neither field 134 nor StickerMessage fields
// 24-26, so this module injects them into the encoders at runtime (the
// node_modules tree is never modified).
//
// Format credit: the wire format was reverse-engineered and first published
// by the open-source passticker project (github.com/LucasInstra/passticker,
// sound-sticker.js); the same field-26 embedding is used by
// DavidRamirez206/whatsapp-sound-sticker-bot. This module packages that
// format as a reusable Baileys library + CLI, with media conversion helpers
// and offline encode tests.

const {
  proto,
  prepareWAMessageMedia,
  generateWAMessageFromContent,
} = require('@whiskeysockets/baileys');

const SOUND_STICKER_WRAP = Symbol('soundStickerWrap');
const TAG_SOUND_STICKER_WRAP = 134 * 8 + 2; // Message field 134, wire type 2
const TAG_STICKER_AUDIO = 26 * 8 + 2;       // StickerMessage field 26, wire type 2
const SOUND_STICKER_AUDIO_MIME = 'audio/ogg; codecs=opus';

let protoPatched = false;

// Size of the WebP stream up to (not including) its EXIF chunk; the official
// client reports this as the sticker's firstFrameLength.
function webpLengthBeforeExif(buf) {
  let p = 12;
  while (p + 8 <= buf.length) {
    if (buf.toString('latin1', p, p + 4) === 'EXIF') return p;
    const n = buf.readUInt32LE(p + 4);
    p += 8 + n + (n & 1);
  }
  return buf.length;
}

// Inject StickerMessage field 26 (audioMessage) and the Message field 134
// (FutureProofMessage envelope) into Baileys' protobuf encoders. Idempotent.
function patchSoundStickerProto() {
  if (protoPatched) return;
  const Message = proto.Message;
  const Sticker = proto.Message.StickerMessage;
  const Audio = proto.Message.AudioMessage;
  const FutureProof = proto.Message.FutureProofMessage;
  if (!Message || !Sticker || !Audio || !FutureProof) {
    throw new Error('baileys proto is missing the sound-sticker message types');
  }
  protoPatched = true;

  // Envelope 134 has the FutureProofMessage shape (field 1 = Message). The
  // wrapped message rides on a symbol key so plain Messages encode untouched.
  const msgEncodeOriginal = Message.encode;
  Message.encode = function encode(m, w) {
    w = msgEncodeOriginal.call(this, m, w);
    if (m && m[SOUND_STICKER_WRAP]) {
      w.uint32(TAG_SOUND_STICKER_WRAP).fork();
      FutureProof.encode({ message: m[SOUND_STICKER_WRAP] }, w);
      w.ldelim();
    }
    return w;
  };

  // The stock StickerMessage encoder drops the unknown audioMessage property,
  // so append it (plus fields 24/25, which the official client also sends)
  // after the known fields.
  const stickerEncodeOriginal = Sticker.encode;
  Sticker.encode = function encode(m, w) {
    w = stickerEncodeOriginal.call(this, m, w);
    if (m && m.audioMessage != null) {
      w.uint32(24 * 8 + 0).uint32(0);
      w.uint32(25 * 8 + 2).uint32(0);
      w.uint32(TAG_STICKER_AUDIO).fork();
      Audio.encode(m.audioMessage, w);
      w.ldelim();
    }
    return w;
  };
}

// Wrap a prepared Message in the field-134 FutureProofMessage envelope. The
// envelope lives only as an own property (the symbol) of the object that goes
// on the wire; the stickerMessage stays reachable through the prototype so
// Baileys still treats the send as mediatype=sticker.
function wrapInFutureProofEnvelope(inner) {
  const view = Object.create(proto.Message.prototype);
  view.stickerMessage = inner.stickerMessage;
  const outer = Object.create(view);
  outer[SOUND_STICKER_WRAP] = inner;
  return outer;
}

// Builds (but does not send) a sound-sticker WAMessage: both media files are
// uploaded through the socket's media pipeline, the AudioMessage is nested
// into the StickerMessage, and the result is wrapped in the field-134
// envelope.
async function buildSoundStickerMessage(sock, { jid, stickerBuf, audioBuf, seconds, quoted }) {
  patchSoundStickerProto();
  const upload = sock.waUploadToServer;
  const logger = sock.logger || undefined;
  const stickerMedia = await prepareWAMessageMedia({ sticker: stickerBuf }, { upload, logger });
  const audioMedia = await prepareWAMessageMedia(
    { audio: audioBuf, mimetype: SOUND_STICKER_AUDIO_MIME, seconds: Math.max(1, Math.round(seconds || 1)), ptt: false },
    { upload, logger }
  );
  // The official client does not flag the sticker's audio as a voice note.
  delete audioMedia.audioMessage.ptt;
  stickerMedia.stickerMessage.audioMessage = audioMedia.audioMessage;
  // An animated WebP carries an ANIM chunk near its header; the official
  // client marks such stickers isAnimated.
  if (stickerBuf.subarray(0, 64).includes('ANIM')) stickerMedia.stickerMessage.isAnimated = true;
  const sm = stickerMedia.stickerMessage;
  sm.firstFrameLength = webpLengthBeforeExif(stickerBuf);
  sm.contextInfo = { ...(sm.contextInfo || {}), disappearingMode: { initiator: 0 } };
  sm.stickerSentTs = Date.now();
  sm.isLottie = false;
  const msg = generateWAMessageFromContent(jid, stickerMedia, { userJid: sock.user.id, quoted });
  msg.message = wrapInFutureProofEnvelope(msg.message);
  return msg;
}

// Build + send a sound sticker in one call.
//   stickerBuf: animated (or static) WebP, ideally 512x512
//   audioBuf:   Ogg Opus audio
//   seconds:    audio duration in seconds (rounded; min 1)
async function sendSoundSticker(sock, jid, { stickerBuf, audioBuf, seconds, quoted } = {}) {
  if (!Buffer.isBuffer(stickerBuf) || !Buffer.isBuffer(audioBuf)) {
    throw new TypeError('sendSoundSticker needs { stickerBuf, audioBuf } Buffers');
  }
  const msg = await buildSoundStickerMessage(sock, { jid, stickerBuf, audioBuf, seconds, quoted });
  await sock.relayMessage(jid, msg.message, { messageId: msg.key.id });
  return msg;
}

module.exports = {
  patchSoundStickerProto,
  buildSoundStickerMessage,
  sendSoundSticker,
  wrapInFutureProofEnvelope,
  webpLengthBeforeExif,
  SOUND_STICKER_WRAP,
  SOUND_STICKER_AUDIO_MIME,
};
