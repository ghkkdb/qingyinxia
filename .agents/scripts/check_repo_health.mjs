#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const DEFAULT_CONFIG = {
  maxAgentsLines: 120,
  maxRuleLines: 80,
  maxFileBytes: 24000,
  excludePaths: [
    '.git',
    'node_modules',
    'dist',
    'build',
    'builds',
    'target',
    '.tools',
    'logs',
    '.agents/vendor',
  ],
  forbiddenLinkPrefixes: ['logs/', '.tools/', 'tmp/'],
  versionFiles: [],
};

const TEXT_SCAN_EXTENSIONS = new Set([
  '.md',
  '.json',
  '.yml',
  '.yaml',
  '.toml',
  '.txt',
  '.ini',
  '.cfg',
  '.env',
  '.example',
  '.pem',
  '.key',
  '.p8',
  '.crt',
  '.cer',
  '.conf',
  '.properties',
  '.xml',
  '.tf',
  '.tfvars',
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.tsx',
  '.jsx',
  '.py',
  '.rs',
  '.go',
  '.gd',
  '.tscn',
  '.tres',
  '.java',
  '.kt',
  '.kts',
  '.swift',
  '.dart',
  '.sh',
  '.bash',
  '.zsh',
  '.ps1',
  '.cs',
  '.c',
  '.h',
  '.cpp',
  '.hpp',
  '.rb',
  '.php',
  '.sql',
]);

const PRIVATE_KEY_FILENAMES = new Set(['id_rsa', 'id_ed25519', 'id_ecdsa', 'id_dsa']);
const MAX_KEY_SCAN_BYTES = 2 * 1024 * 1024;
const ENV_EXEMPT = new Set(['.env.example', '.env.sample', '.env.template', '.env.dist']);

const PRIVATE_KEY_RE = new RegExp(
  ['-----BEGIN ', '(?:RSA |EC |DSA |OPENSSH |PGP )?', 'PRIVATE KEY-----'].join(''),
);

function printHelp() {
  console.log(`Usage: node check_repo_health.mjs [options]

Zero-dependency repository health & .agents/ guardrail checker.

Options:
  --root <dir>      Repository root directory (default: ".")
  --config <path>   Path to repo-health JSON config (default: <root>/.agents/repo-health.json if present)
  --strict          Treat warnings as errors (exit code 1)
  --json            Output machine-readable JSON report
  -h, --help        Show this help message
`);
}

function toPosix(p) {
  return p.split(path.sep).join('/');
}

function isExcluded(relPosix, excludePaths) {
  if (!relPosix || relPosix === '.') return false;
  const normalized = relPosix.replace(/\/+$/, '');
  for (const ex of excludePaths) {
    const clean = toPosix(String(ex)).replace(/^\/+|\/+$/g, '');
    if (!clean) continue;
    if (normalized === clean || normalized.startsWith(`${clean}/`)) {
      return true;
    }
  }
  return false;
}

function walkFiles(rootDir, excludePaths) {
  const results = [];
  function visit(currentDir) {
    let entries;
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      const relPosix = toPosix(path.relative(rootDir, fullPath));
      if (isExcluded(relPosix, excludePaths)) continue;
      if (entry.isDirectory()) {
        visit(fullPath);
      } else if (entry.isFile()) {
        results.push({ fullPath, relPosix });
      }
    }
  }
  visit(rootDir);
  return results;
}

