// Runtime-agnostic test (see detection.spec.ts): runs under both `bun test` and `node --test`.
// Drives the tauri feature against a tmp tauri app with cargo and the crates.io index stubbed, so
// no network or Rust toolchain is needed.
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';

import { CARGO_CONFLICT } from '../../../testing/cargo-conflict.fixture.js';
import { contextFor } from '../../../testing/module-context.factory.js';
import { withTempDir } from '../../../testing/with-temp-dir.harness.js';
import type { ExecOptions, ExecResult } from '../../../utils/exec.utils.js';
import { NO_RELEASE_AGE } from '../../../utils/release-age.utils.js';
import { fittingVersions, tauriFeature, updateTauri } from './tauri.feature.js';

// keep the user's own `$CARGO_HOME/config.toml` out of the gate under test
process.env['CARGO_HOME'] = join(tmpdir(), 'bumper-spec-no-cargo-home');

// verbatim from cargo 1.100 under `registry.global-min-publish-age` (the crate renamed)
const TOO_NEW = [
  'error: failed to select a version for the requirement `tauri-plugin-http = "^2"`',
  '  version 2.9.0 is too new (published 2 days ago, minimum age 7 days)',
  'location searched: crates.io index',
  'help: to use too-new packages anyways, re-resolve with `CARGO_RESOLVER_INCOMPATIBLE_PUBLISH_AGE=allow`',
].join('\n');

// verbatim from cargo 1.100, `--precise` below the manifest's requirement (paths shortened)
const UNMET = [
  'error: failed to select a version for the requirement `tauri-plugin-http = "^2.8"`',
  "candidate versions found which didn't match: 2.7.1",
  'location searched: crates.io index',
  'required by package `app v0.1.0 (/tmp/app)`',
].join('\n');

const REGISTRY = 'registry+https://github.com/rust-lang/crates.io-index';

const PACKAGE = {
  dependencies: {
    '@tauri-apps/api': '2.12.5',
    '@tauri-apps/plugin-http': '2.9.0',
    '@tauri-apps/plugin-fs': '^2.7.1',
    '@tauri-apps/plugin-store': '3.0.0',
    '@tauri-apps/plugin-os': '>=2.3 <3',
    '@tauri-apps/plugin-log': '2.10.2',
  },
};

const LOCKED: [string, string][] = [
  ['tauri', '2.12.1'],
  ['tauri-plugin-http', '2.6.0'],
  ['tauri-plugin-fs', '2.7.1'],
  ['tauri-plugin-store', '2.5.1'],
  ['tauri-plugin-os', '2.3.2'],
  ['tauri-plugin-dialog', '2.7.1'],
  ['tauri-plugin-log', '2.10.2'],
];

const PUBLISHED: Record<string, string[]> = {
  tauri: ['2.11.0', '2.12.0', '2.12.1', '2.12.7', '2.13.0', '2.13.1-rc.1'],
  'tauri-plugin-http': ['2.5.1', '2.6.0', '2.7.1', '2.8.3', '2.9.0', '3.0.0-alpha.3'],
  'tauri-plugin-log': ['2.10.0', '2.10.2'],
};

/** A tmp tauri app: a package.json and its `src-tauri` crate. */
function withTauriApp(
  fn: (dir: string, crateDir: string) => Promise<void>,
  locked = LOCKED,
  pkg: object = PACKAGE
): Promise<void> {
  return withTempDir('tauri', async dir => {
    const crateDir = join(dir, 'src-tauri');
    await mkdir(crateDir);
    await writeFile(join(dir, 'package.json'), JSON.stringify(pkg));
    await writeFile(join(crateDir, 'Cargo.toml'), '[package]\nname = "app"\n');
    const blocks = [
      '[[package]]\nname = "app"\nversion = "0.1.0"\n',
      ...locked.map(
        ([name, version]) =>
          `[[package]]\nname = "${name}"\nversion = "${version}"\nsource = "${REGISTRY}"\n`
      ),
    ];
    await writeFile(join(crateDir, 'Cargo.lock'), `version = 4\n\n${blocks.join('\n')}`);
    await fn(dir, crateDir);
  });
}

/** The lock fixture with the shared plugin crate locked as well. */
const WITH_PLUGIN_CRATE: [string, string][] = [...LOCKED, ['tauri-plugin', '2.7.4']];

