import { mkdirSync, existsSync, statSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

const root = resolve(import.meta.dirname, '..');
const distDir = resolve(root, 'dist');
const releaseDir = resolve(root, 'release');
const zipPath = resolve(releaseDir, 'labelqa-v0.1.0.zip');

if (!existsSync(distDir)) {
  console.error('dist/ does not exist. Run npm run build first.');
  process.exit(1);
}

mkdirSync(releaseDir, { recursive: true });
rmSync(zipPath, { force: true });

execFileSync('zip', ['-r', '-9', zipPath, '.'], { cwd: distDir, stdio: 'inherit' });
const size = statSync(zipPath).size;
console.log(`Packaged ${zipPath} (${(size / 1024).toFixed(2)} KB)`);
