/**
 * Voice messages to text, on the office's own machine (docs/TELEGRAM.md, "Voice messages"): ffmpeg makes the audio
 * what whisper.cpp reads (16 kHz mono WAV), whisper.cpp writes down what was said. No audio leaves the machine and
 * nothing is paid for. Set up with `scripts/setup-voice.sh`; without it a voice message goes to the employee as a file,
 * as before.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface VoiceConfig {
  /** whisper.cpp's command-line program. */
  bin: string;
  /** Its model (a ggml `.bin`). */
  model: string;
  ffmpeg: string;
  /** What is spoken: a Whisper language code (`sr`), or `auto`. */
  language: string;
  threads: number;
}

/**
 * One voice message must not take the machine: measured on 48 processors, 32 threads wrote it down in 10 s with 27 of
 * them, 16 threads in 14 s with 15.
 */
const MOST_THREADS = 16;
/** Below the office's own programs, and below everything else at normal priority (0). */
const PRIORITY = 10;

export function speechThreads(cpus: number): number {
  return Math.max(1, Math.min(MOST_THREADS, Math.floor((cpus * 2) / 3) || 1));
}

/**
 * Where the office finds speech-to-text: `ORCH_WHISPER_BIN` / `ORCH_WHISPER_MODEL`, or the voice folder beside its
 * data (`<data dir>/voice/whisper-cli`, `…/model.bin`, where `setup-voice.sh` puts them). Null while either is missing.
 * Looked at for each message, so setting it up needs no restart.
 */
export function voiceConfig(dataDir: string, env: NodeJS.ProcessEnv = process.env): VoiceConfig | null {
  const dir = env.ORCH_VOICE_DIR || path.join(dataDir, 'voice');
  const bin = env.ORCH_WHISPER_BIN || path.join(dir, 'whisper-cli');
  const model = env.ORCH_WHISPER_MODEL || path.join(dir, 'model.bin');
  if (!isFile(bin) || !isFile(model)) return null;
  const language = /^(auto|[a-z]{2,3})$/.test(env.ORCH_VOICE_LANGUAGE ?? '') ? env.ORCH_VOICE_LANGUAGE! : 'sr';
  const threads = speechThreads(os.cpus().length);
  return { bin, model, ffmpeg: env.ORCH_FFMPEG_BIN || 'ffmpeg', language, threads };
}

function isFile(p: string): boolean {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function run(cmd: string, args: string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8' }, (err, stdout, stderr) => {
      if (err) reject(new Error(`${path.basename(cmd)}: ${String(stderr || err.message).trim().split('\n').slice(-1)[0]?.slice(0, 200)}`));
      else resolve(stdout);
    });
    try {
      if (child.pid && os.getPriority() < PRIORITY) os.setPriority(child.pid, PRIORITY);
    } catch {
      // Already over, or the system does not allow it: it runs as it is.
    }
  });
}

/** What was said in this audio (any format ffmpeg reads), in Latin script for Serbian. Empty when nothing was heard. */
export async function transcribe(cfg: VoiceConfig, audio: Buffer, timeoutMs = 180_000): Promise<string> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-voice-'));
  try {
    const input = path.join(dir, 'in');
    const wav = path.join(dir, 'in.wav');
    fs.writeFileSync(input, audio, { mode: 0o600 });
    await run(cfg.ffmpeg, ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-i', input, '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', wav], 60_000);
    // Silence is not sent to Whisper: given nothing, it makes something up ("Hvala što pratite kanal." — a voice
    // message of 2.5 s at -90 dB, 2026-12-01).
    if (silent(fs.readFileSync(wav))) return '';
    const out = await run(cfg.bin, ['-m', cfg.model, '-f', wav, '-l', cfg.language, '-t', String(cfg.threads), '-sns', '-nt', '-np'], timeoutMs);
    return heardText(out, cfg.language);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** 16-bit PCM WAV whose loudest sample stays under -50 dBFS: nobody said anything. */
export function silent(wav: Buffer): boolean {
  const start = wav.length > 44 && wav.toString('ascii', 0, 4) === 'RIFF' ? 44 : 0;
  let peak = 0;
  for (let i = start; i + 1 < wav.length; i += 2) peak = Math.max(peak, Math.abs(wav.readInt16LE(i)));
  return peak < 32768 * 10 ** (-50 / 20);
}

/**
 * What Whisper is known to make up from noise or silence — the closing words of videos it was trained on. A whole text
 * that is only that was not said.
 */
const MADE_UP = /^(hvala (vam )?(što|sto) (pratite|gledate|ste gledali)( (kanal|video))?|hvala na (gledanju|pažnji)|pretplatite se( na kanal)?|titlov[ai]?\b.*|prevod i titlovi.*|thank you( for watching)?|thanks for watching|subtitles by.*)[.!]?$/i;

/** whisper.cpp's output as one text: its lines joined, its marks for silence and noise left out; Serbian in Latin script. */
export function heardText(out: string, language: string): string {
  const text = out
    .split('\n')
    .map((l) => l.replace(/^\s*\[[^\]]*\]\s*/, '').trim())
    .filter((l) => l && !/^[([](?:blank_audio|music|silence|muzika|tišina|smeh)[)\]]$/i.test(l))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  const said = language === 'sr' || language === 'auto' ? latinize(text) : text;
  return MADE_UP.test(said) ? '' : said;
}

const CYR: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', ђ: 'đ', е: 'e', ж: 'ž', з: 'z', и: 'i', ј: 'j', к: 'k', л: 'l', љ: 'lj', м: 'm', н: 'n', њ: 'nj', о: 'o', п: 'p', р: 'r', с: 's', т: 't', ћ: 'ć', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'č', џ: 'dž', ш: 'š',
};

/**
 * Serbian Cyrillic in Latin script — as the people of the office write (Whisper writes Serbian mostly in Cyrillic).
 * One letter for one; Љ Њ Џ become Lj Nj Dž, and LJ NJ DŽ in a word written in capitals.
 */
export function latinize(text: string): string {
  const chars = [...text];
  return chars
    .map((ch, i) => {
      const low = ch.toLowerCase();
      const lat = CYR[low];
      if (lat === undefined) return ch;
      if (ch === low) return lat;
      const next = chars[i + 1] ?? '';
      const capsWord = next !== '' && next !== next.toLowerCase();
      return capsWord ? lat.toUpperCase() : lat[0]!.toUpperCase() + lat.slice(1);
    })
    .join('');
}
