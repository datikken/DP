const fs = require('fs');
const https = require('https');
const path = require('path');
const { Transform } = require('stream');
const { pipeline } = require('stream/promises');

const MODEL_URL = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.bin';
const MODEL_PATH = path.join(__dirname, '..', 'build', 'whisper-model', 'ggml-tiny.bin');
const MIN_MODEL_BYTES = 50_000_000;
const MAX_MODEL_BYTES = 200_000_000;

function getResponse(url, redirects = 0) {
  if (redirects > 5) {
    return Promise.reject(new Error('Too many redirects while downloading the Whisper model.'));
  }

  return new Promise((resolve, reject) => {
    const request = https.get(url, (response) => {
      const status = response.statusCode || 0;
      if (status >= 300 && status < 400 && response.headers.location) {
        response.resume();
        const nextUrl = new URL(response.headers.location, url);
        if (nextUrl.protocol !== 'https:') {
          reject(new Error('The Whisper model download redirected to a non-HTTPS URL.'));
          return;
        }
        getResponse(nextUrl, redirects + 1).then(resolve, reject);
        return;
      }
      if (status !== 200) {
        response.resume();
        reject(new Error(`Could not download the Whisper model (HTTP ${status}).`));
        return;
      }
      resolve(response);
    });

    request.setTimeout(60_000, () => {
      request.destroy(new Error('The Whisper model download timed out.'));
    });
    request.on('error', reject);
  });
}

async function downloadModel() {
  fs.mkdirSync(path.dirname(MODEL_PATH), { recursive: true });
  if (fs.existsSync(MODEL_PATH)) {
    if (fs.statSync(MODEL_PATH).size >= MIN_MODEL_BYTES) {
      console.log('Whisper model is already available for packaging.');
      return;
    }
    fs.rmSync(MODEL_PATH, { force: true });
  }

  const temporaryPath = `${MODEL_PATH}.${process.pid}.part`;
  if (fs.existsSync(temporaryPath)) fs.rmSync(temporaryPath, { force: true });

  try {
    console.log('Downloading Whisper model for the installer (~75 MB)…');
    const response = await getResponse(MODEL_URL);
    const contentLength = Number(response.headers['content-length']);
    const total = Number.isFinite(contentLength) && contentLength > 0 ? contentLength : null;
    let received = 0;
    let lastProgressUpdate = 0;
    const progress = new Transform({
      transform(chunk, _encoding, callback) {
        received += chunk.length;
        if (received > MAX_MODEL_BYTES) {
          callback(new Error('The downloaded Whisper model is unexpectedly large.'));
          return;
        }
        if (received - lastProgressUpdate >= 5_000_000 || received === total) {
          lastProgressUpdate = received;
          const amount = `${Math.floor(received / 1_000_000)} MB`;
          const percentage = total ? ` (${Math.floor((received / total) * 100)}%)` : '';
          console.log(`Whisper model: ${amount}${percentage}`);
        }
        callback(null, chunk);
      },
    });

    await pipeline(response, progress, fs.createWriteStream(temporaryPath));
    if (received < MIN_MODEL_BYTES) {
      throw new Error('The Whisper model download is incomplete.');
    }
    fs.renameSync(temporaryPath, MODEL_PATH);
    console.log('Whisper model is ready for packaging.');
  } catch (error) {
    if (fs.existsSync(temporaryPath)) fs.rmSync(temporaryPath, { force: true });
    throw error;
  }
}

downloadModel().catch((error) => {
  console.error('Failed to prepare the Whisper model for packaging:', error);
  process.exitCode = 1;
});
