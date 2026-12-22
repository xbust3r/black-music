#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const clientDir = path.join(rootDir, 'client');
const clientDistDir = path.join(clientDir, 'dist');
const phpDir = path.join(rootDir, 'php');
const phpPublicDir = path.join(phpDir, 'public');
const phpSrcDir = path.join(phpDir, 'src');
const phpStorageDir = path.join(phpDir, 'storage');
const deployDir = path.join(rootDir, 'deploy-php');

const PRESERVED_PUBLIC_FILES = new Set(['index.php', '.htaccess', '.user.ini']);

function copyRecursive(src, dest, filterFn = () => true) {
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      const srcChild = path.join(src, entry);
      const destChild = path.join(dest, entry);
      if (!filterFn(srcChild, entry)) {
        continue;
      }
      copyRecursive(srcChild, destChild, filterFn);
    }
    return;
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}

console.log('[package-php] 1/4 Building React SPA (client/dist)...');
const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
execFileSync(npmCmd, ['--prefix', 'client', 'run', 'build'], {
  cwd: rootDir,
  stdio: 'inherit',
});

if (!fs.existsSync(path.join(clientDistDir, 'index.html'))) {
  throw new Error('client/dist/index.html was not generated');
}

console.log('[package-php] 2/4 Syncing client/dist -> php/public/ (preserving index.php, .htaccess, .user.ini)...');
for (const entry of fs.readdirSync(phpPublicDir)) {
  if (PRESERVED_PUBLIC_FILES.has(entry)) {
    continue;
  }
  fs.rmSync(path.join(phpPublicDir, entry), { recursive: true, force: true });
}
copyRecursive(clientDistDir, phpPublicDir);

console.log('[package-php] 3/4 Assembling clean deploy-php/ upload bundle...');
fs.rmSync(deployDir, { recursive: true, force: true });
fs.mkdirSync(deployDir, { recursive: true });

// Copy public webroot files (index.php, .htaccess, .user.ini, index.html, assets/, icons)
// Filter out stray OS/log/backup artifacts
copyRecursive(phpPublicDir, deployDir, (_fullPath, name) => {
  return (
    name !== '.DS_Store' &&
    name !== 'error_log' &&
    name !== 'php_errorlog' &&
    !name.endsWith('.bak')
  );
});

// Copy pure PHP 8.5 backend source (including src/.htaccess, zero vendor/ or tests/)
copyRecursive(phpSrcDir, path.join(deployDir, 'src'), (_fullPath, name) => {
  return name !== '.DS_Store' && !name.endsWith('.bak');
});

// Create clean empty storage/ directory with ONLY .htaccess and .gitkeep
// NEVER copy .master.key, *.db*, *.sqlite*, .env, sessions/, or logs/
const deployStorageDir = path.join(deployDir, 'storage');
fs.mkdirSync(deployStorageDir, { recursive: true });
for (const safeFile of ['.htaccess', '.gitkeep']) {
  const srcFile = path.join(phpStorageDir, safeFile);
  if (fs.existsSync(srcFile)) {
    fs.copyFileSync(srcFile, path.join(deployStorageDir, safeFile));
  }
}

console.log('[package-php] 4/4 Verification...');
const forbiddenArtifacts = [
  path.join(deployStorageDir, '.master.key'),
  path.join(deployStorageDir, 'black-music.db'),
  path.join(deployStorageDir, '.env'),
  path.join(deployStorageDir, 'sessions'),
  path.join(deployStorageDir, 'logs'),
  path.join(deployDir, 'tests'),
];
for (const forbidden of forbiddenArtifacts) {
  if (fs.existsSync(forbidden)) {
    throw new Error(`Security check failed: forbidden runtime artifact found in deploy-php: ${forbidden}`);
  }
}

console.log('\n[package-php] Done! Ready-to-upload bundle created at: deploy-php/');
console.log('  - Upload contents of deploy-php/ to your PHP 8.5 public_html/ directory.');
console.log('  - Recommended: move storage/ above public_html/ and set BLACK_MUSIC_STORAGE_DIR.');
console.log('  - IMPORTANT: Set APP_URL=https://your-domain.com in storage/.env BEFORE first login / OAuth setup.');
