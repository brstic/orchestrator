import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { speechThreads, transcribe } from '../src/speech.ts';

test('speech takes two thirds of a small machine and never more than 16 processors of a large one', () => {
  assert.deepEqual([1, 2, 4, 12, 24, 48, 128].map(speechThreads), [1, 1, 2, 8, 16, 16, 16]);
});

test('both programs run below the office itself', { skip: process.platform === 'win32' ? 'no scripts as programs' : os.getPriority() >= 10 && 'started at a low priority itself: it would prove nothing' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-speech-'));
  try {
    const seen = path.join(dir, 'seen');
    // Each waits a moment, then writes down its own priority. The first also makes a second of sound for the second.
    const program = (name: string, more: string) => {
      const file = path.join(dir, name);
      fs.writeFileSync(file, `#!${process.execPath}\nconst fs = require('fs');\nsetTimeout(() => {\n  fs.appendFileSync(${JSON.stringify(seen)}, require('os').getPriority() + '\\n');\n  ${more}\n}, 200);\n`, { mode: 0o755 });
      return file;
    };
    const ffmpeg = program('ffmpeg', "const b = Buffer.alloc(32044, 0x20); b.write('RIFF', 0); fs.writeFileSync(process.argv.at(-1), b);");
    const bin = program('whisper-cli', "console.log('Dobar dan.');");
    const text = await transcribe({ bin, model: 'm', ffmpeg, language: 'sr', threads: 2 }, Buffer.from('x'));
    assert.equal(text, 'Dobar dan.');
    assert.deepEqual(fs.readFileSync(seen, 'utf8').trim().split('\n').map(Number), [10, 10]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
