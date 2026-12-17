/**
 * Looking at a video for an employee (2026-12-17: a ticket stood blocked because its employee could not watch the MP4
 * attached to it — "this session can only list attachments; no video or audio playback"). An employee cannot play a
 * video; the office's machine can take it apart: nine frames spread over it, put together in one picture (3 × 3, in
 * time order), how loud the sound is, and what is said in it (Whisper, when voice is set up: `speech.ts`). Only on the
 * office's own machine, with its ffmpeg; nothing leaves it.
 */
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export interface VideoLook {
  /** Seconds. */
  duration: number;
  width: number | null;
  height: number | null;
  /** The 3 × 3 picture of the frames, in time order (left to right, top to bottom). */
  sheet: string;
  /** When each of the nine frames is, in seconds. */
  at: number[];
  audio: { present: boolean; meanDb: number | null; maxDb: number | null };
  /** What is said in it; null when the office cannot write speech down (voice not set up), '' when nothing is heard. */
  transcript: string | null;
}

function run(cmd: string, args: string[], timeoutMs: number): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) =>
    execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024, encoding: 'utf8' }, (err, stdout, stderr) => {
      if (err) reject(new Error(`${path.basename(cmd)}: ${String(stderr || err.message).trim().split('\n').slice(-1)[0]?.slice(0, 200)}`));
      else resolve({ stdout, stderr });
    }),
  );
}

/** Whether this machine has ffmpeg and ffprobe (looked at once). */
let found: boolean | null = null;
export function hasFfmpeg(): boolean {
  if (found === null) {
    try {
      execFileSync(process.env.ORCH_FFMPEG_BIN ?? 'ffmpeg', ['-version'], { stdio: 'ignore', timeout: 10_000 });
      execFileSync(process.env.ORCH_FFPROBE_BIN ?? 'ffprobe', ['-version'], { stdio: 'ignore', timeout: 10_000 });
      found = true;
    } catch {
      found = false;
    }
  }
  return found;
}

const FRAMES = 9;
/** The size of a frame in the picture: wide for a wide video, tall for a tall one (a reel). */
const cell = (w?: number, h?: number) => (w && h && h > w ? { W: 240, H: 426 } : { W: 426, H: 240 });

export async function lookAtVideo(file: string, outDir: string, opts: { ffmpeg?: string; ffprobe?: string; hear?: ((media: Buffer) => Promise<string | null>) | null; /** Only this part (seconds): the nine frames spread over it — a moment looked at closely. */ from?: number; to?: number } = {}): Promise<VideoLook> {
  const ffmpeg = opts.ffmpeg ?? process.env.ORCH_FFMPEG_BIN ?? 'ffmpeg';
  const ffprobe = opts.ffprobe ?? process.env.ORCH_FFPROBE_BIN ?? 'ffprobe';
  fs.mkdirSync(outDir, { recursive: true, mode: 0o700 });
  const probe = JSON.parse((await run(ffprobe, ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,width,height', '-of', 'json', file], 30_000)).stdout) as { format?: { duration?: string }; streams?: Array<{ codec_type?: string; width?: number; height?: number }> };
  const duration = Number(probe.format?.duration ?? 0);
  const video = probe.streams?.find((s) => s.codec_type === 'video');
  if (!video || !(duration > 0)) throw new Error('not a video ffmpeg can read');
  const { W, H } = cell(video.width, video.height);
  // The whole video, or the part asked for: nine frames spread over it (a short part: its first and last moment too).
  const from = Math.max(0, Math.min(duration, opts.from ?? 0));
  const to = Math.max(from, Math.min(duration, opts.to ?? duration));
  const part = opts.from !== undefined || opts.to !== undefined;
  const at = Array.from({ length: FRAMES }, (_, i) => Math.round((part ? from + (i / (FRAMES - 1)) * (to - from) : ((i + 0.5) / FRAMES) * duration) * 100) / 100);
  // Each frame the same size (scaled into 426 × 240, padded), so they tile.
  for (const [i, t] of at.entries())
    await run(ffmpeg, ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', `scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2`, path.join(outDir, `f${String(i + 1).padStart(2, '0')}.jpg`)], 60_000);
  const sheet = path.join(outDir, 'frames.jpg');
  await run(ffmpeg, ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-i', path.join(outDir, 'f%02d.jpg'), '-vf', 'tile=3x3:padding=4:color=white', '-frames:v', '1', sheet], 60_000);
  for (let i = 1; i <= FRAMES; i++) fs.rmSync(path.join(outDir, `f${String(i).padStart(2, '0')}.jpg`), { force: true });
  const present = !!probe.streams?.some((s) => s.codec_type === 'audio');
  let meanDb: number | null = null;
  let maxDb: number | null = null;
  let transcript: string | null = null;
  if (present) {
    const { stderr } = await run(ffmpeg, ['-nostdin', '-hide_banner', '-i', file, '-vn', '-af', 'volumedetect', '-f', 'null', '-'], 120_000);
    meanDb = Number(/mean_volume:\s*(-?[\d.]+) dB/.exec(stderr)?.[1] ?? NaN);
    maxDb = Number(/max_volume:\s*(-?[\d.]+) dB/.exec(stderr)?.[1] ?? NaN);
    if (!Number.isFinite(meanDb)) meanDb = null;
    if (!Number.isFinite(maxDb)) maxDb = null;
    transcript = opts.hear ? await opts.hear(fs.readFileSync(file)).catch(() => null) : null;
  }
  return { duration: Math.round(duration * 10) / 10, width: video.width ?? null, height: video.height ?? null, sheet, at, audio: { present, meanDb, maxDb }, transcript };
}
