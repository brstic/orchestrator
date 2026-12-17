import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { lookAtVideo } from '../src/video-look.ts';

const hasFfmpeg = (() => {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    execFileSync('ffprobe', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

// A ticket stood blocked because its employee could not watch the video attached to it (2026-12-17).
test('a video is taken apart for an employee: nine frames in one picture, how loud it is, what is said', { skip: !hasFfmpeg && 'no ffmpeg here' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-vid-'));
  try {
    const mp4 = path.join(dir, 'clip.mp4');
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=10:duration=4', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', mp4]);
    let heard = 0;
    const look = await lookAtVideo(mp4, path.join(dir, 'look'), { hear: async () => (heard++, 'a test tone') });
    assert.ok(look.duration > 3.5 && look.duration < 4.5, String(look.duration));
    assert.deepEqual([look.width, look.height], [320, 240]);
    assert.equal(look.at.length, 9);
    assert.ok(look.at[0]! < look.at[8]!);
    assert.ok(fs.statSync(look.sheet).size > 1000, 'the picture of the frames');
    assert.equal(look.audio.present, true);
    assert.ok(look.audio.maxDb !== null && look.audio.maxDb > -30, JSON.stringify(look.audio));
    assert.equal(look.transcript, 'a test tone');
    assert.equal(heard, 1);
    // A moment looked at closely: the nine frames spread over that part only.
    const close = await lookAtVideo(mp4, path.join(dir, 'close'), { from: 1, to: 1.8 });
    assert.deepEqual([close.at[0], close.at[8]], [1, 1.8]);
    // Without sound: no transcript asked for.
    const mute = path.join(dir, 'mute.mp4');
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=10:duration=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', mute]);
    const quiet = await lookAtVideo(mute, path.join(dir, 'look2'), { hear: async () => 'never' });
    assert.deepEqual([quiet.audio.present, quiet.transcript], [false, null]);
    await assert.rejects(lookAtVideo(path.join(dir, 'nope.mp4'), path.join(dir, 'look3')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
