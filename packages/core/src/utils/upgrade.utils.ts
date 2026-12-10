import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { isLessThan, isValid, satisfies } from 'verkit';

import type { ModuleContext } from '../context/context.types.js';
import { allDependencies, pathExists, readPackageJson, writePackageJson } from './fs.utils.js';
import type { ReleaseAgeGate } from './npm-registry.utils.js';
import {
  dependenciesOf,
  latestEligibleVersion,
  maxSatisfyingRanges,
  peerDependenciesOf,
  viewTool,
} from './npm-registry.utils.js';
import { planLine, stepNote } from './output.utils.js';
import type { PackageJson } from './package.types.js';
import { isPinnable, isVersionRange, operatorOf } from './spec.utils.js';

const BUCKETS = [
  'dependencies',
  'devDependencies',
  'optionalDependencies',
  'peerDependencies',
] as const;

const CONCURRENCY = 8;

/**
 * The registry lookups the orchestrator needs. Defaults to the real, network-backed
 * implementations; tests inject offline stubs so the whole bump can be exercised without
 * a registry (and without module mocking, keeping the test runtime-agnostic).
 */
export interface RegistryLookups {
  latestVersion: (pkg: string, tool: string, cwd: string) => Promise<string | null>;
  maxSatisfyingRanges: (
    pkg: string,
    ranges: readonly string[],
    tool: string,
    cwd: string
  ) => Promise<string | null>;
  peerDependencies: (
    pkg: string,
    version: string,
    tool: string,
    cwd: string
  ) => Promise<Record<string, string>>;
  dependencies: (
    pkg: string,
    version: string,
    tool: string,
    cwd: string
  ) => Promise<Record<string, string>>;
}

/** A range capping a package's bump, and who declared it: a dependency (`name@version`, from its
 * peers), the manifest itself (its own range for the package) or an override pin, whose `cause`
 * then names the clash in place of the range. */
interface CapRange {
  range: string;
  by: string;
  cause?: string;
}

/** Most versions walked back for a dependency clashing with an override pin, before keeping it. */
const OVERRIDE_PIN_STEPS = 20;

/**
 * The real, network-backed lookups, bound to the repo's minimum-release-age gate so every
 * resolved version is one the subsequent install will actually accept.
 */
export function registryLookups(gate: ReleaseAgeGate): RegistryLookups {
  return {
    latestVersion: (pkg, tool, cwd) => latestEligibleVersion(pkg, tool, cwd, gate),
    maxSatisfyingRanges: (pkg, ranges, tool, cwd) =>
      maxSatisfyingRanges(pkg, ranges, tool, cwd, gate),
    peerDependencies: peerDependenciesOf,
    dependencies: dependenciesOf,
  };
}

async function collectPackages(ctx: ModuleContext): Promise<Map<string, PackageJson>> {
  const entries = await Promise.all(
    ctx.workspaces.map(async dir => [dir, await readPackageJson(dir)] as const)
  );
  return new Map(entries.filter((entry): entry is [string, PackageJson] => entry[1] !== null));
}

/** Unique bumpable dependency names across all manifests, minus module-managed ones. */
function collectNames(pkgs: Map<string, PackageJson>, managed: ReadonlySet<string>): string[] {
  const names = [...pkgs.values()]
    .flatMap(pkg => Object.entries(allDependencies(pkg)))
    .filter(([name, spec]) => !managed.has(name) && isPinnable(spec))
    .map(([name]) => name);
  return [...new Set(names)];
}

/** Every direct dependency name across all manifests (all buckets, managed included). */
function collectDependencyNames(pkgs: Map<string, PackageJson>): string[] {
  return [...new Set([...pkgs.values()].flatMap(pkg => Object.keys(allDependencies(pkg))))];
}

/** Fields through which a root manifest force-resolves a package version, per package manager. */
const OVERRIDE_FIELDS = ['overrides', 'resolutions'] as const;

/** The package an override key names: `**\/pkg` (yarn glob) and `pkg@1.x` (npm, scoped by range)
 * both mean `pkg`. */
function overrideKeyName(key: string): string {
  return key.replace(/^(\*\*\/)+/, '').replace(/(?<!^)@[^@]*$/, '');
}