/** Fails a crate's update with a resolver conflict unless the shared plugin crate is unlocked. */
const conflictsAlone = (crate: string) => (cmd: string) =>
  cmd.includes(`-p ${crate}@`) && !cmd.includes('-p tauri-plugin@') ? CARGO_CONFLICT : undefined;

/** The lock fixture with some crates locked elsewhere. */
const lockedWith = (moved: Record<string, string>) =>
  LOCKED.map(([name, version]): [string, string] => [name, moved[name] ?? version]);

interface StubOptions {
  published?: Record<string, string[]>;
  /** The cargo error for an update command, if it fails. */
  fail?: (cmd: string) => string | undefined;
  /** The crates a succeeding update command moves in the lock, and where to. */
  moves?: (cmd: string) => Record<string, string> | undefined;
}

/** Move locked crates in a lockfile, as `cargo update` would: `name` moves its first locked
 * version, `name@version` that one exactly. */
async function moveLocked(crateDir: string, moved: Record<string, string>): Promise<void> {
  const file = join(crateDir, 'Cargo.lock');
  const lock = Object.entries(moved).reduce(
    (text, [key, version]) => {
      const [name, from] = key.split('@');
      const locked = from === undefined ? '[^"]+' : from.replaceAll('.', '\\.');
      return text.replace(
        new RegExp(`(name = "${name}"\\nversion = )"${locked}"`),
        `$1"${version}"`
      );
    },
    await readFile(file, 'utf8')
  );
  await writeFile(file, lock);
}

/** A crate's locked version in a lockfile. */
async function lockedIn(crateDir: string, name: string): Promise<string | undefined> {
  const lock = await readFile(join(crateDir, 'Cargo.lock'), 'utf8');
  return new RegExp(`name = "${name}"\\nversion = "([^"]+)"`).exec(lock)?.[1];
}

/** Stubbed cargo + index, recording the cargo calls. */
function stubDeps(options: StubOptions = {}) {
  const calls: { cmd: string[]; opts: ExecOptions | undefined }[] = [];
  const run = async (cmd: string[], opts?: ExecOptions): Promise<ExecResult> => {
    calls.push({ cmd, opts });
    if (cmd[1] === '--version') {
      return { exitCode: 0, stdout: 'cargo 1.100.0\n', stderr: '' };
    }
    const failure = options.fail?.(cmd.join(' '));
    if (failure !== undefined) {
      throw new Error(`\`${cmd.join(' ')}\` failed (exit 101)\n${failure}`);
    }
    const moved = options.moves?.(cmd.join(' '));
    if (moved !== undefined && opts?.cwd !== undefined) {
      await moveLocked(opts.cwd, moved);
    }
    return { exitCode: 0, stdout: '', stderr: '' };
  };
  const versionsOf = async (crate: string) => (options.published ?? PUBLISHED)[crate] ?? [];
  return { deps: { run, versionsOf }, calls };
}

/** The `cargo update` calls, optionally only those of one crate. */
const updates = (calls: { cmd: string[] }[], crate = '') =>
  calls
    .filter(call => call.cmd[1] === 'update' && (call.cmd[3] ?? '').startsWith(crate))
    .map(call => call.cmd.join(' '));

/** Run with stdout captured, returning what was written. */
async function captured(fn: () => Promise<void>): Promise<string> {
  const original = process.stdout.write.bind(process.stdout);
  let output = '';
  process.stdout.write = ((chunk: unknown) => {
    output += String(chunk);
    return true;
  }) as typeof process.stdout.write;
  try {
    await fn();
  } finally {
    process.stdout.write = original;
  }
  return output;
}

describe('fittingVersions', () => {
  test('a plugin crate up to its package, the core crate within its minor, best first', () => {
    const plugin = { pkg: 'p', version: '2.9.0', crate: 'c', match: 'version' } as const;
    assert.deepEqual(
      fittingVersions(['2.6.0', '2.9.0', '2.9.1', '3.0.0-alpha.3', '1.9.9'], plugin),
      ['2.9.0', '2.6.0']
    );
    const core = { pkg: 'p', version: '2.12.5', crate: 'c', match: 'minor' } as const;
    assert.deepEqual(fittingVersions(PUBLISHED['tauri'] ?? [], core), [
      '2.12.7',
      '2.12.1',
      '2.12.0',
    ]);
  });
});

