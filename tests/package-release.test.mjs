import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { collectReleaseFiles, packageRelease } from '../scripts/package-release.mjs';

test('collectReleaseFiles includes only runtime whitelist files and excludes dev/docs/agent assets', () => {
  const { version, files } = collectReleaseFiles('.');
  assert.match(version, /^\d+\.\d+\.\d+/);
  assert.equal(files.includes('manifest.json'), true);
  assert.equal(files.includes('background.js'), true);
  assert.equal(files.includes('popup.html'), true);
  assert.equal(files.includes('theme-init.js'), true);
  assert.equal(files.some(f => f.startsWith('icons/')), true);

  for (const rel of files) {
    assert.equal(rel.startsWith('.agents/'), false, `unexpected .agents file: ${rel}`);
    assert.equal(rel.startsWith('docs/'), false, `unexpected docs file: ${rel}`);
    assert.equal(rel.startsWith('tests/'), false, `unexpected tests file: ${rel}`);
    assert.equal(rel.startsWith('scripts/'), false, `unexpected scripts file: ${rel}`);
    assert.equal(rel.startsWith('release/'), false, `unexpected release file: ${rel}`);
    assert.equal(rel.startsWith('outputs/'), false, `unexpected outputs file: ${rel}`);
    assert.equal(rel, rel.replace(/^AGENTS\.md$/, '__FORBIDDEN__'));
  }
});

test('packageRelease writes zip archive and sha256 checksum into isolated output directory', () => {
  const tempOut = fs.mkdtempSync(path.join(os.tmpdir(), 'qingyinxia-release-test-'));
  try {
    const result = packageRelease({ root: '.', outDir: tempOut });
    assert.equal(fs.existsSync(result.zipPath), true);
    assert.equal(fs.existsSync(result.shaPath), true);
    assert.match(result.sha256, /^[a-f0-9]{64}$/);
    const shaContent = fs.readFileSync(result.shaPath, 'utf8');
    assert.equal(shaContent.startsWith(result.sha256), true);
  } finally {
    fs.rmSync(tempOut, { recursive: true, force: true });
  }
});