function loadConfig(rootDir, explicitConfigPath) {
  const configPath = explicitConfigPath
    ? path.resolve(explicitConfigPath)
    : path.join(rootDir, '.agents', 'repo-health.json');
  if (!fs.existsSync(configPath)) {
    if (explicitConfigPath) {
      throw new Error(`Config file not found: ${configPath}`);
    }
    return { ...DEFAULT_CONFIG };
  }
  const raw = fs.readFileSync(configPath, 'utf8');
  const parsed = JSON.parse(raw);
  return {
    maxAgentsLines: Number.isFinite(parsed.maxAgentsLines) ? parsed.maxAgentsLines : DEFAULT_CONFIG.maxAgentsLines,
    maxRuleLines: Number.isFinite(parsed.maxRuleLines) ? parsed.maxRuleLines : DEFAULT_CONFIG.maxRuleLines,
    maxFileBytes: Number.isFinite(parsed.maxFileBytes) ? parsed.maxFileBytes : DEFAULT_CONFIG.maxFileBytes,
    excludePaths: Array.isArray(parsed.excludePaths) ? parsed.excludePaths : DEFAULT_CONFIG.excludePaths,
    forbiddenLinkPrefixes: Array.isArray(parsed.forbiddenLinkPrefixes)
      ? parsed.forbiddenLinkPrefixes
      : DEFAULT_CONFIG.forbiddenLinkPrefixes,
    versionFiles: Array.isArray(parsed.versionFiles) ? parsed.versionFiles : DEFAULT_CONFIG.versionFiles,
  };
}

function splitFrontmatter(rawText) {
  const match = rawText.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) {
    return { hasFrontmatter: false, frontmatter: '', body: rawText };
  }
  return {
    hasFrontmatter: true,
    frontmatter: match[1],
    body: rawText.slice(match[0].length),
  };
}

function parseSimpleYamlFrontmatter(yamlBlock) {
  const lines = yamlBlock.split(/\r?\n/);
  const result = {};
  let currentKey = null;
  let blockMode = false;
  let blockLines = [];

  const flushBlock = () => {
    if (currentKey && blockMode) {
      result[currentKey] = blockLines.join(' ').trim();
    }
    currentKey = null;
    blockMode = false;
    blockLines = [];
  };

  for (const line of lines) {
    if (blockMode) {
      if (/^\s+/.test(line) || line.trim() === '') {
        blockLines.push(line.trim());
        continue;
      }
      flushBlock();
    }
    const kv = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!kv) continue;
    const key = kv[1];
    const val = kv[2].trim();
    if (val === '>' || val === '>-' || val === '|' || val === '|-') {
      currentKey = key;
      blockMode = true;
      blockLines = [];
    } else {
      result[key] = val.replace(/^["']|["']$/g, '').trim();
    }
  }
  flushBlock();
  return result;
}

/**
 * Strip fenced code blocks and inline code spans while preserving line numbers
 * so diagnostics report accurate 1-based line numbers.
 */
function stripCodeRegions(markdownText) {
  const lines = markdownText.split(/\r?\n/);
  const outLines = [];
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;

  for (const line of lines) {
    const trimmed = line.trimStart();
    if (!inFence) {
      const openMatch = trimmed.match(/^(`{3,}|~{3,})/);
      if (openMatch) {
        inFence = true;
        fenceChar = openMatch[1][0];
        fenceLen = openMatch[1].length;
        outLines.push('');
        continue;
      }
      outLines.push(stripInlineCode(line));
    } else {
      const closeMatch = trimmed.match(/^(`{3,}|~{3,})\s*$/);
      if (closeMatch && closeMatch[1][0] === fenceChar && closeMatch[1].length >= fenceLen) {
        inFence = false;
        fenceChar = '';
        fenceLen = 0;
      }
      outLines.push('');
    }
  }
  return outLines.join('\n');
}

function stripInlineCode(line) {
  let out = '';
  let i = 0;
  while (i < line.length) {
    if (line[i] === '`') {
      let tickLen = 0;
      while (i + tickLen < line.length && line[i + tickLen] === '`') {
        tickLen += 1;
      }
      const closeIdx = line.indexOf('`'.repeat(tickLen), i + tickLen);
      if (closeIdx !== -1) {
        out += ' ';
        i = closeIdx + tickLen;
        continue;
      }
    }
    out += line[i];
    i += 1;
  }
  return out;
}

function extractMarkdownLinks(line) {
  const links = [];
  const re = /!?\[[^\]]*\]\(([^)\r\n]+)\)/g;
  let match;
  while ((match = re.exec(line)) !== null) {
    let target = match[1].trim();
    if (target.startsWith('<') && target.includes('>')) {
      target = target.slice(1, target.indexOf('>')).trim();
    } else {
      const titleMatch = target.match(/^(\S+)\s+(?:"[^"]*"|'[^']*')$/);
      if (titleMatch) {
        target = titleMatch[1];
      }
    }
    links.push(target);
  }
  return links;
}

