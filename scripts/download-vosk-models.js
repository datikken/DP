const path = require('path');
const { downloadVoskModelArchive } = require('./vosk-models');

async function downloadModels() {
  for (const language of ['en', 'ru']) {
    const archivePath = path.join(__dirname, '..', 'build', 'vosk-models', `${language}.tar.gz`);
    console.log(`Preparing ${language === 'en' ? 'English' : 'Russian'} Vosk model…`);
    await downloadVoskModelArchive(language, archivePath, (received, total) => {
      const progress = total ? ` (${Math.floor((received / total) * 100)}%)` : '';
      process.stdout.write(
        `\rDownloaded ${(received / 1_000_000).toFixed(1)} MB${progress}     `
      );
    });
    process.stdout.write('\n');
    console.log('Vosk model is ready for packaging.');
  }
}

downloadModels().catch((error) => {
  console.error('Failed to prepare the Vosk models:', error);
  process.exitCode = 1;
});
