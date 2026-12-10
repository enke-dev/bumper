// Runtime-agnostic test (see spec.utils.spec.ts): runs under both `bun test` and `node --test`.
// Registry lookups are injected (see `RegistryLookups`), so the orchestrator runs offline
// without module mocking. fs stays real, backed by a tmpdir.
import assert from 'node:assert/strict';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';

import { compareReversed, isStable, satisfies } from 'verkit';

import type { ModuleContext } from '../context/context.types.js';
import { PackageManager } from '../context/context.types.js';
import { makeTempDir } from '../testing/with-temp-dir.harness.js';
import { readPackageJson, writePackageJson } from './fs.utils.js';
import type { PackageJson } from './package.types.js';
import type { RegistryLookups } from './upgrade.utils.js';
import { upgradeAllWorkspaces } from './upgrade.utils.js';

let dir: string;
let latest: Record<string, string | null>;
let versions: Record<string, string[]>;
let peers: Record<string, Record<string, string>>;
let requires: Record<string, Record<string, string>>;

/**
 * Offline stand-in for the network-backed registry lookups. `latest` feeds the global-latest
 * lookup; `peers` (keyed by package name) stands for the peers of the version being bumped *to*;
 * `versions` is the candidate pool `maxSatisfyingRanges` filters; `requires` (keyed `name@version`)
 * holds the `dependencies` of a release. That lookup runs the *real*
 * verkit `satisfies` intersection here — order-independent, `||` honored — so the tests exercise
 * the actual cap algebra rather than a hard-coded answer.
 */
const lookups: RegistryLookups = {
  latestVersion: async pkg => latest[pkg] ?? null,
  maxSatisfyingRanges: async (pkg, ranges) =>
    (versions[pkg] ?? [])
      .filter(v => isStable(v)) // mirror the real impl: stable versions only
      .filter(v => ranges.every(range => satisfies(v, range)))
      .sort(compareReversed)[0] ?? null,
  peerDependencies: async pkg => peers[pkg] ?? {},
  dependencies: async (pkg, version) => requires[`${pkg}@${version}`] ?? {},
};

function ctx(overrides: Partial<ModuleContext> = {}): ModuleContext {
  return {
    cwd: dir,
    workspaces: [dir],
    packageManager: PackageManager.Npm,
    dryRun: false,
    ...overrides,
  } as ModuleContext;
}

