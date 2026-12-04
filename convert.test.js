'use strict';

// Conversion pipeline test: builds a 2-second synthetic clip with ffmpeg,
// runs the real converters, and checks the outputs are a valid animated
// WebP and a valid Ogg stream. Skipped when ffmpeg/ffprobe are missing.

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { videoToStickerWebp, extractOpusAudio, probeDurationSeconds } = require('./convert');

function has(tool) {
  try {
    execFileSync(tool, ['-version'], { stdio: 'pipe' });
    return true;
  } catch {
    return false;
  }
}

test('video -> animated WebP sticker + Ogg Opus audio', { skip: !(has('ffmpeg') && has('ffprobe')) }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-sound-sticker-test-'));
  const clip = path.join(dir, 'clip.mp4');
  execFileSync('ffmpeg', [
    '-y',
    '-f', 'lavfi', '-i', 'testsrc=duration=2:size=320x240:rate=15',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
    '-shortest', clip,
  ], { stdio: 'pipe' });

  const webp = path.join(dir, 'sticker.webp');
  const ogg = path.join(dir, 'audio.ogg');
  await videoToStickerWebp(clip, webp, { seconds: 2 });
  await extractOpusAudio(clip, ogg, { seconds: 2 });

  const w = fs.readFileSync(webp);
  assert.strictEqual(w.toString('latin1', 0, 4), 'RIFF');
  assert.strictEqual(w.toString('latin1', 8, 12), 'WEBP');
  assert.ok(w.subarray(0, 64).includes('ANIM'), 'sticker should be animated');

  const a = fs.readFileSync(ogg);
  assert.strictEqual(a.toString('latin1', 0, 4), 'OggS');

  const dur = await probeDurationSeconds(ogg);
  assert.ok(dur && dur > 1 && dur < 3, `unexpected duration ${dur}`);
});
