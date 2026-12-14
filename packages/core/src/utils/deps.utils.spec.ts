// Runtime-agnostic test (see spec.utils.spec.ts): runs under both `bun test` and `node --test`.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { chmod, readFile, writeFile } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import { afterEach, describe, test } from 'node:test';

import { defaultRepoConfig } from '../config/config.js';
import type { ModuleContext } from '../context/context.types.js';
import { PackageManager } from '../context/context.types.js';
import { withTempDir } from '../testing/with-temp-dir.harness.js';
import {
  allowedScriptPackages,
  approveScripts,
  cleanInstall,
  installWithRetry,
  isPropagationLag,
  rebuildScripts,
  selfUpdate,
} from './deps.utils.js';

function ctx(overrides: Partial<ModuleContext> = {}): ModuleContext {
  return {
    cwd: '/nonexistent-bumper-cwd',
    dryRun: true,
    config: defaultRepoConfig(),
    ...overrides,
  } as ModuleContext;
}

/** Swap `process.stdout.write` for a buffer; runtime-agnostic (no bun/jest spy API). */
function captureStdout(): { output: () => string; restore: () => void } {
  const original = process.stdout.write.bind(process.stdout);
  let buffer = '';
  process.stdout.write = ((chunk: unknown) => {
    buffer += String(chunk);
    return true;
  }) as typeof process.stdout.write;
  return {
    output: () => buffer,
    restore: () => {
      process.stdout.write = original;
    },
  };
}

let out: ReturnType<typeof captureStdout>;
afterEach(() => out?.restore());

describe('cleanInstall', () => {
  test('dry-run plans removing node_modules + the lockfile and the install, without touching the fs', async () => {
    out = captureStdout();
    await cleanInstall(ctx({ packageManager: PackageManager.Npm }), ['npm', 'install']);
    assert.ok(out.output().includes('rm -rf node_modules'));
    assert.ok(out.output().includes('package-lock.json'));
    assert.ok(out.output().includes('npm install'));
    // lifecycle scripts are skipped: only the resolved lockfile matters, and prepare/postinstall
    // hooks routinely fail in a bare CI checkout (missing tokens, unbuilt dist)
    assert.ok(out.output().includes('--ignore-scripts'));
    // the second, convergence pass is signposted so the plan doesn't read as a single install
    assert.ok(out.output().includes('twice'));
  });

  test('removes the stale lockfile before reinstalling (real fs, no-op install)', async () => {
    await withTempDir('clean', async dir => {
      const lockfile = join(dir, 'package-lock.json');
      await writeFile(lockfile, '{"lockfileVersion":3}\n');
      // `true` is a real, always-present binary → the install step is a harmless no-op.
      await cleanInstall(ctx({ dryRun: false, cwd: dir, packageManager: PackageManager.Npm }), [
        'true',
      ]);
      assert.equal(existsSync(lockfile), false, 'stale package-lock.json is removed');
    });
  });

  test('runs the install twice so a from-scratch resolve settles the lockfile', async () => {
    await withTempDir('clean-twice', async dir => {
      // an install script that appends one line per invocation; the file's line count is the count.
      const counter = join(dir, 'runs');
      const script = join(dir, 'install.sh');
      await writeFile(script, `#!/bin/sh\necho run >> "${counter}"\n`);
      await chmod(script, 0o755);
      await cleanInstall(ctx({ dryRun: false, cwd: dir, packageManager: PackageManager.Npm }), [
        script,
      ]);
      const runs = (await readFile(counter, 'utf8')).trim().split('\n');
      assert.equal(runs.length, 2, 'install command runs exactly twice');
    });
  });

  test('runScripts drops --ignore-scripts from the install', async () => {
    out = captureStdout();
    const config = { ...defaultRepoConfig(), runScripts: true };
    await cleanInstall(ctx({ packageManager: PackageManager.Bun, config }), ['bun', 'install']);
    assert.ok(out.output().includes('bun install (run twice'));
    assert.equal(out.output().includes('--ignore-scripts'), false);
  });

  test('passes --ignore-scripts to the install unless scripts are opted into', async () => {
    await withTempDir('clean-scripts', async dir => {
      const log = join(dir, 'log');
      // the install records the flags it got, one line per run
      const script = join(dir, 'install.sh');
      await writeFile(script, `#!/bin/sh\necho "$*" >> "${log}"\n`);
      await chmod(script, 0o755);
      const run = async (runScripts: boolean) => {
        const config = { ...defaultRepoConfig(), runScripts };
        await cleanInstall(
          ctx({ dryRun: false, cwd: dir, packageManager: PackageManager.Bun, config }),
          [script]
        );
      };
      await run(false);
      await run(true);
      const lines = (await readFile(log, 'utf8')).split('\n').slice(0, -1);
      assert.deepEqual(lines, ['--ignore-scripts', '--ignore-scripts', '', '']);
    });
  });
});

