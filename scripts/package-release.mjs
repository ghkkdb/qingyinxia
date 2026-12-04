#!/usr/bin/env node

import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const runtimeExtensions = new Set(['.js', '.html', '.css']);
const forbiddenPrefixes = ['.agents/', '.github/', 'docs/', 'scripts/', 'tests/', 'release/', 'outputs/', 'logs/', 'node_modules/'];

function toPosix(relPath) {
  return relPath.split(path.sep).join('/');
}

export function collectReleaseFiles(rootDir = '.') {
  const absRoot = path.resolve(rootDir);
  const manifestPath = path.join(absRoot, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`manifest.json not found in ${absRoot}`);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (!manifest.version || typeof manifest.version !== 'string') {
    throw new Error('manifest.json is missing a valid "version" string.');
  }

  const files = ['manifest.json'];
  for (const entry of fs.readdirSync(absRoot, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    if (entry.name.startsWith('.')) continue;
    if (runtimeExtensions.has(path.extname(entry.name).toLowerCase())) {
      files.push(entry.name);
    }
  }

  const iconsDir = path.join(absRoot, 'icons');
  if (fs.existsSync(iconsDir) && fs.statSync(iconsDir).isDirectory()) {
    for (const entry of fs.readdirSync(iconsDir, { withFileTypes: true })) {
      if (entry.isFile() && !entry.name.startsWith('.')) {
        files.push(`icons/${entry.name}`);
      }
    }
  }

  const normalized = [...new Set(files.map(toPosix))].sort();
  for (const rel of normalized) {
    if (forbiddenPrefixes.some(prefix => rel.startsWith(prefix)) || rel === 'AGENTS.md' || rel.startsWith('.env')) {
      throw new Error(`Forbidden file leaked into release whitelist: ${rel}`);
    }
  }

  return { version: manifest.version, files: normalized };
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

export function packageRelease({ root = '.', outDir, dryRun = false } = {}) {
  const absRoot = path.resolve(root);
  const { version, files } = collectReleaseFiles(absRoot);
  const targetDir = outDir ? path.resolve(outDir) : path.join(absRoot, 'release', `v${version}`);
  const zipName = `qingyinxia-${version}.zip`;
  const zipPath = path.join(targetDir, zipName);
  const shaPath = `${zipPath}.sha256`;

  if (dryRun) {
    return { dryRun: true, version, files, zipPath, shaPath, sha256: null };
  }

  const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'qingyinxia-pkg-'));
  try {
    for (const rel of files) {
      const src = path.join(absRoot, rel);
      const dest = path.join(staging, rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(src, dest);
    }
    fs.mkdirSync(targetDir, { recursive: true });
    if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);

    if (process.platform === 'win32') {
      const psScript = `Compress-Archive -Path (Join-Path $env:PKG_SRC '*') -DestinationPath $env:PKG_DEST -CompressionLevel Optimal -Force`;
      execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], {
        stdio: 'inherit',
        windowsHide: true,
        env: { ...process.env, PKG_SRC: staging, PKG_DEST: zipPath },
      });
    } else {
      execFileSync('zip', ['-rq', zipPath, '.'], { cwd: staging, stdio: 'inherit' });
    }

    const digest = sha256File(zipPath);
    fs.writeFileSync(shaPath, `${digest}  ${zipName}\n`, 'utf8');
    return { dryRun: false, version, files, zipPath, shaPath, sha256: digest };
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

function main() {
  const { values } = parseArgs({
    options: {
      root: { type: 'string', default: '.' },
      out: { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });

  if (values.help) {
    console.log('Usage: node scripts/package-release.mjs [--root <dir>] [--out <dir>] [--dry-run]');
    process.exit(0);
  }

  const result = packageRelease({
    root: values.root,
    outDir: values.out,
    dryRun: values['dry-run'],
  });
  const tag = result.dryRun ? '[DRY-RUN] ' : '';
  console.log(`${tag}Package ready: v${result.version} (${result.files.length} files)`);
  for (const rel of result.files) console.log(`  + ${rel}`);
  if (!result.dryRun) {
    console.log(`Archive: ${result.zipPath}`);
    console.log(`SHA-256: ${result.sha256}`);
  }
}

const isEntrypoint = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isEntrypoint) {
  try {
    main();
  } catch (error) {
    console.error(`[ERROR] ${error.message}`);
    process.exit(1);
  }
}
