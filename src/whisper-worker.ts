import { parentPort, workerData } from 'worker_threads';
import * as fs from 'fs';
import whisperFactory = require('whisper.cpp');

interface WhisperJob {
  modelPath: string;
  samples: Float32Array;
}

const workerPort = (() => {
  if (!parentPort) throw new Error('The Whisper worker must be started as a worker thread.');
  return parentPort;
})();

async function transcribe(): Promise<void> {
  const { modelPath, samples } = workerData as WhisperJob;
  const output: string[] = [];
  const whisper = await whisperFactory({
    print: (line) => output.push(line),
    printErr: (line) => output.push(line),
  });
  let initialized = false;
  let transcript = '';

  try {
    whisper.FS_createDataFile('/', 'whisper.bin', fs.readFileSync(modelPath), true, true);
    if (!whisper.init('whisper.bin')) {
      throw new Error('The local Whisper model could not be loaded.');
    }
    initialized = true;

    if (whisper.full_default(samples, 'auto', false) !== 0) {
      throw new Error('Whisper could not transcribe this recording.');
    }
    transcript = output
      .flatMap((line) => [...line.matchAll(/\[[^\]]+?-->\s*[^\]]+\]\s*(.+)/g)].map((match) => match[1]))
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!transcript) {
      throw new Error('No speech was recognized. Try speaking more clearly or closer to the microphone.');
    }
    if (!/[\p{L}\p{N}]/u.test(transcript)) {
      throw new Error('Only punctuation was recognized. Check that the microphone is picking up your voice and try again.');
    }
  } finally {
    if (initialized) whisper.free();
  }

  console.log(transcript);
  workerPort.postMessage({ ok: true, text: transcript });
  workerPort.close();
}

void transcribe().catch((err: unknown) => {
  workerPort.postMessage({
    ok: false,
    error: err instanceof Error ? err.message : 'Whisper transcription failed.',
  });
  workerPort.close();
});
