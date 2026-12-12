// Builds dist/ragebait-filter.zip for loading or the Web Store (needs `zip` on PATH).
import { execSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
const root = new URL('..', import.meta.url).pathname;
mkdirSync(`${root}dist`, { recursive: true });
rmSync(`${root}dist/ragebait-filter.zip`, { force: true });
execSync('zip -qr dist/ragebait-filter.zip manifest.json icons lib prompts src models -x "*.DS_Store"', { cwd: root, stdio: 'inherit' });
console.log('dist/ragebait-filter.zip');
