/* Packages the KaiOS app into a zip for sideloading.
 * Usage: node scripts/package-app.js
 * Output: build/telegram-kaios.zip (app files at the zip root, as WebIDE/OmniSD expect)
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const appDir = path.join(__dirname, '..', 'apps', 'kaios');
const buildDir = path.join(__dirname, '..', 'build');
const outFile = path.join(buildDir, 'telegram-kaios.zip');

fs.mkdirSync(buildDir, { recursive: true });
fs.rmSync(outFile, { force: true });

// serve.js is dev-only; everything else ships.
execFileSync('zip', ['-r', outFile, '.', '-x', 'serve.js'], {
  cwd: appDir,
  stdio: 'inherit'
});

console.log('\nPackaged:', outFile);
console.log('Reminder: set API_BASE_URL in js/config.js to a host your phone can reach before packaging.');