/**
 * The package names an override tree force-resolves *repo-wide*: its top-level keys only. A nested
 * key - `{ "lit-tools": { "typescript": "6.0.3" } }` - scopes `typescript` to `lit-tools`' own
 * dependency and settles nothing for the rest of the repo, so it must not lift a peer cap on
 * `typescript`. That is exactly how a scoped pin once let `typescript` jump to 7.0 past the
 * `<6.1` peer of `typescript-eslint` and the `~6.0` one of the Nest CLI.
 */
function overriddenTopLevelNames(node: unknown): string[] {
  if (node === null || typeof node !== 'object') {
    return [];
  }
  return Object.keys(node as Record<string, unknown>).map(overrideKeyName);
}

/**
 * The entries (`name`, `spec`) under the `overrides:` block of a `pnpm-workspace.yaml` body. pnpm 11 dropped the
 * `pnpm` field in `package.json` ("no longer read by pnpm ... see the new home of each setting"),
 * so on current pnpm this file is the *only* place an override lives — miss it and every pnpm repo
 * silently keeps getting capped. Parsed line-wise like the `packages:` block in the workspace
 * detector rather than pulling in a YAML dependency: the block is a flat `name: spec` map.
 */
function parsePnpmOverrides(yaml: string): [string, string][] {
  return yaml.split('\n').reduce<{ inBlock: boolean; entries: [string, string][] }>(
    (state, raw) => {
      const line = raw.replace(/\s+$/, '');
      if (/^overrides:\s*$/.test(line)) {
        return { ...state, inBlock: true };
      }
      if (!state.inBlock || line.trim() === '' || line.trim().startsWith('#')) {
        return state;
      }
      const entry = line.match(/^\s+['"]?(@?[^'":]+)['"]?\s*:\s*['"]?([^'"#]*?)['"]?\s*(?:#.*)?$/);
      if (entry?.[1]) {
        state.entries.push([entry[1].trim(), entry[2]?.trim() ?? '']);
        return state;
      }
      // a next top-level key ends the block
      return /^\S/.test(line) ? { ...state, inBlock: false } : state;
    },
    { inBlock: false, entries: [] }
  ).entries;
}

/** The `pnpm-workspace.yaml` override entries of a repo, none without the file. */
async function pnpmWorkspaceOverrides(cwd: string): Promise<[string, string][]> {
  const workspaceFile = join(cwd, 'pnpm-workspace.yaml');
  return (await pathExists(workspaceFile))
    ? parsePnpmOverrides(await readFile(workspaceFile, 'utf8'))
    : [];
}

/**
 * Packages the repo force-resolves — npm/bun `overrides`, yarn `resolutions`, `pnpm.overrides`, or
 * the `overrides:` block of `pnpm-workspace.yaml`. Such an entry is a deliberate "this version wins
 * everywhere" statement, so a dependency's `peerDependencies` must not cap it: the repo has already
 * decided the conflict, and the installer honors the override rather than the peer.
 *
 * Without this, one dependency with a stale peer drags the whole repo backwards — an outdated
 * prettier plugin peering `3.0.0 - 3.8.x` pinned prettier to 3.8 across repos that explicitly
 * declared `overrides: { prettier: "$prettier" }` to stay on 3.9. Only cap *exemption* is implied;
 * the overridden package is still bumped to latest like any other.
 */
async function overriddenNames(cwd: string, root: PackageJson | undefined): Promise<Set<string>> {
  const yamlNames = (await pnpmWorkspaceOverrides(cwd)).map(([name]) => name);
  return new Set(
    [...overrideTrees(root).flatMap(overriddenTopLevelNames), ...yamlNames].filter(Boolean)
  );
}

/**
 * The versions the root manifest forces on packages the repo does not depend on directly, from
 * top-level override entries with an exact version (`"rolldown": "1.2.13"`). Such a pin stays
 * put whatever gets bumped, unlike one on a direct dependency, which follows it (see
 * {@link rewriteOverrideTree}). Range-scoped keys (`pkg@1.x`), references (`$pkg`), aliases and
 * ranges, `^`/`~` ones too, are left out: they force nothing a dependency could clash with for
 * certain.
 */
async function overridePins(
  cwd: string,
  root: PackageJson | undefined,
  direct: ReadonlySet<string>
): Promise<Map<string, string>> {
  const entries = [
    ...overrideTrees(root).flatMap(tree =>
      tree !== null && typeof tree === 'object' ? Object.entries(tree) : []
    ),
    ...(await pnpmWorkspaceOverrides(cwd)),
  ];
  return new Map(
    entries
      .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
      .filter(([key]) => !/(?<!^)@/.test(key.replace(/^(\*\*\/)+/, '')))
      .map(([key, spec]) => [overrideKeyName(key), spec] as const)
      .filter(([name, spec]) => !direct.has(name) && isValid(spec))
  );
}

/** The override trees a root manifest declares, across all three field spellings. */
function overrideTrees(root: PackageJson | undefined): unknown[] {
  if (!root) {
    return [];
  }
  const pnpm = (root['pnpm'] as { overrides?: unknown } | undefined)?.overrides;
  return [...OVERRIDE_FIELDS.map(field => root[field]), pnpm].filter(tree => tree !== undefined);
}

/**
 * Realign concrete version pins *inside* the override trees to the same target the dependency
 * buckets got. An override exists to force a version, so leaving it behind rots the pin: the repo
 * bumps prettier while its `overrides` still forces the release from months ago. A monorepo root
 * that only overrides (no dependency of its own) can't use the `$name` back-reference, so a
 * literal version is the only option there — and it has to be maintained.
 *
 * `resolved` is the version each package actually landed on across the manifests - the capped one
 * where a peer range applied - falling back to `latest` for packages no bucket carries. A pin
 * mirrors a dependency, so it must not outrun it: a scoped `typescript` override has to stay on
 * the 6.x the buckets were capped to, not jump to the 7.0 `latest`.
 *
 * Only string leaves that are pinnable and whose package resolved a version this run are touched;
 * `$name` references, ranges and unresolvable names are left exactly as authored.
 */
function rewriteOverrideTree(
  node: unknown,
  managed: ReadonlySet<string>,
  resolved: Map<string, string | null>
): boolean {
  if (node === null || typeof node !== 'object') {
    return false;
  }
  const tree = node as Record<string, unknown>;
  return Object.entries(tree).reduce((changed, [key, value]) => {
    const name = overrideKeyName(key);
    if (typeof value !== 'string') {
      return rewriteOverrideTree(value, managed, resolved) || changed;
    }
    const version = managed.has(name) || !isPinnable(value) ? null : resolved.get(name);
    if (!version) {
      return changed;
    }
    const next = `${operatorOf(value)}${version}`;
    if (next === value) {
      return changed;
    }
    tree[key] = next;
    return true;
  }, false);
}

/**
 * The version a direct dependency is moving to this run: the freshly-resolved `latest` when the
 * dependency is being bumped, otherwise the version currently installed under `node_modules`
 * (unchanged deps still declare peers in play). Null when neither is known — e.g. `latest` was
 * unresolvable, or the dep isn't installed.
 */
async function targetVersion(
  cwd: string,
  dep: string,
  latest: Map<string, string | null>
): Promise<string | null> {
  if (latest.has(dep)) {
    return latest.get(dep) ?? null;
  }
  return (await readPackageJson(join(cwd, 'node_modules', dep)))?.version ?? null;
}

/**
 * Version caps declared by dependencies' `peerDependencies`. A package the repo depends on may
 * constrain a shared dependency — e.g. `@enke.dev/lint` peer-pins `typescript` to `6.0.3` — and
 * bumping that dependency past the peer range would break the package. So we cap the bump to the
 * newest version satisfying *every* such peer range. The ranges are kept as a **list** (not joined
 * into one string): a peer like `^17 || ^18 || ^19` cannot be intersected with another OR-range by
 * space-joining — `A B || C` parses as `(A AND B) OR C`, so the result flips with operand order and
 * silently admits versions a peer forbids. {@link RegistryLookups.maxSatisfyingRanges} intersects
 * them correctly (AND across the list, `||` honored within each).
 *
 * Crucially, peers are read from the registry for the version each dependency is being bumped
 * *to* (see {@link targetVersion}), NOT from the stale manifest installed under `node_modules`.
 * A dep that grows a new peer in the version being installed (e.g. `@enke.dev/lint` adding a
 * `typescript@6.0.3` peer across a bump) is honored in the same run — otherwise the rewrite and
 * the subsequent install disagree and only a second run would converge. Peers in `exempt` (owned
 * by another module like `@types/node`, or force-resolved by the root manifest — see
 * {@link overriddenNames}) and non-version specs (`*`, tags, protocols) are ignored.
 */
async function collectPeerCaps(
  cwd: string,
  depNames: string[],
  latest: Map<string, string | null>,
  exempt: ReadonlySet<string>,
  tool: string,
  lookups: RegistryLookups
): Promise<Map<string, CapRange[]>> {
  const collected = new Map<string, CapRange[]>();
  await Promise.all(
    depNames.map(async dep => {
      const version = await targetVersion(cwd, dep, latest);
      if (!version) {
        return;
      }
      const peers = await lookups.peerDependencies(dep, version, tool, cwd);
      Object.entries(peers).forEach(([peer, range]) => {
        if (exempt.has(peer) || (!isPinnable(range) && !isVersionRange(range))) {
          return;
        }
        const caps = collected.get(peer) ?? collected.set(peer, []).get(peer) ?? [];
        caps.push({ range, by: `${dep}@${version}` });
      });
    })
  );
  return collected;
}

/** An override pin a dependency version clashes with: the pinned package, its pin, and the range
 * the dependency requires instead. */
interface PinClash {
  pkg: string;
  pin: string;
  range: string;
}

/** The first override pin `dep@version` requires another version of, through its `dependencies`. */
async function pinClash(
  dep: string,
  version: string,
  pins: ReadonlyMap<string, string>,
  tool: string,
  cwd: string,
  lookups: RegistryLookups
): Promise<PinClash | null> {
  const required = await lookups.dependencies(dep, version, tool, cwd);
  const clash = [...pins].find(([pkg, pin]) => {
    const range = required[pkg];
    return (
      range !== undefined && (isPinnable(range) || isVersionRange(range)) && !satisfies(pin, range)
    );
  });
  return clash ? { pkg: clash[0], pin: clash[1], range: required[clash[0]] ?? '' } : null;
}

/**
 * The newest version of `dep` between `floor` (excluded) and `upper` (excluded) whose
 * dependencies fit every override pin, walking down one release at a time; `floor` when none does
 * within {@link OVERRIDE_PIN_STEPS}: the repo stays on the version it runs on.
 */
async function newestFittingPins(
  dep: string,
  floor: string,
  upper: string,
  pins: ReadonlyMap<string, string>,
  tool: string,
  cwd: string,
  lookups: RegistryLookups,
  steps = OVERRIDE_PIN_STEPS
): Promise<string> {
  const candidate =
    steps > 0
      ? await lookups.maxSatisfyingRanges(dep, [`>${floor}`, `<${upper}`], tool, cwd)
      : null;
  if (!candidate) {
    return floor;
  }
  return (await pinClash(dep, candidate, pins, tool, cwd, lookups))
    ? newestFittingPins(dep, floor, candidate, pins, tool, cwd, lookups, steps - 1)
    : candidate;
}

/** The lowest concrete version `name` is pinned to across the manifests, null when it has none. */
function lowestPinned(pkgs: Map<string, PackageJson>, name: string): string | null {
  return [...pkgs.values()]
    .map(pkg => allDependencies(pkg)[name])
    .filter((spec): spec is string => spec !== undefined && isPinnable(spec))
    .map(spec => spec.replace(/^[\^~]/, ''))
    .reduce<string | null>((low, v) => (low === null || isLessThan(v, low) ? v : low), null);
}

/**
 * Caps from the override pins (see {@link overridePins}), paired with the peer caps: a dependency
 * whose bump requires another version of a pinned package than the pin is held at its newest
 * release still fitting the pin, as a peer range holds the package it names. Bumping past it puts
 * the dependency on a package version it does not support, which only the build then reports, as
 * vite 8.4 requiring rolldown `~1.4.0` while the overrides forced `1.2.13`. The hold releases once
 * the pin is moved or dropped.
 */
async function collectOverrideCaps(
  pkgs: Map<string, PackageJson>,
  names: string[],
  latest: Map<string, string | null>,
  pins: ReadonlyMap<string, string>,
  tool: string,
  cwd: string,
  lookups: RegistryLookups
): Promise<Map<string, CapRange[]>> {
  if (pins.size === 0) {
    return new Map();
  }
  const caps = await Promise.all(
    names.map(async name => {
      const target = latest.get(name);
      const floor = lowestPinned(pkgs, name);
      if (!target || !floor || !isLessThan(floor, target)) {
        return null;
      }
      const clash = await pinClash(name, target, pins, tool, cwd, lookups);
      if (!clash) {
        return null;
      }
      const fitting = await newestFittingPins(name, floor, target, pins, tool, cwd, lookups);
      const cause = `${clash.pkg} ${clash.pin} forced by overrides, ${name}@${target} needs ${clash.range}`;
      const cap: CapRange = { range: `<=${fitting}`, by: 'overrides', cause };
      return [name, [cap]] as [string, CapRange[]];
    })
  );
  return new Map(caps.filter(cap => cap !== null));
}

/** The caps a note names as cause: the clash for an override pin, else the range and its owner. */
function describeCaps(caps: CapRange[]): string {
  return caps.map(({ range, by, cause }) => cause ?? `${range} (${by})`).join(', ');
}

/**
 * Resolve latest versions for many packages with bounded concurrency: each lookup is
 * gated on the one `CONCURRENCY` slots earlier finishing, so at most `CONCURRENCY` run at
 * once and a freed slot is picked up immediately (no batch barrier).
 */
async function resolveLatest(
  names: string[],
  tool: string,
  cwd: string,
  lookups: RegistryLookups
): Promise<Map<string, string | null>> {
  const resolved: Promise<[string, string | null]>[] = [];
  names.forEach((name, index) => {
    const slot = index < CONCURRENCY ? Promise.resolve() : resolved[index - CONCURRENCY];
    resolved[index] = (slot ?? Promise.resolve()).then(
      async () => [name, await lookups.latestVersion(name, tool, cwd)] as [string, string | null]
    );
  });
  return new Map(await Promise.all(resolved));
}

/** Bump the root `packageManager` field (e.g. `pnpm@x`, `bun@x`) to latest. npm is excluded:
 * it isn't published/installed independently of Node, so its field is aligned to the npm that
 * ships with the pinned Node LTS by the npm package-manager module, not to registry-latest. A
 * `bun@x` field reuses the release the bun runtime module already resolved (when it ran), so the
 * field and `.bun-version` can't drift apart within one run. */
async function bumpPackageManagerField(
  ctx: ModuleContext,
  root: PackageJson | undefined,
  lookups: RegistryLookups
): Promise<void> {
  const match = root?.packageManager?.match(/^([a-z]+)@(.+)$/);
  const name = match?.[1];
  if (!root || !name || name === 'npm') {
    return;
  }
  const version =
    name === 'bun' && ctx.bunLatest
      ? ctx.bunLatest.version
      : await lookups.latestVersion(name, viewTool(ctx.packageManager), ctx.cwd);
  if (!version) {
    return;
  }
  const next = `${name}@${version}`;
  if (next !== root.packageManager) {
    root.packageManager = next;
    await writePackageJson(ctx.cwd, root);
  }
}

/** Rewrite every bumpable dependency spec across the workspace to latest. */
export async function upgradeAllWorkspaces(
  ctx: ModuleContext,
  lookups: RegistryLookups = registryLookups({
    policy: ctx.releaseAge,
    allowYoung: ctx.allowYoung,
  })
): Promise<void> {
  const managed = ctx.managedDependencies ?? new Set<string>();
  const pkgs = await collectPackages(ctx);
  const names = collectNames(pkgs, managed);

  if (ctx.dryRun) {
    planLine(`resolve latest for ${names.length} dependency(ies) across ${pkgs.size} manifest(s)`);
    planLine('rewrite package.json specs (preserving ^/~), bump packageManager field');
    return;
  }

  const tool = viewTool(ctx.packageManager);
  // Sequential: peer caps are read for the versions we're bumping *to*, so latest must resolve
  // first. A dep that adds a peer in its new version is then honored in this same run.
  const latest = await resolveLatest(names, tool, ctx.cwd, lookups);
  // A peer cap applies unless another module owns the package, or the root manifest force-resolves
  // it — an override already settles the conflict the peer range describes.
  const capExempt = new Set([...managed, ...(await overriddenNames(ctx.cwd, pkgs.get(ctx.cwd)))]);
  const dependencyNames = collectDependencyNames(pkgs);
  const peerCaps = await collectPeerCaps(
    ctx.cwd,
    dependencyNames,
    latest,
    capExempt,
    tool,
    lookups
  );
  // an override pin holds back the dependencies that need another version of it, like a peer
  const pins = await overridePins(ctx.cwd, pkgs.get(ctx.cwd), new Set(dependencyNames));
  const overrideCaps = await collectOverrideCaps(pkgs, names, latest, pins, tool, ctx.cwd, lookups);
  overrideCaps.forEach((caps, name) =>
    peerCaps.set(name, [...(peerCaps.get(name) ?? []), ...caps])
  );

  const root = pkgs.get(ctx.cwd);
  // The version each package landed on in any bucket, capped where a peer applied; the override
  // trees are realigned to these afterwards, so a pin follows its dependency rather than `latest`.
  const applied = new Map<string, string>();
  const heldBack = new Map<string, HeldBack>();
  const keptAhead = new Set<string>();
  const outsideCaps = new Map<string, OutsideCaps>();
  const specsChanged = new Map<string, boolean>();
  await Promise.all(
    [...pkgs].map(async ([dir, pkg]) => {
      specsChanged.set(
        dir,
        await rewriteSpecs(
          pkg,
          managed,
          latest,
          peerCaps,
          tool,
          ctx.cwd,
          lookups,
          applied,
          heldBack,
          keptAhead,
          outsideCaps
        )
      );
    })
  );
  ctx.keptAhead = [...keptAhead];
  // a cap silently keeping a package off `latest` looks like a bumper bug, so name its cause
  heldBack.forEach(({ version, latest: newest, caps }, name) =>
    stepNote(`${name} held at ${version}, latest ${newest} is excluded by ${describeCaps(caps)}`)
  );
  outsideCaps.forEach(({ version, caps }, name) =>
    stepNote(`${name} kept at ${version}, never lowered, though outside ${describeCaps(caps)}`)
  );
  // Override trees live in the root manifest only, whichever field spelling is used.
  const resolved = new Map<string, string | null>([...latest, ...applied]);
  const overridesChanged =
    root !== undefined &&
    overrideTrees(root)
      .map(tree => rewriteOverrideTree(tree, managed, resolved))
      .some(Boolean);
  await Promise.all(
    [...pkgs].map(async ([dir, pkg]) => {
      if (specsChanged.get(dir) || (pkg === root && overridesChanged)) {
        await writePackageJson(dir, pkg);
      }
    })
  );

  await bumpPackageManagerField(ctx, pkgs.get(ctx.cwd), lookups);
}

/**
 * Packages this manifest constrains via a self-declared compatibility range (e.g. an
 * optional peer `>=x <y`). A concrete spec for such a package is capped to the newest
 * version within its range rather than global latest — the range itself is left untouched.
 */
function cappedRanges(pkg: PackageJson, managed: ReadonlySet<string>): Map<string, string> {
  const caps = new Map<string, string>();
  BUCKETS.forEach(bucket => {
    const deps = pkg[bucket] as Record<string, string> | undefined;
    if (!deps) {
      return;
    }
    Object.entries(deps).forEach(([name, spec]) => {
      if (!managed.has(name) && !caps.has(name) && isVersionRange(spec)) {
        caps.set(name, spec);
      }
    });
  });
  return caps;
}

/** Rewrite every bumpable, unmanaged spec in `pkg` to its resolved target — global latest,
 * or the newest version satisfying its capping ranges when any apply. Caps are a range the
 * manifest itself declares for the package plus every `peerCaps` constraint from a dependency;
 * all are intersected (semver AND) by {@link RegistryLookups.maxSatisfyingRanges}. Returns true
 * if anything changed. `reduce` (not `some`) so every bucket + entry is visited. Every version an
 * entry ends up on - rewritten or deliberately kept - is recorded in `applied`, the lowest
 * winning when manifests disagree, so the override trees can follow the buckets. A pin kept
 * because it is ahead of its resolved target lands in `keptAhead`, and one kept although it
 * violates its caps in `outsideCaps` as well. */
async function rewriteSpecs(
  pkg: PackageJson,
  managed: ReadonlySet<string>,
  latest: Map<string, string | null>,
  peerCaps: ReadonlyMap<string, CapRange[]>,
  tool: string,
  cwd: string,
  lookups: RegistryLookups,
  applied: Map<string, string>,
  heldBack: Map<string, HeldBack>,
  keptAhead: Set<string>,
  outsideCaps: Map<string, OutsideCaps>
): Promise<boolean> {
  const present = allDependencies(pkg);
  // Collect every capping range per package as a list — never joined into one string (see
  // collectPeerCaps): the manifest's own self-declared range plus each dependency's peer range.
  const capSources = new Map<string, CapRange[]>();
  cappedRanges(pkg, managed).forEach((range, name) =>
    capSources.set(name, [{ range, by: pkg.name ?? 'manifest' }])
  );
  peerCaps.forEach((caps, name) => {
    if (!(name in present)) {
      return;
    }
    capSources.set(name, [...(capSources.get(name) ?? []), ...caps]);
  });
  const capRanges = new Map(
    [...capSources].map(([name, caps]) => [name, [...new Set(caps.map(({ range }) => range))]])
  );
  const capped = new Map(
    await Promise.all(
      [...capRanges].map(
        async ([name, ranges]) =>
          [name, await lookups.maxSatisfyingRanges(name, ranges, tool, cwd)] as const
      )
    )
  );

  return BUCKETS.reduce((bucketChanged, bucket) => {
    const deps = pkg[bucket] as Record<string, string> | undefined;
    if (!deps) {
      return bucketChanged;
    }
    const entryChanged = Object.entries(deps).reduce((acc, [name, spec]) => {
      if (managed.has(name) || !isPinnable(spec)) {
        return acc;
      }
      const capped_ = capRanges.has(name);
      const version = capped_ ? capped.get(name) : latest.get(name);
      if (!version) {
        return acc;
      }
      // Never walk a pin *backwards*:
      //  - plain path: the `latest` dist-tag can trail a pinned prerelease (e.g.
      //    `vitepress@2.0.0-alpha.13` while `latest` is `1.6.4`, the alpha under the `next` tag).
      //  - capped path: a pin satisfying the caps, typically a prerelease the stable-only cap
      //    resolution skipped, stays. One violating them stays too, reported: the repo already
      //    runs on it, and lowering it can break more than the peer mismatch does (a codegen
      //    plugin's peer took urql graphcache from 9 back to 7, which the urql core 6 in use
      //    does not work with).
      const current = spec.replace(/^[\^~]/, '');
      if (isValid(current) && isLessThan(version, current)) {
        const violated = (capSources.get(name) ?? []).filter(
          ({ range }) => !satisfies(current, range)
        );
        if (capped_ && violated.length > 0) {
          outsideCaps.set(name, { version: current, caps: violated });
        }
        recordApplied(applied, name, current);
        recordHeldBack(heldBack, name, current, latest.get(name), capSources.get(name));
        keptAhead.add(name);
        return acc;
      }
      recordApplied(applied, name, version);
      recordHeldBack(heldBack, name, version, latest.get(name), capSources.get(name));
      const next = `${operatorOf(spec)}${version}`;
      if (next === spec) {
        return acc;
      }
      deps[name] = next;
      return true;
    }, false);
    return bucketChanged || entryChanged;
  }, false);
}

/** A package kept on a version its caps exclude, with the caps it fails. */
interface OutsideCaps {
  version: string;
  caps: CapRange[];
}

/** A package a cap kept below `latest`, with the caps `latest` fails. */
interface HeldBack {
  version: string;
  latest: string;
  caps: CapRange[];
}

/** Remember a capped package landing below `latest`, keeping only the caps that exclude it: those
 * are the cause, the others would have allowed `latest`. The lowest version wins, like
 * {@link recordApplied}. */
function recordHeldBack(
  heldBack: Map<string, HeldBack>,
  name: string,
  version: string,
  newest: string | null | undefined,
  caps: CapRange[] | undefined
): void {
  if (!caps || !newest || !isValid(newest) || !isLessThan(version, newest)) {
    return;
  }
  const previous = heldBack.get(name);
  if (previous && !isLessThan(version, previous.version)) {
    return;
  }
  const excluding = caps.filter(({ range }) => !satisfies(newest, range));
  if (excluding.length > 0) {
    heldBack.set(name, { version, latest: newest, caps: excluding });
  }
}

/** Remember the version `name` landed on; when manifests disagree the lowest (most constrained) wins. */
function recordApplied(applied: Map<string, string>, name: string, version: string): void {
  const previous = applied.get(name);
  if (previous === undefined || isLessThan(version, previous)) {
    applied.set(name, version);
  }
}
