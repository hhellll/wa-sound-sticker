'use strict';

// Media conversion helpers (require an `ffmpeg` binary on PATH).
//
// videoToStickerWebp: any video -> 512x512 animated WebP sticker
//   (square-padded, 15 fps, looped, first `seconds` of the clip)
// extractOpusAudio:   any media  -> Ogg Opus track (48 kHz mono, 64 kbps)
// imageToStickerWebp: any image  -> 512x512 static WebP sticker

const { execFile } = require('child_process');
const { promisify } = require('util');
const execFileAsync = promisify(execFile);

async function runFfmpeg(args) {
  try {
    await execFileAsync('ffmpeg', args, { timeout: 120000 });
  } catch (err) {
    throw new Error(`ffmpeg failed: ${err.stderr ? String(err.stderr).slice(-500) : err.message}`);
  }
}

async function videoToStickerWebp(inputPath, outputPath, { seconds = 6, fps = 15 } = {}) {
  await runFfmpeg([
    '-y', '-i', inputPath,
    '-t', String(seconds),
    '-vf', `fps=${fps},scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000,format=rgba`,
    '-loop', '0',
    '-an',
    outputPath,
  ]);
  return outputPath;
}

async function extractOpusAudio(inputPath, outputPath, { seconds } = {}) {
  const args = ['-y', '-i', inputPath];
  if (seconds) args.push('-t', String(seconds));
  args.push('-vn', '-c:a', 'libopus', '-b:a', '64k', '-ar', '48000', '-ac', '1', outputPath);
  await runFfmpeg(args);
  return outputPath;
}

async function imageToStickerWebp(inputPath, outputPath) {
  await runFfmpeg([
    '-y', '-i', inputPath,
    '-vf', 'scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000,format=rgba',
    outputPath,
  ]);
  return outputPath;
}

// Duration of a media file in seconds (via ffprobe), or null when unknown.
async function probeDurationSeconds(filePath) {
  try {
    const { stdout } = await execFileAsync('ffprobe', [
      '-v', 'error', '-show_entries', 'format=duration',
      '-of', 'default=noprint_wrappers=1:nokey=1', filePath,
    ], { timeout: 30000 });
    const s = parseFloat(String(stdout).trim());
    return Number.isFinite(s) && s > 0 ? s : null;
  } catch {
    return null;
  }
}

module.exports = { videoToStickerWebp, extractOpusAudio, imageToStickerWebp, probeDurationSeconds };
