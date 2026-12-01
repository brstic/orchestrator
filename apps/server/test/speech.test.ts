/** Voice messages to text (`speech.ts`): Serbian in Latin script, whisper.cpp's marks left out, and where the office looks for it. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { heardText, latinize, silent, voiceConfig } from '../src/speech.ts';

test('Serbian Cyrillic is written in Latin script, as the office writes', () => {
  assert.equal(latinize('Упали климу у кухињи на 30 степени.'), 'Upali klimu u kuhinji na 30 stepeni.');
  assert.equal(latinize('Љубица, Његош, Џеп, ЋЕВАПИ, ЉУБАВ'), 'Ljubica, Njegoš, Džep, ĆEVAPI, LJUBAV');
  assert.equal(latinize('Već je latinica, ok?'), 'Već je latinica, ok?');
});

test("whisper.cpp's output: its lines joined, its marks for silence left out", () => {
  assert.equal(heardText(' Здраво, како си?\n [BLANK_AUDIO]\n Хоћу кафу.\n', 'sr'), 'Zdravo, kako si? Hoću kafu.');
  assert.equal(heardText('[00:00:00.000 --> 00:00:02.000]  Hello there\n', 'en'), 'Hello there');
  assert.equal(heardText(' (music)\n', 'sr'), '');
});

test('found beside the data, or where the environment says; not there, nothing', () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-voice-cfg-'));
  assert.equal(voiceConfig(data, {}), null);
  fs.mkdirSync(path.join(data, 'voice'));
  fs.writeFileSync(path.join(data, 'voice', 'whisper-cli'), '');
  assert.equal(voiceConfig(data, {}), null, 'no model yet');
  fs.writeFileSync(path.join(data, 'voice', 'model.bin'), '');
  const cfg = voiceConfig(data, {})!;
  assert.equal(cfg.language, 'sr', 'Serbian unless told otherwise');
  assert.equal(cfg.bin, path.join(data, 'voice', 'whisper-cli'));
  assert.equal(voiceConfig(data, { ORCH_VOICE_LANGUAGE: 'auto' })!.language, 'auto');
  assert.equal(voiceConfig(data, { ORCH_VOICE_LANGUAGE: 'sr; rm -rf /' })!.language, 'sr');
  fs.rmSync(data, { recursive: true, force: true });
});

test('silence, and what Whisper makes up from it, is nothing said', () => {
  const wav = (amp: number) => {
    const b = Buffer.alloc(44 + 3200);
    b.write('RIFF', 0, 'ascii');
    for (let i = 44; i < b.length; i += 2) b.writeInt16LE(Math.round(amp * Math.sin(i / 7)), i);
    return b;
  };
  assert.equal(silent(wav(3)), true, '-90 dB');
  assert.equal(silent(wav(3000)), false, 'a voice');
  assert.equal(heardText(' Hvala što pratite kanal.\n', 'sr'), '');
  assert.equal(heardText(' Хвала што пратите канал.\n', 'sr'), '');
  assert.equal(heardText(' Hvala što pratite kanal, a sad upali klimu.\n', 'sr'), 'Hvala što pratite kanal, a sad upali klimu.', 'only when it is all there is');
});