describe('isPropagationLag', () => {
  test('matches each package manager\'s "published but not served yet" failure', () => {
    assert.equal(isPropagationLag(new Error('Error: ERR_PNPM_NO_MATCHING_VERSION')), true);
    assert.equal(isPropagationLag(new Error('npm error code ETARGET')), true);
    assert.equal(isPropagationLag('error: No version matching "8.70.0" found'), true);
  });

  test('ignores unrelated install failures', () => {
    assert.equal(isPropagationLag(new Error('ERR_PNPM_PEER_DEP_ISSUES')), false);
    assert.equal(isPropagationLag(new Error('npm error code ERESOLVE')), false);
  });

  test('a cooldown refusal is no lag, though bun words it like one', () => {
    const bun =
      'error: No version matching "7.4.13" found for specifier "astro" (blocked by minimum-release-age: 604800 seconds)';
    assert.equal(isPropagationLag(new Error(bun)), false);
  });
});

describe('installWithRetry', () => {
  test('retries while the registry has not served a bumped version yet', async () => {
    await withTempDir('retry', async dir => {
      // fails with pnpm's lag code on the first two runs, succeeds afterwards
      const counter = join(dir, 'runs');
      const script = join(dir, 'install.sh');
      await writeFile(
        script,
        `#!/bin/sh\necho run >> "${counter}"\n` +
          `test "$(wc -l < "${counter}")" -gt 2 && exit 0\n` +
          'echo "Error: ERR_PNPM_NO_MATCHING_VERSION" >&2\nexit 1\n'
      );
      await chmod(script, 0o755);
      out = captureStdout();
      await installWithRetry([script], dir, [0, 0, 0]);
      const runs = (await readFile(counter, 'utf8')).trim().split('\n');
      assert.equal(runs.length, 3, 'install runs again after each lag failure');
      assert.ok(out.output().includes('retrying install'), 'the retry is announced');
    });
  });

  test('fails fast on an unrelated install failure', async () => {
    await withTempDir('no-retry', async dir => {
      const counter = join(dir, 'runs');
      const script = join(dir, 'install.sh');
      await writeFile(
        script,
        `#!/bin/sh\necho run >> "${counter}"\necho "npm error code ERESOLVE" >&2\nexit 1\n`
      );
      await chmod(script, 0o755);
      await assert.rejects(installWithRetry([script], dir, [0]), /ERESOLVE/);
      const runs = (await readFile(counter, 'utf8')).trim().split('\n');
      assert.equal(runs.length, 1, 'no retry for a genuine resolution failure');
    });
  });

  test('gives up once the waits are used up', async () => {
    await withTempDir('retry-exhausted', async dir => {
      const counter = join(dir, 'runs');
      const script = join(dir, 'install.sh');
      await writeFile(
        script,
        `#!/bin/sh\necho run >> "${counter}"\necho "npm error code ETARGET" >&2\nexit 1\n`
      );
      await chmod(script, 0o755);
      out = captureStdout();
      await assert.rejects(installWithRetry([script], dir, [0, 0]), /ETARGET/);
      const runs = (await readFile(counter, 'utf8')).trim().split('\n');
      assert.equal(runs.length, 3, 'the first run plus one per wait');
    });
  });
});

