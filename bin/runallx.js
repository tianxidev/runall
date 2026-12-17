#!/usr/bin/env node

import { readFileSync } from 'fs';
import path from 'path';
import process from 'process';
import { TaskRunner } from '../src/runner.js';
import { TuiApp } from '../src/tui.js';
import { detectLocale, getMessages, normalizeLocale } from '../src/i18n.js';

function readVersion() {
  try {
    const pkgUrl = new URL('../package.json', import.meta.url);
    const data = JSON.parse(readFileSync(pkgUrl, 'utf-8'));
    return data.version || '0.0.0';
  } catch {
    return '0.0.0';
  }
}

function parseArgs(argv) {
  const options = {
    help: false,
    version: false,
    plain: false,
    forceTui: false,
    autoRestart: false,
    lang: null,
  };
  const positional = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      options.help = true;
    } else if (arg === '-v' || arg === '--version') {
      options.version = true;
    } else if (arg === '--plain' || arg === '--no-tui') {
      options.plain = true;
    } else if (arg === '--tui') {
      options.forceTui = true;
    } else if (arg === '--restart' || arg === '--auto-restart') {
      options.autoRestart = true;
    } else if (arg === '--lang' || arg.startsWith('--lang=')) {
      const rawLang = arg === '--lang' ? argv[++i] : arg.slice('--lang='.length);
      if (!rawLang || rawLang.startsWith('-')) {
        console.error('runallx: --lang requires a value (zh or en)');
        process.exit(1);
      }
      const normalized = normalizeLocale(rawLang);
      if (!normalized) {
        console.error(`runallx: unsupported language "${rawLang}" (expected zh or en)`);
        process.exit(1);
      }
      options.lang = normalized;
    } else if (arg.startsWith('-')) {
      console.error(`runallx: unknown option "${arg}"`);
      process.exit(1);
    } else {
      positional.push(arg);
    }
  }

  return { options, positional };
}

const { options, positional } = parseArgs(process.argv.slice(2));
const locale = options.lang || detectLocale();

if (options.version) {
  console.log(readVersion());
  process.exit(0);
}

if (options.help) {
  console.log(getMessages(locale).cliHelp);
  process.exit(0);
}

if (positional.length < 2) {
  console.error('Usage: runallx [options] <npm|yarn|pnpm> <script1> [script2 ...]');
  process.exit(1);
}

const pm = positional[0];
const rawScripts = positional.slice(1);

if (!['yarn', 'npm', 'pnpm'].includes(pm)) {
  console.error(`runallx: unsupported package manager "${pm}"`);
  process.exit(1);
}

const pkgPath = path.resolve(process.cwd(), 'package.json');
let pkg;
try {
  pkg = JSON.parse(readFileSync(pkgPath, 'utf-8'));
} catch {
  console.error('runallx: cannot find package.json in current directory');
  process.exit(1);
}

const scripts = pkg.scripts || {};
const seen = new Set();
const scriptNames = [];

for (const name of rawScripts) {
  if (!Object.prototype.hasOwnProperty.call(scripts, name)) {
    console.error(`runallx: script "${name}" not found in package.json`);
    process.exit(1);
  }
  if (!seen.has(name)) {
    seen.add(name);
    scriptNames.push(name);
  }
}

const useTui =
  !options.plain && (options.forceTui || Boolean(process.stdout.isTTY && process.stdin.isTTY));

const runner = new TaskRunner({
  pm,
  scriptNames,
  autoRestart: options.autoRestart,
  color: true,
});

if (useTui) {
  const tui = new TuiApp(runner, { locale });
  tui.start();
  runner.startAll();
} else {
  console.log(`runallx: using package manager "${pm}"`);
  console.log(`runallx: starting ${scriptNames.join(', ')}`);

  runner.on('log', (_index, entry) => {
    const line = `[${entry.taskName}] ${entry.text}`;
    if (entry.stream === 'stderr') {
      console.error(line);
    } else {
      console.log(line);
    }
  });

  const handleStop = () => {
    console.log('\nrunallx: stopping all processes...');
    runner.shutdown().then(() => process.exit(0));
  };

  process.on('SIGINT', handleStop);
  process.on('SIGTERM', handleStop);

  runner.startAll();
}
