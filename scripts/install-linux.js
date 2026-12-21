#!/usr/bin/env node
/**
 * Install/update DailyPlanner for the current user (no root needed).
 *
 * Copies the newest AppImage from release/ to ~/.local/bin/dailyplanner,
 * installs the icon and writes a .desktop launcher so it shows up in the
 * app launcher. Run `npm run install:linux` after `npm run appimage:linux`,
 * or just `npm run update:linux` to do both.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const home = os.homedir();
const root = path.join(__dirname, '..');
const releaseDir = path.join(root, 'release');

const binPath = path.join(home, '.local', 'bin', 'dailyplanner');
const desktopPath = path.join(home, '.local', 'share', 'applications', 'dailyplanner.desktop');
const iconPath = path.join(home, '.local', 'share', 'icons', 'hicolor', '256x256', 'apps', 'dailyplanner.png');

function log(msg) {
  console.log(`[install-linux] ${msg}`);
}

function fail(msg) {
  console.error(`[install-linux] ERROR: ${msg}`);
  process.exit(1);
}

// 1. Find the newest AppImage in release/.
let appImages = [];
try {
  appImages = fs
    .readdirSync(releaseDir)
    .filter((f) => f.endsWith('.AppImage'))
    .map((f) => ({ file: f, mtime: fs.statSync(path.join(releaseDir, f)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime);
} catch (err) {
  fail(`cannot read ${releaseDir}: ${err.message}`);
}

if (appImages.length === 0) {
  fail('no AppImage found in release/. Run `npm run appimage:linux` first.');
}
const latest = path.join(releaseDir, appImages[0].file);
log(`using ${appImages[0].file}`);

// 2. Install the binary atomically (copy to a temp file, then rename).
//    rename() swaps the directory entry without opening the destination for
//    write, so it succeeds even while the current binary is running — this
//    avoids the ETXTBSY "text file is busy" error. The running instance keeps
//    the old inode and the next launch uses the new binary.
fs.mkdirSync(path.dirname(binPath), { recursive: true });
const tmpPath = `${binPath}.tmp-${process.pid}`;
try {
  fs.copyFileSync(latest, tmpPath);
  fs.chmodSync(tmpPath, 0o755);
  fs.renameSync(tmpPath, binPath);
} catch (err) {
  try {
    fs.unlinkSync(tmpPath);
  } catch {
    // Best effort cleanup; the original error is what matters.
  }
  throw err;
}
log(`installed -> ${binPath}`);

// 3. Install the icon (256x256, from build/icon.png).
const sourceIcon = path.join(root, 'build', 'icon.png');
if (fs.existsSync(sourceIcon)) {
  fs.mkdirSync(path.dirname(iconPath), { recursive: true });
  fs.copyFileSync(sourceIcon, iconPath);
  log(`installed icon -> ${iconPath}`);
} else {
  log('build/icon.png missing; skipping icon (launcher will use a generic icon)');
}

// 4. Write the .desktop launcher.
fs.mkdirSync(path.dirname(desktopPath), { recursive: true });
fs.writeFileSync(
  desktopPath,
  [
    '[Desktop Entry]',
    'Name=DailyPlanner',
    'Comment=DailyPlanner is a personal link manager (URL list with HTTP status checks, pinning, reorder and local accounts) that stores all data locally.',
    `Exec=${binPath} %U`,
    'Icon=dailyplanner',
    'Terminal=false',
    'Type=Application',
    'Categories=Utility;',
    'StartupWMClass=DailyPlanner',
    'Keywords=links;bookmarks;url;checker;planner;',
    '',
  ].join('\n'),
);
fs.chmodSync(desktopPath, 0o755);
log(`wrote launcher -> ${desktopPath}`);

// 5. Refresh the desktop/icon caches so launchers pick it up immediately.
for (const cmd of [
  ['update-desktop-database', path.join(home, '.local', 'share', 'applications')],
  ['gtk-update-icon-cache', '-f', '-t', path.join(home, '.local', 'share', 'icons', 'hicolor')],
]) {
  try {
    execFileSync(cmd[0], cmd.slice(1), { stdio: 'ignore' });
  } catch {
    // Best effort; the launcher still works without these.
  }
}

log(`Done. DailyPlanner ${appImages[0].file} is installed.`);
log('Run it from the app launcher or from a terminal with: dailyplanner');