describe('approveScripts', () => {
  test('dry-run plans the command', async () => {
    out = captureStdout();
    await approveScripts(ctx(), ['npm', 'approve-scripts', '--all']);
    assert.ok(out.output().includes('npm approve-scripts --all'));
  });

  test('is a no-op for an empty command (managers without a bulk-approve command, e.g. bun)', async () => {
    out = captureStdout();
    assert.equal(await approveScripts(ctx({ dryRun: false }), []), undefined);
    assert.equal(out.output(), '');
  });

  test('is a no-op for a missing binary (non-fatal)', async () => {
    out = captureStdout();
    assert.equal(
      await approveScripts(ctx({ dryRun: false }), ['this-binary-does-not-exist-xyz', '--all']),
      undefined
    );
    assert.equal(out.output(), '');
  });
});

describe('allowedScriptPackages', () => {
  test('names the approved packages without their version, scoped ones included', () => {
    const allowScripts = { 'pnpm@12.29.0': true, '@scope/native@1.0.0': true, esbuild: true };
    assert.deepEqual(allowedScriptPackages({ allowScripts }), ['pnpm', '@scope/native', 'esbuild']);
  });

  test('leaves out denied packages and lists one approved under several versions once', () => {
    const allowScripts = { 'pnpm@12.25.1': true, 'pnpm@12.29.0': true, 'esbuild@0.27.0': false };
    assert.deepEqual(allowedScriptPackages({ allowScripts }), ['pnpm']);
  });

  test('is empty without approvals or package.json', () => {
    assert.deepEqual(allowedScriptPackages({}), []);
    assert.deepEqual(allowedScriptPackages(null), []);
  });
});

describe('rebuildScripts', () => {
  test('dry-run plans the command', async () => {
    out = captureStdout();
    await rebuildScripts(ctx(), ['npm', 'rebuild', 'pnpm']);
    assert.ok(out.output().includes('npm rebuild pnpm'));
  });

  test('is a no-op when the install ran the scripts already (runScripts)', async () => {
    out = captureStdout();
    const config = { ...defaultRepoConfig(), runScripts: true };
    await rebuildScripts(ctx({ config }), ['pnpm', 'rebuild']);
    assert.equal(out.output(), '');
  });

  test('is a no-op for an empty command (nothing approved)', async () => {
    out = captureStdout();
    assert.equal(await rebuildScripts(ctx({ dryRun: false }), []), undefined);
    assert.equal(out.output(), '');
  });

  test('runs in the repo and swallows a failing rebuild (non-fatal)', async () => {
    await withTempDir('rebuild-fails', async dir => {
      const log = join(dir, 'log');
      // found on PATH like a package manager; records its args, then fails like pnpm with ignored builds
      const bin = join(dir, 'fake-pm-rebuild');
      await writeFile(bin, `#!/bin/sh\necho "$*" >> "${log}"\nexit 1\n`);
      await chmod(bin, 0o755);
      const path = process.env['PATH'];
      process.env['PATH'] = `${dir}${delimiter}${path ?? ''}`;
      try {
        const cmd = ['fake-pm-rebuild', 'rebuild', 'pnpm'];
        assert.equal(await rebuildScripts(ctx({ dryRun: false, cwd: dir }), cmd), undefined);
      } finally {
        process.env['PATH'] = path;
      }
      assert.equal(await readFile(log, 'utf8'), 'rebuild pnpm\n');
    });
  });
});

describe('selfUpdate', () => {
  test('dry-run plans the command', async () => {
    out = captureStdout();
    await selfUpdate(ctx(), ['pnpm', 'self-update']);
    assert.ok(out.output().includes('pnpm self-update'));
  });

  test('is a no-op for a missing binary (non-fatal)', async () => {
    out = captureStdout();
    // real (non-dry) path: unresolvable binary short-circuits before any exec
    assert.equal(
      await selfUpdate(ctx({ dryRun: false }), ['this-binary-does-not-exist-xyz', 'update']),
      undefined
    );
    assert.equal(out.output(), '');
  });

  test('is a no-op for an empty command', async () => {
    assert.equal(await selfUpdate(ctx({ dryRun: false }), []), undefined);
  });
});
