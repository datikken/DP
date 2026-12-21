const fs = require('fs');
const path = require('path');

const srcDir = path.join(__dirname, '..', 'src', 'renderer');
const outDir = path.join(__dirname, '..', 'dist', 'renderer');

fs.mkdirSync(outDir, { recursive: true });

for (const file of fs.readdirSync(srcDir)) {
  if (file.endsWith('.html')) {
    fs.copyFileSync(path.join(srcDir, file), path.join(outDir, file));
  }
}

// Copy the bundled fonts so the renderer can resolve them relative to styles.css.
const fontsDir = path.join(srcDir, 'fonts');
if (fs.existsSync(fontsDir)) {
  const fontsOutDir = path.join(outDir, 'fonts');
  fs.mkdirSync(fontsOutDir, { recursive: true });
  for (const file of fs.readdirSync(fontsDir)) {
    fs.copyFileSync(path.join(fontsDir, file), path.join(fontsOutDir, file));
  }
}

console.log('Copied HTML files and fonts to dist/renderer');