function writePkg(pkg: PackageJson): Promise<void> {
  return writePackageJson(dir, pkg);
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

beforeEach(async () => {
  dir = await makeTempDir('upgrade');
  latest = {};
  versions = {};
  peers = {};
  requires = {};
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('upgradeAllWorkspaces', () => {
  test('rewrites pinnable specs to latest, preserving the ^/~ operator', async () => {
    latest = { lit: '3.2.0', typescript: '5.9.0' };
    await writePkg({
      name: 'root',
      dependencies: { lit: '^3.0.0' },
      devDependencies: { typescript: '~5.0.0' },
    });

    await upgradeAllWorkspaces(ctx(), lookups);

    const pkg = await readPackageJson(dir);
    assert.equal(pkg?.dependencies?.['lit'], '^3.2.0');
    assert.equal(pkg?.devDependencies?.['typescript'], '~5.9.0');
  });

  test('never downgrades a pinned prerelease to a lower `latest` dist-tag', async () => {
    // Regression (estino/ui): `vitepress` pinned to a `next` prerelease while the `latest`
    // dist-tag is an older stable — `latestVersion` returns the stable, which must NOT overwrite
    // the newer prerelease pin.
    latest = { vitepress: '1.6.4', lit: '3.2.0' };
    await writePkg({
      name: 'root',
      devDependencies: { vitepress: '2.0.0-alpha.13', lit: '^3.0.0' },
    });

    await upgradeAllWorkspaces(ctx(), lookups);

    const pkg = await readPackageJson(dir);
    assert.equal(pkg?.devDependencies?.['vitepress'], '2.0.0-alpha.13', 'prerelease left intact');
    assert.equal(pkg?.devDependencies?.['lit'], '^3.2.0', 'normal dep still bumps');
  });

  test('names the pins it keeps ahead of their target, for the install to accept them', async () => {
    // a pin set by hand while younger than the cooldown: the newest version clearing it is lower
    latest = { astro: '7.4.12', lit: '3.2.0' };
    await writePkg({ name: 'root', dependencies: { astro: '7.4.13', lit: '^3.0.0' } });
    const context = ctx();

    await upgradeAllWorkspaces(context, lookups);

    assert.equal((await readPackageJson(dir))?.dependencies?.['astro'], '7.4.13', 'pin kept');
    assert.deepEqual(context.keptAhead, ['astro']);
  });

  test('a peer cap never downgrades a pinned prerelease that still satisfies the peer range', async () => {
    // Regression (lit-utils): vitepress is pinned to a `next` prerelease and peer-capped by
    // vitepress-plugin-pagefind (`^1.0.0-0 || ^2.0.0-0`, which the alpha satisfies). The cap
    // resolves to the newest *stable* (1.6.4) — but must NOT downgrade the still-valid alpha pin.
    latest = { vitepress: '1.6.4', 'vitepress-plugin-pagefind': '0.4.22' };
    versions = { vitepress: ['1.6.4', '2.0.0-alpha.18'] }; // stable-only filter leaves 1.6.4
    peers = { 'vitepress-plugin-pagefind': { vitepress: '^1.0.0-0 || ^2.0.0-0' } };
    await writePkg({
      name: 'root',
      devDependencies: { vitepress: '2.0.0-alpha.13', 'vitepress-plugin-pagefind': '0.4.22' },
    });

    await upgradeAllWorkspaces(ctx(), lookups);

    const pkg = await readPackageJson(dir);
    assert.equal(pkg?.devDependencies?.['vitepress'], '2.0.0-alpha.13', 'prerelease pin kept');
  });

  test('a peer cap never lowers a version that violates the peer range, it reports it', async () => {
    // Regression (Fleet-WebApp): a codegen plugin peering `^7` took urql graphcache from 9 back
    // to 7, which the urql core in use does not work with. foo@3.9.9 violates the peer `>=1 <3`
    // and stays, with a note naming the conflict.
    latest = { foo: '3.9.9', 'peer-pkg': '1.0.0' };
    versions = { foo: ['1.0.0', '2.5.0', '3.9.9'] };
    peers = { 'peer-pkg': { foo: '>=1 <3' } };
    await writePkg({
      name: 'root',
      devDependencies: { foo: '3.9.9', 'peer-pkg': '1.0.0' },
    });
    const context = ctx();

    const out = captureStdout();
    try {
      await upgradeAllWorkspaces(context, lookups);
    } finally {
      out.restore();
    }

    const pkg = await readPackageJson(dir);
    assert.equal(pkg?.devDependencies?.['foo'], '3.9.9', 'violating pin kept');
    assert.deepEqual(context.keptAhead, ['foo']);
    assert.ok(
      out
        .output()
        .includes('foo kept at 3.9.9, never lowered, though outside >=1 <3 (peer-pkg@1.0.0)')
    );
  });

  test('a peer cap still raises a version that violates the peer range from below', async () => {
    // never lowering must not freeze a pin the cap allows to grow: foo@1.0.0 lands on 2.5.0
    latest = { foo: '3.9.9', 'peer-pkg': '1.0.0' };
    versions = { foo: ['1.0.0', '2.5.0', '3.9.9'] };
    peers = { 'peer-pkg': { foo: '>=2 <3' } };
    await writePkg({
      name: 'root',
      devDependencies: { foo: '1.0.0', 'peer-pkg': '1.0.0' },
    });

    await upgradeAllWorkspaces(ctx(), lookups);

    const pkg = await readPackageJson(dir);
    assert.equal(pkg?.devDependencies?.['foo'], '2.5.0', 'raised into the peer range');
  });

  test('leaves non-pinnable specs (ranges, protocols, tags) untouched', async () => {
    latest = { lit: '3.2.0' };
    await writePkg({
      name: 'root',
      dependencies: { lit: '3.0.0', foo: 'workspace:*', bar: '>=1 <2', baz: 'latest' },
    });

    await upgradeAllWorkspaces(ctx(), lookups);

    const pkg = await readPackageJson(dir);
    assert.deepEqual(pkg?.dependencies, {
      lit: '3.2.0',
      foo: 'workspace:*',
      bar: '>=1 <2',
      baz: 'latest',
    });
  });

  test('caps a pinnable spec to the manifest-declared range for the same package', async () => {
    // `foo` is pinnable in deps but range-declared in peers → cap to the range's newest
    latest = { foo: '3.9.9' };
    versions = { foo: ['1.0.0', '2.5.0', '3.9.9'] };
    await writePkg({
      name: 'root',
      dependencies: { foo: '^1.0.0' },
      peerDependencies: { foo: '>=1 <3' },
    });

    await upgradeAllWorkspaces(ctx(), lookups);

    const pkg = await readPackageJson(dir);
    assert.equal(pkg?.dependencies?.['foo'], '^2.5.0');
    // the range declaration itself is never rewritten
    assert.equal(pkg?.peerDependencies?.['foo'], '>=1 <3');
  });

  test("caps a spec to a dependency's peerDependencies range", async () => {
    // a dep (@enke.dev/lint) peer-pins typescript to 6.0.3; global latest is 7.x
    latest = { typescript: '7.1.0', lit: '3.2.0', '@enke.dev/lint': '0.13.1' };
    versions = { typescript: ['5.9.3', '6.0.3', '7.1.0'] };
    peers = { '@enke.dev/lint': { typescript: '6.0.3' } };
    await writePkg({
      name: 'root',
      dependencies: { lit: '^3.0.0' },
      devDependencies: { '@enke.dev/lint': '0.13.1', typescript: '6.0.3' },
    });

    await upgradeAllWorkspaces(ctx(), lookups);

    const pkg = await readPackageJson(dir);
    // typescript held at the peer-pinned 6.0.3, not bumped to 7.x
    assert.equal(pkg?.devDependencies?.['typescript'], '6.0.3');
    // unconstrained deps still bump to latest
    assert.equal(pkg?.dependencies?.['lit'], '^3.2.0');
  });

  test('names the peer that holds a package below latest', async () => {
    // Regression (estino/pitstop): ui.components@0.65.0 peered lit-utils `^0.6.2`, which kept
    // lit-utils on 0.6.3 while 0.7.0 was out - silently, so it read like an ignored release age
    latest = {
      '@enke.dev/lit-utils': '0.7.0',
      '@optiscaners/ui.components': '0.65.0',
      lit: '3.2.0',
    };
    versions = { '@enke.dev/lit-utils': ['0.6.2', '0.6.3', '0.7.0'], lit: ['3.0.0', '3.2.0'] };
    peers = { '@optiscaners/ui.components': { '@enke.dev/lit-utils': '^0.6.2', lit: '^3.0.0' } };
    await writePkg({
      name: 'root',
      dependencies: {
        '@enke.dev/lit-utils': '0.6.2',
        '@optiscaners/ui.components': '^0.64.0',
        lit: '^3.0.0',
      },
    });

    const out = captureStdout();
    try {
      await upgradeAllWorkspaces(ctx(), lookups);
    } finally {
      out.restore();
    }

    const pkg = await readPackageJson(dir);
    assert.equal(pkg?.dependencies?.['@enke.dev/lit-utils'], '0.6.3');
    assert.equal(pkg?.dependencies?.['lit'], '^3.2.0');
    assert.ok(
      out
        .output()
        .includes(
          '@enke.dev/lit-utils held at 0.6.3, latest 0.7.0 is excluded by ^0.6.2 (@optiscaners/ui.components@0.65.0)'
        )
    );
    // a cap latest satisfies is no cause: lit is capped by `^3.0.0`, but lands on latest
    assert.ok(!out.output().includes('lit held'));
  });

  test('caps on a hyphen-range peer', async () => {
    // Regression (kvlm/projector): @awmottaz/prettier-plugin-void-html peers
    // `prettier: 3.0.0 - 3.8.x`. The hyphen range carries no `<`/`>`/`||` comparator, so it was
    // dropped as "not a range" and prettier went to 3.9.6 — which `npm install` then rejected
    // with ERESOLVE.
    latest = { prettier: '3.9.6', 'void-html': '2.1.0' };
    versions = { prettier: ['3.0.0', '3.8.6', '3.9.6'] };
    peers = { 'void-html': { prettier: '3.0.0 - 3.8.x' } };
    await writePkg({
      name: 'root',
      devDependencies: { prettier: '^3.0.0', 'void-html': '2.1.0' },
    });

    await upgradeAllWorkspaces(ctx(), lookups);

    const pkg = await readPackageJson(dir);
    assert.equal(pkg?.devDependencies?.['prettier'], '^3.8.6', 'capped to newest within the peer');
  });

  test('an override exempts a package from peer caps', async () => {
    // Regression (the prettier fleet): a stale plugin peer (`3.0.0 - 3.8.x`) held prettier at 3.8
    // in repos that declare `overrides: { prettier: "$prettier" }` precisely to stay on 3.9. The
    // installer honors the override over the peer, so the cap must not apply.
    latest = { prettier: '3.9.6', 'void-html': '2.1.0' };
    versions = { prettier: ['3.8.5', '3.9.6'] };
    peers = { 'void-html': { prettier: '3.0.0 - 3.8.x' } };
    await writePkg({
      name: 'root',
      devDependencies: { prettier: '3.8.5', 'void-html': '2.1.0' },
      overrides: { prettier: '$prettier' },
    });

    await upgradeAllWorkspaces(ctx(), lookups);

    const pkg = await readPackageJson(dir);
    assert.equal(pkg?.devDependencies?.['prettier'], '3.9.6', 'override wins over the peer cap');
  });

  test('yarn resolutions and pnpm.overrides exempt too, globs and range keys included', async () => {
    latest = { foo: '4.0.0', bar: '4.0.0', 'peer-pkg': '1.0.0' };
    versions = { foo: ['3.0.0', '4.0.0'], bar: ['3.0.0', '4.0.0'] };
    peers = { 'peer-pkg': { foo: '3.x', bar: '3.x' } };
    await writePkg({
      name: 'root',
      dependencies: { foo: '3.0.0', bar: '3.0.0', 'peer-pkg': '1.0.0' },
      resolutions: { '**/foo': '4.0.0' },
      pnpm: { overrides: { 'bar@3.x': '4.0.0' } },
    });

    await upgradeAllWorkspaces(ctx(), lookups);

    const pkg = await readPackageJson(dir);
    assert.equal(pkg?.dependencies?.['foo'], '4.0.0');
    assert.equal(pkg?.dependencies?.['bar'], '4.0.0');
  });

  test('a nested override is scoped: it neither lifts the peer cap nor outruns it', async () => {
    // A nested key pins the package for one parent only, so it must not lift a peer cap the way a
    // top-level override does, and its pin has to follow the capped version rather than latest.
    latest = { typescript: '7.0.2', lint: '1.0.0', 'lit-tools': '0.8.2' };
    versions = { typescript: ['6.0.3', '6.0.5', '7.0.2'] };
    peers = { lint: { typescript: '>=4.8.4 <6.1.0' } };
    await writePkg({
      name: 'root',
      devDependencies: { typescript: '6.0.3', lint: '1.0.0', 'lit-tools': '0.8.2' },
      overrides: { 'lit-tools': { typescript: '6.0.3' } },
    });

    await upgradeAllWorkspaces(ctx(), lookups);

    const pkg = await readPackageJson(dir);
    assert.equal(pkg?.devDependencies?.['typescript'], '6.0.5', 'capped by the peer, not lifted');
    const overrides = pkg?.['overrides'] as Record<string, unknown>;
    assert.deepEqual(
      overrides['lit-tools'],
      { typescript: '6.0.5' },
      'the scoped pin follows the capped version, not latest'
    );
  });

  test('realigns literal version pins inside override trees', async () => {
    // A root that only overrides (e.g. a monorepo whose members hold the dependency) can't use the
    // `$name` back-reference, so the pin is literal — and must not rot behind the bump. Only
    // packages the repo itself depends on move: an override-only pin is often a deliberate
    // downgrade around a regression, so `legacy` below stays exactly where it was authored.
    latest = { prettier: '3.9.6', legacy: '5.0.0' };
    versions = { prettier: ['3.8.5', '3.9.6'] };
    await writePkg({
      name: 'root',
      devDependencies: { prettier: '3.8.5' },
      overrides: {
        prettier: '3.8.5',
        nested: { prettier: '^3.8.5' },
        ref: '$prettier',
        legacy: '4.1.0',
      },
    });

    await upgradeAllWorkspaces(ctx(), lookups);

    const pkg = await readPackageJson(dir);
    const overrides = pkg?.['overrides'] as Record<string, unknown>;
    assert.equal(overrides['prettier'], '3.9.6');
    assert.deepEqual(overrides['nested'], { prettier: '^3.9.6' }, 'nested pins realign too');
    assert.equal(overrides['ref'], '$prettier', '$name references stay as authored');
    assert.equal(overrides['legacy'], '4.1.0', 'override-only pin left alone');
  });

  test('a pnpm-workspace.yaml override exempts too (pnpm 11 dropped the package.json field)', async () => {
    latest = { prettier: '3.9.6', 'void-html': '2.1.0' };
    versions = { prettier: ['3.8.5', '3.9.6'] };
    peers = { 'void-html': { prettier: '3.0.0 - 3.8.x' } };
    await writePkg({ name: 'root', devDependencies: { prettier: '3.8.5', 'void-html': '2.1.0' } });
    await writeFile(
      join(dir, 'pnpm-workspace.yaml'),
      [
        'packages:',
        '  - packages/*',
        'overrides:',
        '  # keep the fleet on 3.9 despite the plugin peer',
        '  prettier: $prettier',
        'allowBuilds:',
        '  esbuild: true',
      ].join('\n')
    );

    await upgradeAllWorkspaces(ctx(), lookups);

    const pkg = await readPackageJson(dir);
    assert.equal(pkg?.devDependencies?.['prettier'], '3.9.6');
  });

  test('an override for one package leaves other peer caps intact', async () => {
    latest = { foo: '4.0.0', baz: '4.0.0', 'peer-pkg': '1.0.0' };
    versions = { foo: ['3.0.0', '4.0.0'], baz: ['3.7.0', '4.0.0'] };
    peers = { 'peer-pkg': { foo: '3.x', baz: '3.x' } };
    await writePkg({
      name: 'root',
      dependencies: { foo: '3.0.0', baz: '3.7.0', 'peer-pkg': '1.0.0' },
      overrides: { foo: '4.0.0' },
    });

    await upgradeAllWorkspaces(ctx(), lookups);

    const pkg = await readPackageJson(dir);
    assert.equal(pkg?.dependencies?.['foo'], '4.0.0', 'overridden → uncapped');
    assert.equal(pkg?.dependencies?.['baz'], '3.7.0', 'not overridden → still capped');
  });

  test('holds a dependency needing another version of a package the overrides pin', async () => {
    // Regression (optiscaners/firmware-schemas): vite 8.4 requires rolldown `~1.4.0`, the overrides
    // forced 1.2.13, and the bump only broke at build time
    latest = { vite: '8.4.2' };
    versions = { vite: ['8.3.8', '8.3.9', '8.4.0', '8.4.2'] };
    requires = {
      'vite@8.4.2': { rolldown: '~1.4.0' },
      'vite@8.4.0': { rolldown: '~1.4.0' },
      'vite@8.3.9': { rolldown: '1.2.13' },
    };
    await writePkg({
      name: 'root',
      devDependencies: { vite: '8.3.8' },
      overrides: { rolldown: '1.2.13' },
    });

    const out = captureStdout();
    try {
      await upgradeAllWorkspaces(ctx(), lookups);
    } finally {
      out.restore();
    }

    const pkg = await readPackageJson(dir);
    assert.equal(pkg?.devDependencies?.['vite'], '8.3.9');
    assert.ok(
      out
        .output()
        .includes(
          'vite held at 8.3.9, latest 8.4.2 is excluded by rolldown 1.2.13 forced by overrides, vite@8.4.2 needs ~1.4.0'
        )
    );
    // the pin itself is the user's call, it is never moved for the dependency
    assert.deepEqual(pkg?.['overrides'], { rolldown: '1.2.13' });
  });

  test('keeps a dependency when no newer release fits the override pin', async () => {
    latest = { vite: '8.4.2' };
    versions = { vite: ['8.3.8', '8.4.0', '8.4.2'] };
    requires = { 'vite@8.4.2': { rolldown: '~1.4.0' }, 'vite@8.4.0': { rolldown: '~1.4.0' } };
    await writePkg({
      name: 'root',
      devDependencies: { vite: '^8.3.8' },
      resolutions: { '**/rolldown': '1.2.13' },
    });

    const out = captureStdout();
    try {
      await upgradeAllWorkspaces(ctx(), lookups);
    } finally {
      out.restore();
    }

    const pkg = await readPackageJson(dir);
    assert.equal(pkg?.devDependencies?.['vite'], '^8.3.8');
    assert.ok(
      out.output().includes('vite held at 8.3.8, latest 8.4.2 is excluded by rolldown 1.2.13')
    );
  });

  test('bumps past an override pin the new release still fits', async () => {
    latest = { vite: '8.4.2' };
    versions = { vite: ['8.3.8', '8.4.2'] };
    requires = { 'vite@8.4.2': { rolldown: '^1.2.0' } };
    await writePkg({
      name: 'root',
      devDependencies: { vite: '8.3.8' },
      overrides: { rolldown: '1.2.13' },
    });

    await upgradeAllWorkspaces(ctx(), lookups);

    const pkg = await readPackageJson(dir);
    assert.equal(pkg?.devDependencies?.['vite'], '8.4.2');
  });

  test('only a concrete, repo-wide pin of an indirect package holds a dependency', async () => {
    // a pin on a direct dependency follows its bump, and a range-scoped key, a reference or a
    // range force nothing a dependency clashes with for certain
    latest = { vite: '8.4.2', rolldown: '1.4.0', esbuild: '0.28.0', lightningcss: '1.33.0' };
    versions = { vite: ['8.3.8', '8.4.2'], rolldown: ['1.2.13', '1.4.0'] };
    requires = {
      'vite@8.4.2': {
        rolldown: '~1.4.0',
        esbuild: '^0.28.0',
        lightningcss: '^1.33.0',
        picomatch: '^4.0.7',
      },
    };
    await writePkg({
      name: 'root',
      devDependencies: { vite: '8.3.8', rolldown: '1.2.13' },
      overrides: {
        rolldown: '1.2.13',
        'esbuild@0': '0.27.0',
        lightningcss: '$lightningcss',
        picomatch: '~4.0.0',
      },
    });

    await upgradeAllWorkspaces(ctx(), lookups);

    const pkg = await readPackageJson(dir);
    assert.equal(pkg?.devDependencies?.['vite'], '8.4.2');
  });

  test('a pnpm-workspace.yaml pin holds a dependency too', async () => {
    latest = { vite: '8.4.2' };
    versions = { vite: ['8.3.8', '8.4.2'] };
    requires = { 'vite@8.4.2': { rolldown: '~1.4.0' } };
    await writePkg({ name: 'root', devDependencies: { vite: '8.3.8' } });
    await writeFile(
      join(dir, 'pnpm-workspace.yaml'),
      ['overrides:', "  rolldown: '1.2.13' # dns polyfill breaks on 1.2.15", 'allowBuilds:'].join(
        '\n'
      )
    );

    await upgradeAllWorkspaces(ctx({ packageManager: PackageManager.Pnpm }), lookups);

    const pkg = await readPackageJson(dir);
    assert.equal(pkg?.devDependencies?.['vite'], '8.3.8');
  });

  test('caps on a wildcard/partial peer range', async () => {
    // `3.x` also carries no comparator — same silent-drop class as the hyphen range above.
    latest = { foo: '4.1.0', 'peer-pkg': '1.0.0' };
    versions = { foo: ['3.0.0', '3.7.2', '4.1.0'] };
    peers = { 'peer-pkg': { foo: '3.x' } };
    await writePkg({ name: 'root', dependencies: { foo: '^3.0.0', 'peer-pkg': '1.0.0' } });

    await upgradeAllWorkspaces(ctx(), lookups);

    const pkg = await readPackageJson(dir);
    assert.equal(pkg?.dependencies?.['foo'], '^3.7.2');
  });

  test('intersects OR-ranges from multiple peers correctly, order-independent', async () => {
    // Regression (estino/ui non-idempotent run): two deps peer `release-it` with OR-ranges.
    //   release-it-pnpm   → ^17 || ^18 || ^19   (forbids 20)
    //   conventional-...  → ^18 || ^19 || ^20
    // Correct intersection is ^18 || ^19 → max 19.x. String-joining these flips with operand
    // order and would let release-it jump to 20.2.1, breaking release-it-pnpm's peer.
    latest = {
      'release-it': '20.2.1',
      'release-it-pnpm': '4.6.6',
      '@release-it/conventional-changelog': '11.0.1',
    };
    versions = { 'release-it': ['19.2.4', '20.2.1'] };
    peers = {
      'release-it-pnpm': { 'release-it': '^17.0.0 || ^18.0.0 || ^19.0.0' },
      '@release-it/conventional-changelog': { 'release-it': '^18.0.0 || ^19.0.0 || ^20.0.0' },
    };
    await writePkg({
      name: 'root',
      devDependencies: {
        'release-it': '19.2.4',
        'release-it-pnpm': '4.6.6',
        '@release-it/conventional-changelog': '11.0.1',
      },
    });

    await upgradeAllWorkspaces(ctx(), lookups);

    const pkg = await readPackageJson(dir);
    // held at 19.x — the only version satisfying BOTH peers — never bumped to the forbidden 20.2.1
    assert.equal(pkg?.devDependencies?.['release-it'], '19.2.4');
  });

  test('honors a peer introduced by the version being bumped to (not the installed one)', async () => {
    // Regression (lit-utils ERESOLVE): the installed @enke.dev/lint has no typescript peer, but
    // the version being bumped to adds `typescript@6.0.3`. Peers must be read from the target
    // version so typescript is raised in the SAME run — not left stale for a second run to fix.
    latest = { typescript: '7.1.0', '@enke.dev/lint': '0.13.1' };
    versions = { typescript: ['5.9.3', '6.0.3', '7.1.0'] };
    peers = { '@enke.dev/lint': { typescript: '6.0.3' } }; // peer of the *target* 0.13.1
    await writePkg({
      name: 'root',
      devDependencies: { '@enke.dev/lint': '0.11.25', typescript: '5.9.3' },
    });
    // stale installed manifest: old lint, no typescript peer at all
    const lintDir = join(dir, 'node_modules', '@enke.dev', 'lint');
    await mkdir(lintDir, { recursive: true });
    await writeFile(
      join(lintDir, 'package.json'),
      `${JSON.stringify({ name: '@enke.dev/lint', version: '0.11.25' })}\n`
    );

    await upgradeAllWorkspaces(ctx(), lookups);

    const pkg = await readPackageJson(dir);
    // typescript raised to satisfy the target lint's peer, not held at 5.9.3 or bumped to 7.x
    assert.equal(pkg?.devDependencies?.['typescript'], '6.0.3');
    assert.equal(pkg?.devDependencies?.['@enke.dev/lint'], '0.13.1');
  });

  test('a peer cap never overrides a module-managed dependency', async () => {
    latest = { '@types/node': '24.0.0', '@enke.dev/lint': '0.13.1' };
    versions = { '@types/node': ['22.0.0', '24.0.0'] };
    peers = { '@enke.dev/lint': { '@types/node': '>=20 <23' } };
    await writePkg({
      name: 'root',
      devDependencies: { '@enke.dev/lint': '0.13.1', '@types/node': '24' },
    });

    await upgradeAllWorkspaces(ctx({ managedDependencies: new Set(['@types/node']) }), lookups);

    // types-node owns @types/node, so the peer cap leaves it entirely alone
    assert.equal((await readPackageJson(dir))?.devDependencies?.['@types/node'], '24');
  });

  test('skips module-managed dependencies', async () => {
    latest = { lit: '3.2.0', typescript: '5.9.0' };
    await writePkg({
      name: 'root',
      dependencies: { lit: '^3.0.0', typescript: '5.0.0' },
    });

    await upgradeAllWorkspaces(ctx({ managedDependencies: new Set(['typescript']) }), lookups);

    const pkg = await readPackageJson(dir);
    assert.equal(pkg?.dependencies?.['lit'], '^3.2.0');
    assert.equal(pkg?.dependencies?.['typescript'], '5.0.0');
  });

  test('leaves a spec untouched when the version is unresolvable', async () => {
    latest = { lit: null };
    await writePkg({ name: 'root', dependencies: { lit: '^3.0.0' } });

    await upgradeAllWorkspaces(ctx(), lookups);

    const pkg = await readPackageJson(dir);
    assert.equal(pkg?.dependencies?.['lit'], '^3.0.0');
  });

  test('bumps the root packageManager field to latest', async () => {
    latest = { pnpm: '9.1.0' };
    await writePkg({ name: 'root', packageManager: 'pnpm@8.0.0' });

    await upgradeAllWorkspaces(ctx(), lookups);

    const pkg = await readPackageJson(dir);
    assert.equal(pkg?.packageManager, 'pnpm@9.1.0');
  });

  test('leaves the packageManager field untouched when latest is unresolvable', async () => {
    latest = { pnpm: null };
    await writePkg({ name: 'root', packageManager: 'pnpm@8.0.0' });

    await upgradeAllWorkspaces(ctx(), lookups);

    assert.equal((await readPackageJson(dir))?.packageManager, 'pnpm@8.0.0');
  });

  test('never registry-bumps an npm packageManager field (owned by the npm module, tied to Node)', async () => {
    latest = { npm: '12.0.1' };
    await writePkg({ name: 'root', packageManager: 'npm@10.9.2' });

    await upgradeAllWorkspaces(ctx(), lookups);

    assert.equal((await readPackageJson(dir))?.packageManager, 'npm@10.9.2');
  });

  test('rewrites specs across every workspace member', async () => {
    latest = { lit: '3.2.0' };
    const memberA = await makeTempDir('ws-a');
    const memberB = await makeTempDir('ws-b');
    try {
      await writePackageJson(memberA, { name: 'a', dependencies: { lit: '^3.0.0' } });
      await writePackageJson(memberB, { name: 'b', dependencies: { lit: '~3.1.0' } });

      await upgradeAllWorkspaces(ctx({ workspaces: [memberA, memberB] }), lookups);

      assert.equal((await readPackageJson(memberA))?.dependencies?.['lit'], '^3.2.0');
      assert.equal((await readPackageJson(memberB))?.dependencies?.['lit'], '~3.2.0');
    } finally {
      await rm(memberA, { recursive: true, force: true });
      await rm(memberB, { recursive: true, force: true });
    }
  });

  test('dry-run reports intended work without mutating any manifest', async () => {
    latest = { lit: '3.2.0' };
    const original = `${JSON.stringify({ name: 'root', dependencies: { lit: '^3.0.0' } }, null, 2)}\n`;
    await writeFile(join(dir, 'package.json'), original);

    const out = captureStdout();
    try {
      await upgradeAllWorkspaces(ctx({ dryRun: true }), lookups);
    } finally {
      out.restore();
    }

    // manifest is unchanged and the plan is announced
    assert.equal(await readFile(join(dir, 'package.json'), 'utf8'), original);
    assert.ok(out.output().includes('resolve latest for 1 dependency(ies)'));
  });
});