function isExternalOrAnchorLink(target) {
  if (!target || target.startsWith('#')) return true;
  return /^(?:https?|mailto|tel|data|javascript):/i.test(target);
}

function safeDecode(text) {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

function isLocalEnvFilename(base) {
  return (base === '.env' || base.startsWith('.env.')) && !ENV_EXEMPT.has(base);
}

function globToRegexBody(pat) {
  let re = '';
  let i = 0;
  while (i < pat.length) {
    if (pat.startsWith('/**', i) && i + 3 === pat.length) {
      re += '(?:/.*)?';
      i += 3;
      continue;
    }
    if (pat.startsWith('**/', i)) {
      re += '(?:.+/)?';
      i += 3;
      continue;
    }
    if (pat.startsWith('**', i)) {
      re += '.*';
      i += 2;
      continue;
    }
    const ch = pat[i];
    if (ch === '*') {
      re += '[^/]*';
    } else if (ch === '?') {
      re += '[^/]';
    } else {
      re += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }
    i += 1;
  }
  return re;
}

function compileGitignoreRule(rawLine) {
  let pat = rawLine.replace(/\r$/, '').trim();
  if (!pat || pat.startsWith('#')) return null;

  let negated = false;
  if (pat.startsWith('!')) {
    negated = true;
    pat = pat.slice(1);
  }
  if (!pat) return null;

  let dirOnly = false;
  if (pat.endsWith('/')) {
    dirOnly = true;
    pat = pat.replace(/\/+$/, '');
  }
  if (!pat) return null;

  const anchored = pat.startsWith('/') || pat.includes('/');
  if (pat.startsWith('/')) {
    pat = pat.slice(1);
  }
  if (!pat) return null;

  return {
    negated,
    dirOnly,
    anchored,
    regex: new RegExp(`^${globToRegexBody(pat)}$`),
  };
}

function loadGitignoreRules(rootDir, giDir, cache) {
  if (cache.has(giDir)) {
    return cache.get(giDir);
  }
  const giPath = giDir === '.' ? path.join(rootDir, '.gitignore') : path.join(rootDir, giDir, '.gitignore');
  let rules = [];
  if (fs.existsSync(giPath) && fs.statSync(giPath).isFile()) {
    const lines = fs.readFileSync(giPath, 'utf8').split(/\r?\n/);
    rules = lines.map(compileGitignoreRule).filter(Boolean);
  }
  cache.set(giDir, rules);
  return rules;
}

function isIgnoredByGitignore(rootDir, relPosix, cache) {
  const parentDir = path.posix.dirname(relPosix);
  const ancestorDirs = ['.'];
  if (parentDir !== '.') {
    let curr = '';
    for (const seg of parentDir.split('/')) {
      curr = curr ? `${curr}/${seg}` : seg;
      ancestorDirs.push(curr);
    }
  }

  let ignored = false;
  for (const giDir of ancestorDirs) {
    const rules = loadGitignoreRules(rootDir, giDir, cache);
    if (rules.length === 0) continue;

    const relFromGi = giDir === '.' ? relPosix : relPosix.slice(giDir.length + 1);
    const base = path.posix.basename(relFromGi);
    const relParent = path.posix.dirname(relFromGi);
    const dirSegments = relParent === '.' ? [] : relParent.split('/');
    const dirPrefixes = [];
    let prefix = '';
    for (const seg of dirSegments) {
      prefix = prefix ? `${prefix}/${seg}` : seg;
      dirPrefixes.push(prefix);
    }

    for (const rule of rules) {
      let matched = false;
      if (rule.dirOnly) {
        matched = rule.anchored
          ? dirPrefixes.some((p) => rule.regex.test(p))
          : dirSegments.some((s) => rule.regex.test(s));
      } else {
        matched = rule.anchored ? rule.regex.test(relFromGi) : rule.regex.test(base);
      }
      if (matched) {
        ignored = !rule.negated;
      }
    }
  }

  return ignored;
}

export function runRepoHealthCheck({ root = '.', config: explicitConfigPath, strict = false } = {}) {
  const rootDir = path.resolve(root);
  if (!fs.existsSync(rootDir) || !fs.statSync(rootDir).isDirectory()) {
    throw new Error(`Root directory does not exist: ${rootDir}`);
  }

  const config = loadConfig(rootDir, explicitConfigPath);
  const errors = [];
  const warnings = [];
  const files = walkFiles(rootDir, config.excludePaths);

  const addError = (code, file, line, message) => {
    errors.push({ code, file, line, message });
  };
  const addWarning = (code, file, line, message) => {
    warnings.push({ code, file, line, message });
  };

  // 1. Context budget: AGENTS.md & .agents/rules/*.md
  const agentsPath = path.join(rootDir, 'AGENTS.md');
  if (fs.existsSync(agentsPath)) {
    const raw = fs.readFileSync(agentsPath, 'utf8');
    const lineCount = raw.split(/\r?\n/).length;
    const byteCount = Buffer.byteLength(raw, 'utf8');
    if (byteCount > config.maxFileBytes) {
      addError(
        'CONTEXT_BYTES_EXCEEDED',
        'AGENTS.md',
        null,
        `AGENTS.md exceeds ${config.maxFileBytes} bytes (${byteCount} bytes).`,
      );
    }
    if (lineCount > config.maxAgentsLines) {
      addWarning(
        'AGENTS_LINE_BUDGET',
        'AGENTS.md',
        null,
        `AGENTS.md has ${lineCount} lines (recommended <= ${config.maxAgentsLines}).`,
      );
    }
  }

  const ruleFiles = files.filter((f) => f.relPosix.startsWith('.agents/rules/') && f.relPosix.endsWith('.md'));
  for (const rf of ruleFiles) {
    const raw = fs.readFileSync(rf.fullPath, 'utf8');
    const lineCount = raw.split(/\r?\n/).length;
    const byteCount = Buffer.byteLength(raw, 'utf8');
    if (byteCount > config.maxFileBytes) {
      addError(
        'CONTEXT_BYTES_EXCEEDED',
        rf.relPosix,
        null,
        `${rf.relPosix} exceeds ${config.maxFileBytes} bytes (${byteCount} bytes).`,
      );
    }
    if (lineCount > config.maxRuleLines) {
      addWarning(
        'RULE_LINE_BUDGET',
        rf.relPosix,
        null,
        `${rf.relPosix} has ${lineCount} lines (recommended <= ${config.maxRuleLines}).`,
      );
    }
  }

  // 2 & 3. Markdown link integrity & machine-absolute path leak check
  const mdFiles = files.filter((f) => f.relPosix.endsWith('.md'));
  const winAbsRe = /(?<![A-Za-z0-9_])[A-Za-z]:[\\/][^\s)>\]"']*/g;
  const macHomeRe = /(?<![A-Za-z0-9_])\/Users\/[A-Za-z0-9._-]+/g;
  const linuxHomeRe = /(?<![A-Za-z0-9_])\/home\/[A-Za-z0-9._-]+/g;

  for (const mf of mdFiles) {
    const raw = fs.readFileSync(mf.fullPath, 'utf8');
    const stripped = stripCodeRegions(raw);
    const lines = stripped.split('\n');
    const mdDir = path.dirname(mf.fullPath);

    for (let idx = 0; idx < lines.length; idx += 1) {
      const line = lines[idx];
      const lineNum = idx + 1;

      for (const rawTarget of extractMarkdownLinks(line)) {
        if (/^file:\/\//i.test(rawTarget)) {
          addError('FILE_URI_LINK', mf.relPosix, lineNum, `Disallowed file:// URI in link: ${rawTarget}`);
          continue;
        }
        if (isExternalOrAnchorLink(rawTarget)) continue;

        const cleanTarget = safeDecode(rawTarget.split('#')[0].split('?')[0]).trim();
        if (!cleanTarget) continue;

        const normalizedRaw = cleanTarget.replace(/\\/g, '/').replace(/^\.\//, '');
        const resolved = cleanTarget.startsWith('/')
          ? path.resolve(rootDir, cleanTarget.slice(1))
          : path.resolve(mdDir, cleanTarget);
        const relToRoot = toPosix(path.relative(rootDir, resolved));

        if (relToRoot === '..' || relToRoot.startsWith('../')) {
          addError('LINK_ESCAPES_ROOT', mf.relPosix, lineNum, `Link escapes repository root: ${rawTarget}`);
          continue;
        }

        const hitsForbidden = config.forbiddenLinkPrefixes.some((prefix) => {
          const cleanPrefix = toPosix(String(prefix)).replace(/^\/+/, '');
          return normalizedRaw.startsWith(cleanPrefix) || relToRoot.startsWith(cleanPrefix);
        });
        if (hitsForbidden) {
          addError('FORBIDDEN_LINK_TARGET', mf.relPosix, lineNum, `Link points to ignored/temporary path: ${rawTarget}`);
          continue;
        }

        if (!fs.existsSync(resolved)) {
          addError('BROKEN_LINK', mf.relPosix, lineNum, `Broken local link "${rawTarget}" (resolved: ${relToRoot})`);
        }
      }

      if (winAbsRe.test(line) || macHomeRe.test(line) || linuxHomeRe.test(line)) {
        addError('MACHINE_ABSOLUTE_PATH', mf.relPosix, lineNum, 'Machine-specific absolute path detected in prose.');
      }
      winAbsRe.lastIndex = 0;
      macHomeRe.lastIndex = 0;
      linuxHomeRe.lastIndex = 0;
    }
  }

  // 4. Secret & .env contract check + private key header scan
  const localEnvFiles = files.filter((f) => isLocalEnvFilename(path.basename(f.relPosix)));
  const envByDir = new Map();
  for (const f of localEnvFiles) {
    const dirPosix = path.posix.dirname(f.relPosix);
    if (!envByDir.has(dirPosix)) {
      envByDir.set(dirPosix, []);
    }
    envByDir.get(dirPosix).push(f);
  }

  const hasRootEnvExample = fs.existsSync(path.join(rootDir, '.env.example'));
  for (const [dirPosix, dirFiles] of envByDir.entries()) {
    const fileList = dirFiles.map((f) => f.relPosix).join(', ');
    if (dirPosix === '.') {
      if (!hasRootEnvExample) {
        addWarning(
          'MISSING_ENV_EXAMPLE',
          '.env.example',
          null,
          `Local env file(s) detected (${fileList}) without a .env.example contract.`,
        );
      }
    } else {
      const localExampleRel = `${dirPosix}/.env.example`;
      const hasLocalExample = fs.existsSync(path.join(rootDir, dirPosix, '.env.example'));
      if (!hasLocalExample && !hasRootEnvExample) {
        addWarning(
          'MISSING_ENV_EXAMPLE',
          localExampleRel,
          null,
          `Local env file(s) detected (${fileList}) without a ${localExampleRel} or root .env.example contract.`,
        );
      }
    }
  }

  const gitignoreCache = new Map();
  const unprotectedEnvFiles = localEnvFiles.filter(
    (f) => !isIgnoredByGitignore(rootDir, f.relPosix, gitignoreCache),
  );
  if (unprotectedEnvFiles.length > 0) {
    addError(
      'ENV_NOT_GITIGNORED',
      '.gitignore',
      null,
      `Local env file(s) not ignored by .gitignore: ${unprotectedEnvFiles.map((f) => f.relPosix).join(', ')}.`,
    );
  }

  for (const f of files) {
    const ext = path.extname(f.relPosix).toLowerCase();
    const base = path.basename(f.relPosix);
    if (!TEXT_SCAN_EXTENSIONS.has(ext) && !PRIVATE_KEY_FILENAMES.has(base) && !base.startsWith('.env')) {
      continue;
    }
    if (isLocalEnvFilename(base) && isIgnoredByGitignore(rootDir, f.relPosix, gitignoreCache)) {
      continue;
    }
    try {
      if (fs.statSync(f.fullPath).size > MAX_KEY_SCAN_BYTES) continue;
    } catch {
      continue;
    }
    const raw = fs.readFileSync(f.fullPath, 'utf8');
    if (PRIVATE_KEY_RE.test(raw)) {
      addError('PRIVATE_KEY_HEADER', f.relPosix, null, 'Private key material header detected in repository file.');
    }
  }

  // 5. Skill frontmatter integrity check (.agents/skills/* and skills/*)
  const skillRoots = ['.agents/skills', 'skills'];
  for (const sr of skillRoots) {
    const absSr = path.join(rootDir, sr);
    if (!fs.existsSync(absSr) || !fs.statSync(absSr).isDirectory()) continue;
    const dirs = fs.readdirSync(absSr, { withFileTypes: true });
    for (const d of dirs) {
      if (!d.isDirectory() || d.name.startsWith('.')) continue;
      const relSkillDir = `${sr}/${d.name}`;
      if (isExcluded(relSkillDir, config.excludePaths)) continue;
      const skillMdRel = `${relSkillDir}/SKILL.md`;
      const skillMdAbs = path.join(absSr, d.name, 'SKILL.md');
      if (!fs.existsSync(skillMdAbs)) {
        addError('MISSING_SKILL_MD', relSkillDir, null, `Skill directory "${relSkillDir}" is missing SKILL.md.`);
        continue;
      }
      const raw = fs.readFileSync(skillMdAbs, 'utf8');
      const { hasFrontmatter, frontmatter } = splitFrontmatter(raw);
      if (!hasFrontmatter) {
        addError('INVALID_SKILL_FRONTMATTER', skillMdRel, 1, 'SKILL.md must begin with YAML frontmatter (---).');
        continue;
      }
      const meta = parseSimpleYamlFrontmatter(frontmatter);
      if (!meta.name) {
        addError('MISSING_SKILL_NAME', skillMdRel, 1, 'SKILL.md frontmatter requires a non-empty "name" field.');
      }
      if (!meta.description) {
        addError('MISSING_SKILL_DESCRIPTION', skillMdRel, 1, 'SKILL.md frontmatter requires a non-empty "description" field.');
      }
    }
  }

  // 6. Anti-rule-rot check in rules & top-level skills
  const rotTargets = files.filter(
    (f) =>
      (f.relPosix.startsWith('.agents/rules/') && f.relPosix.endsWith('.md')) ||
      /^(?:\.agents\/)?skills\/[^/]+\/SKILL\.md$/.test(f.relPosix),
  );
  const lineSnapshotRe = /(?:超过|大于|已达|突破)\s*\d[\d,]*\s*行|(?:over|exceeds?|more\s+than)\s+\d[\d,]*\s+lines/i;
  const versionSnapshotRe = /(?<![A-Za-z0-9_])v\d+\.\d+\.\d+(?:-[A-Za-z0-9.]+)?(?![A-Za-z0-9_])/;

  for (const rt of rotTargets) {
    const raw = fs.readFileSync(rt.fullPath, 'utf8');
    const { hasFrontmatter, frontmatter, body } = splitFrontmatter(raw);
    const frontmatterLineCount = hasFrontmatter ? frontmatter.split(/\r?\n/).length + 2 : 0;
    const strippedBody = stripCodeRegions(body);
    const bodyLines = strippedBody.split('\n');
    for (let idx = 0; idx < bodyLines.length; idx += 1) {
      const line = bodyLines[idx];
      const lineNum = frontmatterLineCount + idx + 1;
      if (lineSnapshotRe.test(line)) {
        addWarning(
          'RULE_ROT_LINE_SNAPSHOT',
          rt.relPosix,
          lineNum,
          'Avoid hardcoding volatile line-count snapshots in rules/skills; rely on structural boundaries or scripts.',
        );
      }
      if (versionSnapshotRe.test(line)) {
        addWarning(
          'RULE_ROT_VERSION_SNAPSHOT',
          rt.relPosix,
          lineNum,
          'Avoid hardcoding volatile version numbers (vX.Y.Z) in rules/skills.',
        );
      }
    }
  }

  // 7. Optional multi-file version sync
  if (config.versionFiles.length >= 2) {
    const extracted = [];
    for (const vf of config.versionFiles) {
      if (!vf || !vf.path || !vf.regex) {
        addError('INVALID_VERSION_CONFIG', '.agents/repo-health.json', null, 'versionFiles entries require "path" and "regex".');
        continue;
      }
      const absVf = path.join(rootDir, vf.path);
      if (!fs.existsSync(absVf)) {
        addError('VERSION_FILE_MISSING', vf.path, null, `Configured version file not found: ${vf.path}`);
        continue;
      }
      const content = fs.readFileSync(absVf, 'utf8');
      const match = content.match(new RegExp(vf.regex, 'm'));
      if (!match || !match[1]) {
        addError('VERSION_PATTERN_NO_MATCH', vf.path, null, `Regex "${vf.regex}" did not match capture group 1.`);
        continue;
      }
      extracted.push({ path: vf.path, version: match[1] });
    }
    if (extracted.length >= 2) {
      const uniqueVersions = new Set(extracted.map((e) => e.version));
      if (uniqueVersions.size > 1) {
        const detail = extracted.map((e) => `${e.path}=${e.version}`).join(', ');
        addError('VERSION_MISMATCH', '.agents/repo-health.json', null, `Version mismatch across files: ${detail}`);
      }
    }
  }

  const ok = errors.length === 0 && (!strict || warnings.length === 0);
  return {
    ok,
    root: rootDir,
    strict,
    stats: {
      scannedFiles: files.length,
      markdownFiles: mdFiles.length,
      errorCount: errors.length,
      warningCount: warnings.length,
    },
    errors,
    warnings,
  };
}

function formatTextReport(report) {
  const lines = [];
  lines.push(`Repo Health Check: ${report.root}`);
  lines.push(
    `Scanned ${report.stats.scannedFiles} files (${report.stats.markdownFiles} Markdown) -> ${report.stats.errorCount} error(s), ${report.stats.warningCount} warning(s)${report.strict ? ' [strict]' : ''}`,
  );
  for (const err of report.errors) {
    const loc = err.line ? `${err.file}:${err.line}` : err.file;
    lines.push(`  [ERROR] ${err.code} (${loc}): ${err.message}`);
  }
  for (const warn of report.warnings) {
    const loc = warn.line ? `${warn.file}:${warn.line}` : warn.file;
    lines.push(`  [WARN]  ${warn.code} (${loc}): ${warn.message}`);
  }
  lines.push(report.ok ? 'REPO_HEALTH_OK' : 'REPO_HEALTH_FAILED');
  return lines.join('\n');
}

function main() {
  const { values } = parseArgs({
    options: {
      root: { type: 'string', default: '.' },
      config: { type: 'string' },
      strict: { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });

  if (values.help) {
    printHelp();
    process.exit(0);
  }

  try {
    const report = runRepoHealthCheck({
      root: values.root,
      config: values.config,
      strict: values.strict,
    });
    if (values.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(formatTextReport(report));
    }
    process.exit(report.ok ? 0 : 1);
  } catch (err) {
    if (values.json) {
      console.log(JSON.stringify({ ok: false, error: err.message }, null, 2));
    } else {
      console.error(`[ERROR] ${err.message}`);
    }
    process.exit(1);
  }
}

const isEntrypoint = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isEntrypoint) {
  main();
}