describe('tauri feature', () => {
  test('locks plugin crates to their package, the core crate to the newest of its minor', async () => {
    await withTauriApp(async (dir, crateDir) => {
      const ctx = { ...contextFor(dir), releaseAge: { ...NO_RELEASE_AGE, seconds: 86400 } };
      const { deps, calls } = stubDeps();
      await updateTauri(ctx, deps);
      // fs is a range, store a major apart, os a range, dialog has no package
      assert.deepEqual(updates(calls), [
        'cargo update -p tauri@2.12.1 --precise 2.12.7',
        'cargo update -p tauri-plugin-http@2.6.0 --precise 2.9.0',
      ]);
      const update = calls.find(call => call.cmd[1] === 'update');
      assert.equal(update?.opts?.cwd, crateDir);
      assert.deepEqual(update?.opts?.env, {
        CARGO_TERM_COLOR: 'never',
        CARGO_TERM_QUIET: 'false',
        CARGO_REGISTRY_GLOBAL_MIN_PUBLISH_AGE: '86400 seconds',
      });
    });
  });

  test('takes the newest crate below a version only published for JavaScript', async () => {
    await withTauriApp(async dir => {
      const { deps, calls } = stubDeps({
        published: { ...PUBLISHED, 'tauri-plugin-http': ['2.6.0', '2.8.3'] },
      });
      await updateTauri(contextFor(dir), deps);
      assert.deepEqual(updates(calls, 'tauri-plugin-http'), [
        'cargo update -p tauri-plugin-http@2.6.0 --precise 2.8.3',
      ]);
    });
  });

  test('moves a crate ahead of its package back down', async () => {
    await withTauriApp(
      async dir => {
        const { deps, calls } = stubDeps();
        await updateTauri(contextFor(dir), deps);
        assert.deepEqual(updates(calls), [
          'cargo update -p tauri@2.13.0 --precise 2.12.7',
          'cargo update -p tauri-plugin-http@2.9.1 --precise 2.9.0',
        ]);
      },
      lockedWith({ tauri: '2.13.0', 'tauri-plugin-http': '2.9.1' })
    );
  });

  test('leaves a core crate already on the newest of its minor alone', async () => {
    await withTauriApp(
      async dir => {
        const { deps, calls } = stubDeps();
        await updateTauri(contextFor(dir), deps);
        assert.deepEqual(updates(calls, 'tauri@'), []);
      },
      lockedWith({ tauri: '2.12.7' })
    );
  });

  test('a version younger than the cooldown gives way to the next older one', async () => {
    await withTauriApp(
      async dir => {
        const { deps, calls } = stubDeps({
          fail: cmd => (cmd.endsWith('--precise 2.12.7') ? TOO_NEW : undefined),
        });
        await updateTauri(contextFor(dir), deps);
        assert.deepEqual(updates(calls, 'tauri@'), [
          'cargo update -p tauri@2.13.0 --precise 2.12.7',
          'cargo update -p tauri@2.13.0 --precise 2.12.1',
        ]);
      },
      lockedWith({ tauri: '2.13.0' })
    );
  });

  test('keeps the lock when every newer fitting version is too young', async () => {
    await withTauriApp(async dir => {
      const { deps, calls } = stubDeps({ fail: () => TOO_NEW });
      const output = await captured(() => updateTauri(contextFor(dir), deps));
      // never below the current lock: 2.9.0, 2.8.3 and 2.7.1 are tried, 2.6.0 is the lock
      assert.equal(updates(calls, 'tauri-plugin-http').length, 3);
      assert.match(
        output,
        /tauri-plugin-http fitting @tauri-apps\/plugin-http 2\.9\.0 is younger than the release age, kept 2\.6\.0/
      );
    });
  });

  test('names a crate other than the candidate cargo refused as too young', async () => {
    await withTauriApp(async dir => {
      const { deps } = stubDeps({
        fail: cmd =>
          cmd.includes('tauri-plugin-http')
            ? TOO_NEW.replace('tauri-plugin-http', 'serde')
            : undefined,
      });
      const output = await captured(() => updateTauri(contextFor(dir), deps));
      assert.match(
        output,
        /tauri-plugin-http fitting @tauri-apps\/plugin-http 2\.9\.0 is younger than the release age \(cargo refused serde\), kept 2\.6\.0/
      );
    });
  });

  test("a version below the manifest's requirement keeps the lock, other failures surface", async () => {
    await withTauriApp(async dir => {
      const held = stubDeps({
        fail: cmd => (cmd.includes('tauri-plugin-http') ? UNMET : undefined),
      });
      const output = await captured(() => updateTauri(contextFor(dir), held.deps));
      assert.equal(updates(held.calls, 'tauri-plugin-http').length, 1);
      assert.match(output, /tauri-plugin-http = "\^2\.8" rules out tauri-plugin-http 2\.9\.0/);
      const broken = stubDeps({ fail: () => 'error: failed to load manifest' });
      await assert.rejects(updateTauri(contextFor(dir), broken.deps), /failed to load manifest/);
    });
  });

  test('a core crate on its minor keeps quiet when a newer patch is too young', async () => {
    await withTauriApp(async dir => {
      const { deps, calls } = stubDeps({
        fail: cmd => (cmd.includes('-p tauri@') ? TOO_NEW : undefined),
      });
      const output = await captured(() => updateTauri(contextFor(dir), deps));
      assert.deepEqual(updates(calls, 'tauri@'), ['cargo update -p tauri@2.12.1 --precise 2.12.7']);
      assert.doesNotMatch(output, /tauri fitting/);
    });
  });

  test('moves the plugin crates behind their package along when the core crate conflicts', async () => {
    await withTauriApp(async dir => {
      const { deps, calls } = stubDeps({ fail: conflictsAlone('tauri') });
      await updateTauri(contextFor(dir), deps);
      // log is on its package, store a major apart, dialog unpaired: they stay locked; the
      // next pair aligns as usual once the core crate locked
      assert.deepEqual(updates(calls), [
        'cargo update -p tauri@2.12.1 --precise 2.12.7',
        'cargo update -p tauri@2.12.1 --precise 2.12.7 -p tauri-plugin-http@2.6.0 -p tauri-plugin@2.7.4',
        'cargo update -p tauri-plugin-http@2.6.0 --precise 2.9.0',
      ]);
    }, WITH_PLUGIN_CRATE);
  });

  test('a plugin conflict never moves the core crate or a plugin crate ahead of its package', async () => {
    await withTauriApp(
      async dir => {
        const { deps, calls } = stubDeps({
          // the core crate stays behind its minor, kept by the cooldown
          fail: cmd =>
            cmd.includes('-p tauri@') ? TOO_NEW : conflictsAlone('tauri-plugin-http')(cmd),
        });
        await updateTauri(contextFor(dir), deps);
        assert.deepEqual(updates(calls, 'tauri-plugin-http'), [
          'cargo update -p tauri-plugin-http@2.6.0 --precise 2.9.0',
          'cargo update -p tauri-plugin-http@2.6.0 --precise 2.9.0 -p tauri-plugin@2.7.4',
        ]);
      },
      [...lockedWith({ tauri: '2.11.0', 'tauri-plugin-log': '2.10.3' }), ['tauri-plugin', '2.7.4']]
    );
  });

  test('a pair that already ran and was kept never moves along with a later one', async () => {
    await withTauriApp(
      async dir => {
        const { deps, calls } = stubDeps({
          // http runs before log and stays behind its package, kept by the cooldown
          fail: cmd =>
            cmd.includes('-p tauri-plugin-http@')
              ? TOO_NEW
              : conflictsAlone('tauri-plugin-log')(cmd),
        });
        await updateTauri(contextFor(dir), deps);
        assert.deepEqual(updates(calls, 'tauri-plugin-log'), [
          'cargo update -p tauri-plugin-log@2.10.0 --precise 2.10.2',
          'cargo update -p tauri-plugin-log@2.10.0 --precise 2.10.2 -p tauri-plugin@2.7.4',
        ]);
      },
      [...lockedWith({ 'tauri-plugin-log': '2.10.0' }), ['tauri-plugin', '2.7.4']]
    );
  });

  test('aligns the core crate first, wherever the manifest lists its package', async () => {
    await withTauriApp(
      async dir => {
        const { deps, calls } = stubDeps();
        await updateTauri(contextFor(dir), deps);
        assert.deepEqual(updates(calls), [
          'cargo update -p tauri@2.12.1 --precise 2.12.7',
          'cargo update -p tauri-plugin-http@2.6.0 --precise 2.9.0',
        ]);
      },
      LOCKED,
      {
        dependencies: { '@tauri-apps/plugin-http': '2.9.0' },
        devDependencies: { '@tauri-apps/api': '2.12.5' },
      }
    );
  });

  test('brings a crate the retry moved past its package back onto it', async () => {
    await withTauriApp(async (dir, crateDir) => {
      const { deps, calls } = stubDeps({
        fail: conflictsAlone('tauri'),
        moves: cmd =>
          cmd.includes('-p tauri-plugin-http@2.6.0 -p tauri-plugin@')
            ? { tauri: '2.12.7', 'tauri-plugin-http': '2.9.1' }
            : cmd.includes('-p tauri-plugin-http@2.9.1 --precise 2.9.0')
              ? { 'tauri-plugin-http': '2.9.0' }
              : undefined,
      });
      await updateTauri(contextFor(dir), deps);
      // on its package once settled, so its own alignment has nothing left to do
      assert.deepEqual(updates(calls).slice(2), [
        'cargo update -p tauri-plugin-http@2.9.1 --precise 2.9.0',
      ]);
      assert.equal(await lockedIn(crateDir, 'tauri'), '2.12.7');
      assert.equal(await lockedIn(crateDir, 'tauri-plugin-http'), '2.9.0');
    }, WITH_PLUGIN_CRATE);
  });

  test('undoes a retry whose crate past its package will not go back', async () => {
    await withTauriApp(
      async (dir, crateDir) => {
        const { deps, calls } = stubDeps({
          fail: cmd =>
            conflictsAlone('tauri')(cmd) ??
            (cmd.includes('-p tauri-plugin-http@2.9.1') ? CARGO_CONFLICT : undefined),
          moves: cmd =>
            cmd.includes('--precise 2.12.7 -p tauri-plugin-http@2.6.0')
              ? { tauri: '2.12.7', 'tauri-plugin-http': '2.9.1' }
              : undefined,
        });
        await updateTauri(contextFor(dir), deps);
        // the older candidate locks without moving http past its package, which then aligns
        assert.deepEqual(updates(calls).slice(1), [
          'cargo update -p tauri@2.11.0 --precise 2.12.7 -p tauri-plugin-http@2.6.0 -p tauri-plugin@2.7.4',
          'cargo update -p tauri-plugin-http@2.9.1 --precise 2.9.0',
          'cargo update -p tauri@2.11.0 --precise 2.12.1',
          'cargo update -p tauri@2.11.0 --precise 2.12.1 -p tauri-plugin-http@2.6.0 -p tauri-plugin@2.7.4',
          'cargo update -p tauri-plugin-http@2.6.0 --precise 2.9.0',
        ]);
        assert.equal(await lockedIn(crateDir, 'tauri-plugin-http'), '2.6.0');
      },
      [...lockedWith({ tauri: '2.11.0' }), ['tauri-plugin', '2.7.4']]
    );
  });

  test('an undone retry keeps what an earlier pair locked', async () => {
    await withTauriApp(
      async (dir, crateDir) => {
        const { deps } = stubDeps({
          fail: cmd =>
            conflictsAlone('tauri-plugin-http')(cmd) ??
            (cmd.includes('-p tauri-plugin-log@2.10.3') ? CARGO_CONFLICT : undefined),
          moves: cmd =>
            cmd.startsWith('cargo update -p tauri@2.12.1')
              ? { tauri: '2.12.7' }
              : cmd.startsWith('cargo update -p tauri-plugin-http@') &&
                  cmd.includes('-p tauri-plugin-log@2.10.0')
                ? { 'tauri-plugin-http': '2.9.0', 'tauri-plugin-log': '2.10.3' }
                : undefined,
        });
        const output = await captured(() => updateTauri(contextFor(dir), deps));
        // the core crate locked before http's retry was undone over log
        assert.equal(await lockedIn(crateDir, 'tauri'), '2.12.7');
        assert.equal(await lockedIn(crateDir, 'tauri-plugin-http'), '2.6.0');
        assert.match(
          output,
          /tauri-plugin-log past @tauri-apps\/plugin-log 2\.10\.2, kept 2\.6\.0/
        );
      },
      [...lockedWith({ 'tauri-plugin-log': '2.10.0' }), ['tauri-plugin', '2.7.4']]
    );
  });

  test('says why a crate past its package would not go back', async () => {
    await withTauriApp(
      async dir => {
        const { deps } = stubDeps({
          fail: cmd =>
            conflictsAlone('tauri')(cmd) ??
            (cmd.includes('-p tauri-plugin-http@2.9.1') ? TOO_NEW : undefined),
          moves: cmd =>
            cmd.includes('-p tauri-plugin-http@2.6.0 -p')
              ? { 'tauri-plugin-http': '2.9.1' }
              : undefined,
        });
        const output = await captured(() => updateTauri(contextFor(dir), deps));
        assert.match(
          output,
          /over tauri-plugin-http past @tauri-apps\/plugin-http 2\.9\.0 \(2\.9\.0 younger than the release age\)/
        );
      },
      [...lockedWith({ tauri: '2.11.0' }), ['tauri-plugin', '2.7.4']]
    );
  });

  test('a cargo failure bringing a crate back still surfaces', async () => {
    await withTauriApp(async dir => {
      const { deps } = stubDeps({
        fail: cmd =>
          conflictsAlone('tauri')(cmd) ??
          (cmd.includes('-p tauri-plugin-http@2.9.1')
            ? 'error: failed to load manifest'
            : undefined),
        moves: cmd =>
          cmd.includes('-p tauri-plugin-http@2.6.0 -p')
            ? { 'tauri-plugin-http': '2.9.1' }
            : undefined,
      });
      await assert.rejects(updateTauri(contextFor(dir), deps), /failed to load manifest/);
    }, WITH_PLUGIN_CRATE);
  });

  test('names the crate past its package when no candidate settles', async () => {
    await withTauriApp(
      async (dir, crateDir) => {
        const { deps } = stubDeps({
          fail: cmd =>
            conflictsAlone('tauri')(cmd) ??
            (cmd.includes('-p tauri-plugin-http@2.9.1') ? CARGO_CONFLICT : undefined),
          moves: cmd => (cmd.includes('-p tauri@') ? { 'tauri-plugin-http': '2.9.1' } : undefined),
        });
        const output = await captured(() => updateTauri(contextFor(dir), deps));
        assert.match(
          output,
          /tauri fitting @tauri-apps\/api 2\.12\.5 conflicts with the lock over tauri-plugin-http past @tauri-apps\/plugin-http 2\.9\.0, kept 2\.11\.0/
        );
        assert.equal(await lockedIn(crateDir, 'tauri'), '2.11.0');
      },
      [...lockedWith({ tauri: '2.11.0' }), ['tauri-plugin', '2.7.4']]
    );
  });

  test('keeps a young lock the retry took back, and retries without it', async () => {
    await withTauriApp(
      async (dir, crateDir) => {
        const { deps, calls } = stubDeps({
          // settled once http moves along, whatever the shared plugin crate does
          fail: cmd =>
            cmd.includes('-p tauri@') && !cmd.includes('-p tauri-plugin-http@')
              ? CARGO_CONFLICT
              : undefined,
          // under the cooldown, unlocking it takes the shared plugin crate back
          moves: cmd =>
            cmd.includes('-p tauri-plugin@2.8.0') ? { 'tauri-plugin': '2.7.4' } : undefined,
        });
        await updateTauri(contextFor(dir), deps);
        assert.deepEqual(updates(calls, 'tauri@'), [
          'cargo update -p tauri@2.12.1 --precise 2.12.7',
          'cargo update -p tauri@2.12.1 --precise 2.12.7 -p tauri-plugin-http@2.6.0 -p tauri-plugin@2.8.0',
          'cargo update -p tauri@2.12.1 --precise 2.12.7 -p tauri-plugin-http@2.6.0',
        ]);
        assert.equal(await lockedIn(crateDir, 'tauri-plugin'), '2.8.0');
      },
      [...LOCKED, ['tauri-plugin', '2.8.0']]
    );
  });

  test('with only a young lock to move along, keeps it and tries the older candidates', async () => {
    await withTauriApp(
      async (dir, crateDir) => {
        const { deps, calls } = stubDeps({
          fail: cmd =>
            cmd.includes('-p tauri@') && !cmd.includes('-p tauri-plugin@')
              ? CARGO_CONFLICT
              : undefined,
          moves: cmd =>
            cmd.includes('-p tauri-plugin@2.8.0') ? { 'tauri-plugin': '2.7.4' } : undefined,
        });
        const output = await captured(() => updateTauri(contextFor(dir), deps));
        // http on its package, so the shared plugin crate is all there is to move
        assert.deepEqual(updates(calls, 'tauri@'), [
          'cargo update -p tauri@2.11.0 --precise 2.12.7',
          'cargo update -p tauri@2.11.0 --precise 2.12.7 -p tauri-plugin@2.8.0',
          'cargo update -p tauri@2.11.0 --precise 2.12.1',
          'cargo update -p tauri@2.11.0 --precise 2.12.1 -p tauri-plugin@2.8.0',
          'cargo update -p tauri@2.11.0 --precise 2.12.0',
          'cargo update -p tauri@2.11.0 --precise 2.12.0 -p tauri-plugin@2.8.0',
        ]);
        assert.match(
          output,
          /conflicts with the lock over tauri-plugin going back from 2\.8\.0, kept 2\.11\.0/
        );
        assert.equal(await lockedIn(crateDir, 'tauri-plugin'), '2.8.0');
      },
      [...lockedWith({ tauri: '2.11.0', 'tauri-plugin-http': '2.9.0' }), ['tauri-plugin', '2.8.0']]
    );
  });

  test('keeps a young lock of one major while another moves along', async () => {
    await withTauriApp(
      async dir => {
        const { deps, calls } = stubDeps({
          fail: cmd =>
            cmd.includes('-p tauri@') && !cmd.includes('-p tauri-plugin-http@')
              ? CARGO_CONFLICT
              : undefined,
          moves: cmd =>
            cmd.includes('-p tauri-plugin@1.9.0') ? { 'tauri-plugin@1.9.0': '1.8.0' } : undefined,
        });
        await updateTauri(contextFor(dir), deps);
        assert.deepEqual(updates(calls, 'tauri@').slice(1), [
          'cargo update -p tauri@2.12.1 --precise 2.12.7 -p tauri-plugin-http@2.6.0 -p tauri-plugin@2.8.0 -p tauri-plugin@1.9.0',
          'cargo update -p tauri@2.12.1 --precise 2.12.7 -p tauri-plugin-http@2.6.0 -p tauri-plugin@2.8.0',
        ]);
      },
      [...LOCKED, ['tauri-plugin', '2.8.0'], ['tauri-plugin', '1.9.0']]
    );
  });

  test('unlocks every locked version of the shared plugin crate', async () => {
    await withTauriApp(
      async dir => {
        const { deps, calls } = stubDeps({ fail: conflictsAlone('tauri') });
        await updateTauri(contextFor(dir), deps);
        assert.equal(
          updates(calls, 'tauri@')[1],
          'cargo update -p tauri@2.12.1 --precise 2.12.7 -p tauri-plugin-http@2.6.0 -p tauri-plugin@2.7.4 -p tauri-plugin@1.9.0'
        );
      },
      [...WITH_PLUGIN_CRATE, ['tauri-plugin', '1.9.0']]
    );
  });

  test('a candidate too young after the unlock gives way to an older one, tried alone first', async () => {
    await withTauriApp(
      async dir => {
        const { deps, calls } = stubDeps({
          fail: cmd =>
            conflictsAlone('tauri')(cmd) ??
            (cmd.includes('--precise 2.12.7') ? TOO_NEW : undefined),
        });
        await updateTauri(contextFor(dir), deps);
        assert.deepEqual(updates(calls, 'tauri@'), [
          'cargo update -p tauri@2.11.0 --precise 2.12.7',
          'cargo update -p tauri@2.11.0 --precise 2.12.7 -p tauri-plugin-http@2.6.0 -p tauri-plugin@2.7.4',
          'cargo update -p tauri@2.11.0 --precise 2.12.1',
          'cargo update -p tauri@2.11.0 --precise 2.12.1 -p tauri-plugin-http@2.6.0 -p tauri-plugin@2.7.4',
        ]);
      },
      [...lockedWith({ tauri: '2.11.0' }), ['tauri-plugin', '2.7.4']]
    );
  });

  test('a conflict the unlock does not settle tries the older candidates, then keeps the lock', async () => {
    await withTauriApp(
      async dir => {
        const { deps, calls } = stubDeps({
          fail: cmd => (cmd.includes('-p tauri@') ? CARGO_CONFLICT : undefined),
        });
        const output = await captured(() => updateTauri(contextFor(dir), deps));
        assert.deepEqual(updates(calls, 'tauri@'), [
          'cargo update -p tauri@2.11.0 --precise 2.12.7',
          'cargo update -p tauri@2.11.0 --precise 2.12.7 -p tauri-plugin-http@2.6.0 -p tauri-plugin@2.7.4',
          'cargo update -p tauri@2.11.0 --precise 2.12.1',
          'cargo update -p tauri@2.11.0 --precise 2.12.1 -p tauri-plugin-http@2.6.0 -p tauri-plugin@2.7.4',
          'cargo update -p tauri@2.11.0 --precise 2.12.0',
          'cargo update -p tauri@2.11.0 --precise 2.12.0 -p tauri-plugin-http@2.6.0 -p tauri-plugin@2.7.4',
        ]);
        assert.match(
          output,
          /tauri fitting @tauri-apps\/api 2\.12\.5 conflicts with the lock over tauri-utils, kept 2\.11\.0 \(run `cargo update -p tauri --precise <version>`/
        );
      },
      [...lockedWith({ tauri: '2.11.0' }), ['tauri-plugin', '2.7.4']]
    );
  });

  test('an older candidate that locks alone moves nothing along', async () => {
    await withTauriApp(
      async dir => {
        const { deps, calls } = stubDeps({
          fail: cmd => (cmd.includes('--precise 2.12.7') ? CARGO_CONFLICT : undefined),
        });
        await updateTauri(contextFor(dir), deps);
        assert.deepEqual(updates(calls, 'tauri@'), [
          'cargo update -p tauri@2.11.0 --precise 2.12.7',
          'cargo update -p tauri@2.11.0 --precise 2.12.7 -p tauri-plugin-http@2.6.0 -p tauri-plugin@2.7.4',
          'cargo update -p tauri@2.11.0 --precise 2.12.1',
        ]);
      },
      [...lockedWith({ tauri: '2.11.0' }), ['tauri-plugin', '2.7.4']]
    );
  });

  test('with nothing to move along, a conflict still tries the older candidates', async () => {
    await withTauriApp(async dir => {
      const { deps, calls } = stubDeps({
        fail: cmd => (cmd.includes('-p tauri-plugin-http@') ? CARGO_CONFLICT : undefined),
      });
      const output = await captured(() => updateTauri(contextFor(dir), deps));
      // no shared plugin crate locked, the core crate never moves along for a plugin
      assert.deepEqual(updates(calls, 'tauri-plugin-http'), [
        'cargo update -p tauri-plugin-http@2.6.0 --precise 2.9.0',
        'cargo update -p tauri-plugin-http@2.6.0 --precise 2.8.3',
        'cargo update -p tauri-plugin-http@2.6.0 --precise 2.7.1',
      ]);
      assert.match(
        output,
        /tauri-plugin-http fitting .* conflicts with the lock over tauri-utils, kept 2\.6\.0/
      );
    });
  });

  test('says so when no crate on crates.io fits the package', async () => {
    await withTauriApp(async dir => {
      const { deps, calls } = stubDeps({
        published: { ...PUBLISHED, tauri: ['2.11.0', '2.13.0'] },
      });
      const output = await captured(() => updateTauri(contextFor(dir), deps));
      assert.deepEqual(updates(calls, 'tauri@'), []);
      assert.match(output, /no tauri on crates\.io fits @tauri-apps\/api 2\.12\.5, kept 2\.12\.1/);
    });
  });

  test('a dry run plans only the crates that would move, without cargo', async () => {
    await withTauriApp(async dir => {
      const { deps, calls } = stubDeps();
      const output = await captured(() => updateTauri(contextFor(dir, true), deps));
      assert.equal(calls.length, 0);
      assert.match(output, /align tauri 2\.12\.1 with @tauri-apps\/api 2\.12\.5/);
      assert.match(output, /align tauri-plugin-http 2\.6\.0 with @tauri-apps\/plugin-http 2\.9\.0/);
    });
    await withTauriApp(
      async dir => {
        const { deps } = stubDeps();
        const output = await captured(() => updateTauri(contextFor(dir, true), deps));
        assert.doesNotMatch(output, /align tauri /);
      },
      lockedWith({ tauri: '2.12.7' })
    );
  });

  test('applies to a tauri app and owns the pinned crates it can lock', async () => {
    await withTauriApp(async dir => {
      const ctx = contextFor(dir);
      assert.equal(await tauriFeature.isUsed(ctx), true);
      assert.deepEqual((await tauriFeature.managedCrates?.(ctx))?.sort(), [
        'tauri',
        'tauri-plugin-http',
        'tauri-plugin-log',
      ]);
      // fs is a caret range and store a major apart, so the cargo update keeps them current
    });
  });
});
