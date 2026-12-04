const fs = require('fs');
const path = require('path');
const { unzipSync } = require('fflate');
const tar = require('tar-stream');
const { createGzip } = require('zlib');
const { pipeline } = require('stream/promises');

const MODEL_SPECS = {
  en: {
    name: 'vosk-model-small-en-us-0.15',
    url: 'https://alphacephei.com/vosk/models/vosk-model-small-en-us-0.15.zip',
  },
  ru: {
    name: 'vosk-model-small-ru-0.22',
    url: 'https://alphacephei.com/vosk/models/vosk-model-small-ru-0.22.zip',
  },
};

async function downloadVoskModelArchive(language, archivePath, onProgress = () => {}) {
  const spec = MODEL_SPECS[language];
  if (!spec) throw new Error('Unsupported Vosk model language.');
  fs.mkdirSync(path.dirname(archivePath), { recursive: true });
  if (fs.existsSync(archivePath) && fs.statSync(archivePath).size > 1_000_000) {
    return archivePath;
  }

  const temporaryPath = `${archivePath}.${process.pid}.part`;
  if (fs.existsSync(temporaryPath)) fs.rmSync(temporaryPath, { force: true });

  try {
    const response = await fetch(spec.url, { signal: AbortSignal.timeout(10 * 60 * 1000) });
    if (!response.ok || !response.body) {
      throw new Error(`Could not download the ${language === 'en' ? 'English' : 'Russian'} Vosk model (HTTP ${response.status}).`);
    }

    const totalHeader = Number(response.headers.get('content-length'));
    const total = Number.isFinite(totalHeader) && totalHeader > 0 ? totalHeader : null;
    const chunks = [];
    let received = 0;
    let lastProgressUpdate = 0;
    for await (const chunk of response.body) {
      const buffer = Buffer.from(chunk);
      received += buffer.length;
      if (received > 100_000_000) {
        throw new Error('The downloaded Vosk model archive is unexpectedly large.');
      }
      chunks.push(buffer);
      if (received - lastProgressUpdate >= 1_000_000 || received === total) {
        lastProgressUpdate = received;
        onProgress(received, total);
      }
    }
    onProgress(received, total);
    if (received < 10_000_000) {
      throw new Error('The downloaded Vosk model archive is incomplete.');
    }

    const modelFiles = unzipSync(Buffer.concat(chunks));
    const archive = tar.pack();
    const archiveWritten = pipeline(
      archive,
      createGzip(),
      fs.createWriteStream(temporaryPath)
    );
    const rootPrefix = `${spec.name}/`;
    let fileCount = 0;
    archive.entry(
      { name: 'model', type: 'directory', size: 0 },
      Buffer.alloc(0)
    );

    for (const [entryName, contents] of Object.entries(modelFiles)) {
      const normalizedName = entryName.replace(/\\/g, '/');
      if (normalizedName.startsWith('/') || normalizedName.split('/').includes('..')) {
        throw new Error('The Vosk model archive contains an unsafe path.');
      }
      if (!normalizedName.startsWith(rootPrefix)) {
        throw new Error('The Vosk model archive has an unexpected directory structure.');
      }
      const relativeName = normalizedName.slice(rootPrefix.length).replace(/\/$/, '');
      if (!relativeName) continue;

      archive.entry(
        {
          name: `model/${relativeName}`,
          type: entryName.endsWith('/') ? 'directory' : 'file',
          size: contents.length,
        },
        Buffer.from(contents)
      );
      fileCount += 1;
    }

    if (fileCount === 0) throw new Error('The downloaded Vosk model archive is empty.');
    archive.finalize();
    await archiveWritten;
    fs.renameSync(temporaryPath, archivePath);
    return archivePath;
  } catch (error) {
    if (fs.existsSync(temporaryPath)) fs.rmSync(temporaryPath, { force: true });
    throw error;
  }
}

module.exports = { downloadVoskModelArchive };
