#!/usr/bin/env node
'use strict';

// wa-sound-sticker CLI — send a sound sticker from your terminal.
//
//   node cli.js --to 6281234567890 --video clip.mp4 [--seconds 6]
//   node cli.js --to 6281234567890 --sticker sticker.webp --audio sound.ogg
//
// First run prints a pairing QR code (session saved to ./auth_info).
// Requires ffmpeg on PATH for --video mode.

const fs = require('fs');
const os = require('os');
const path = require('path');
const pino = require('pino');
const qrcode = require('qrcode-terminal');
const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
} = require('@whiskeysockets/baileys');
const { sendSoundSticker } = require('./index');
const { videoToStickerWebp, extractOpusAudio, probeDurationSeconds } = require('./convert');

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 2) {
    const k = argv[i];
    if (!k || !k.startsWith('--')) break;
    out[k.slice(2)] = argv[i + 1];
  }
  return out;
}

function toJid(to) {
  if (!to) throw new Error('--to <phone or jid> is required');
  return to.includes('@') ? to : `${to.replace(/\D/g, '')}@s.whatsapp.net`;
}

async function prepareMedia(args) {
  if (args.sticker && args.audio) {
    const seconds = args.seconds
      ? Number(args.seconds)
      : (await probeDurationSeconds(args.audio)) || 1;
    return {
      stickerBuf: fs.readFileSync(args.sticker),
      audioBuf: fs.readFileSync(args.audio),
      seconds,
    };
  }
  if (args.video) {
    const seconds = args.seconds ? Number(args.seconds) : 6;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-sound-sticker-'));
    const webp = path.join(dir, 'sticker.webp');
    const ogg = path.join(dir, 'audio.ogg');
    await videoToStickerWebp(args.video, webp, { seconds });
    await extractOpusAudio(args.video, ogg, { seconds });
    const realSeconds = (await probeDurationSeconds(ogg)) || seconds;
    return { stickerBuf: fs.readFileSync(webp), audioBuf: fs.readFileSync(ogg), seconds: realSeconds };
  }
  throw new Error('give either --video <file> or --sticker <webp> --audio <ogg>');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const jid = toJid(args.to);
  const media = await prepareMedia(args);

  const { state, saveCreds } = await useMultiFileAuthState('./auth_info');
  const sock = makeWASocket({
    auth: state,
    logger: pino({ level: 'silent' }),
    printQRInTerminal: false,
  });
  sock.ev.on('creds.update', saveCreds);
  sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
    if (qr) qrcode.generate(qr, { small: true });
    if (connection === 'open') {
      try {
        const msg = await sendSoundSticker(sock, jid, media);
        console.log(`sound sticker sent: ${msg.key.id}`);
      } catch (err) {
        console.error('send failed:', err.message);
        process.exitCode = 1;
      } finally {
        setTimeout(() => process.exit(process.exitCode || 0), 1500);
      }
    }
    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
      if (code !== DisconnectReason.loggedOut) {
        console.error('connection closed unexpectedly, code:', code);
      }
      process.exit(1);
    }
  });
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
