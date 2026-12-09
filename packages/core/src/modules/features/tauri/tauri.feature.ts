import { readFile, writeFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

import { getMajor, getMinor, isLessThan, isStable, isValid, sortReversed } from 'verkit';

import {
  assertPublishAgeSupport,
  cargoGate,
  findCargoDirs,
  parseCargoLock,
  publishedCrateVersions,
  resolverConflict,
  tooNewCrate,
  unmetRequirement,
} from '../../../utils/cargo.utils.js';
import { execOk } from '../../../utils/exec.utils.js';
import { allDependencies, readPackageJson } from '../../../utils/fs.utils.js';
import { planLine, stepNote } from '../../../utils/output.utils.js';
import type { PackageJson } from '../../../utils/package.types.js';
import { operatorOf } from '../../../utils/spec.utils.js';
import type { Module, ModuleContext } from '../../module.types.js';
import { ModuleKind } from '../../module.types.js';

const PLUGIN_PACKAGE = /^@tauri-apps\/plugin-(.+)$/;
const CORE_PACKAGE = '@tauri-apps/api';
/** The crate every plugin crate builds on, released in step with the core crate. */
const PLUGIN_CRATE = 'tauri-plugin';

/** A tauri JavaScript package and the crate it talks to over IPC. */
interface CratePair {
  pkg: string;
  /** The version the JavaScript package is pinned to. */
  version: string;
  crate: string;
  /**
   * How closely the crate follows: a plugin's crate shares its package's version, the core
   * `tauri` crate is versioned apart from `@tauri-apps/api` and only shares its minor, the one
   * the tauri CLI requires ("Found version mismatched Tauri packages").
   */
  match: 'version' | 'minor';
}

/** A cargo dir and the pairs of the JavaScript package it belongs to. */
interface TauriTarget {
  dir: string;
  pairs: CratePair[];
}

/**
 * The tauri packages a package pins, paired with their crates (`@tauri-apps/plugin-http` ↔
 * `tauri-plugin-http`, `@tauri-apps/api` ↔ `tauri`). Only exact pins: a range doesn't say which
 * version is installed. The core pair comes first, wherever the manifest lists it: plugin crates
 * follow the core's release, and a plugin's conflict must never move the core along.
 */
function cratePairs(pkg: PackageJson | null): CratePair[] {
  return Object.entries(pkg ? allDependencies(pkg) : {})
    .flatMap(([name, spec]) => {
      const suffix = PLUGIN_PACKAGE.exec(name)?.[1];
      const crate = name === CORE_PACKAGE ? 'tauri' : suffix && `tauri-plugin-${suffix}`;
      const match = name === CORE_PACKAGE ? 'minor' : 'version';
      return crate && operatorOf(spec) === '' && isValid(spec)
        ? [{ pkg: name, version: spec, crate, match } as const]
        : [];
    })
    .sort((a, b) => Number(b.match === 'minor') - Number(a.match === 'minor'));
}

/** Each cargo dir with the pairs of the workspace package it lives in (the deepest one). */
async function tauriTargets(ctx: ModuleContext): Promise<TauriTarget[]> {
  const deepestFirst = [...ctx.workspaces].sort((a, b) => b.length - a.length);
  const packages = new Map(
    await Promise.all(ctx.workspaces.map(async dir => [dir, await readPackageJson(dir)] as const))
  );
  return (await findCargoDirs(ctx))
    .map(dir => {
      const owner = deepestFirst.find(ws => dir === ws || dir.startsWith(`${ws}${sep}`));
      return { dir, pairs: cratePairs(owner ? (packages.get(owner) ?? null) : null) };
    })
    .filter(target => target.pairs.length > 0);
}

/** The crates.io versions of a crate locked in a target's lockfile, read fresh: each
 * `cargo update` before may have moved them. */
async function lockedVersions(target: TauriTarget, name: string): Promise<string[]> {
  const lock = parseCargoLock(await readFile(join(target.dir, 'Cargo.lock'), 'utf8'));
  return lock.filter(crate => crate.cratesIo && crate.name === name).map(crate => crate.version);
}

/** The locked version sharing the package's major, the one a lock can pair, if any. */
function pairedVersion(locked: string[], pair: CratePair): string | undefined {
  return locked.find(version => getMajor(version) === getMajor(pair.version));
}

/**
 * The locked crates a pair's lock moves along when cargo can't settle it alone: tauri releases its
 * core and plugin crates in step (tauri 2.13 wants a `tauri-utils` only `tauri-plugin` 2.8 accepts,
 * and a plugin's new release follows the core's gtk), so the shared plugin crate and every plugin
 * crate still behind its package are unlocked with it. Only pairs yet to run move along: the core
 * crate runs first and so never moves with a plugin, and a pair that already ran and was kept
 * stays kept.
 */
async function companions(target: TauriTarget, pair: CratePair): Promise<Along> {
  const behind = await Promise.all(
    target.pairs.slice(target.pairs.indexOf(pair) + 1).map(async other => {
      const current = pairedVersion(await lockedVersions(target, other.crate), other);
      return current !== undefined && isLessThan(current, other.version)
        ? [{ pair: other, spec: `${other.crate}@${current}` }]
        : [];
    })
  );
  const shared = await lockedVersions(target, PLUGIN_CRATE);
  return {
    pairs: behind.flat().map(({ pair: other }) => other),
    specs: [
      ...behind.flat().map(({ spec }) => spec),
      ...shared.map(version => `${PLUGIN_CRATE}@${version}`),
    ],
  };
}

/**
 * The specs among `specs` whose crate a retry took back below its lock: unlocked under the
 * cooldown, cargo resolves to the newest release old enough, so a young version someone locked on
 * purpose (or with `--allow-young`) would quietly go back.
 */
async function wentBack(target: TauriTarget, specs: string[]): Promise<string[]> {
  const lock = parseCargoLock(await readFile(join(target.dir, 'Cargo.lock'), 'utf8'));
  return specs.filter(spec => {
    const at = spec.lastIndexOf('@');
    const [name, version] = [spec.slice(0, at), spec.slice(at + 1)];
    const now = lock
      .filter(crate => crate.cratesIo && crate.name === name)
      .map(crate => crate.version)
      .filter(locked => getMajor(locked) === getMajor(version));
    return now.length > 0 && now.every(locked => isLessThan(locked, version));
  });
}

/**
 * Bring the plugin crates a retry moved along back onto their package where cargo took them past
 * it: an unlocked crate takes the newest release cargo allows, and a plugin crate ahead of its
 * package breaks the IPC it shares with it. Returns the first that won't go back, with why, as
 * the cause for a note, or null once none is ahead. A cargo failure it can't read still throws.
 */
async function settleAlong(job: LockJob, pairs: CratePair[]): Promise<string | null> {
  return pairs.reduce<Promise<string | null>>(async (before, other) => {
    const failed = await before;
    if (failed !== null) {
      return failed;
    }
    const current = pairedVersion(await lockedVersions(job.target, other.crate), other);
    if (current === undefined || !isLessThan(other.version, current)) {
      return null;
    }
    const past = `${other.crate} past ${other.pkg} ${other.version}`;
    const published = await job.deps.versionsOf(other.crate).catch(() => null);
    if (published === null) {
      return `${past} (crates.io index unreachable)`;
    }
    const fitting = fittingVersions(published, other)[0];
    if (fitting === undefined) {
      return `${past} (no fitting ${other.crate} on crates.io)`;
    }
    const refusal = await attempt(job, ['-p', `${other.crate}@${current}`, '--precise', fitting]);
    if (refusal === null) {
      return null;
    }
    if ('young' in refusal) {
      return `${past} (${fitting} younger than the release age)`;
    }
    return 'held' in refusal ? `${past} (${refusal.held} rules out ${fitting})` : past;
  }, Promise.resolve(null));
}

/**
 * The stable versions of a pair's crate that fit its package, best first: a plugin's crate up to
 * the package's version (a plugin release can skip one side, then the newest below has to do),
 * the core crate anywhere within the package's minor.
 */
export function fittingVersions(published: string[], pair: CratePair): string[] {
  const fits = (version: string) =>
    isStable(version) &&
    getMajor(version) === getMajor(pair.version) &&
    (pair.match === 'minor'
      ? getMinor(version) === getMinor(pair.version)
      : !isLessThan(pair.version, version));
  return sortReversed(published.filter(fits));
}

/** Lookups the feature makes, injectable for tests. */
export interface TauriDeps {
  run: typeof execOk;
  versionsOf: (crate: string) => Promise<string[]>;
}

/** One crate to lock, and where. */
interface LockJob {
  target: TauriTarget;
  pair: CratePair;
  /** The locked version the candidates replace. */
  current: string;
  env: Record<string, string>;
  deps: TauriDeps;
  label: string;
  /** The current lock already fits the package; newer candidates are only an upgrade. */
  fits: boolean;
  /** Set while retrying a candidate cargo couldn't lock alone: the crates unlocked with it. */
  along?: Along | undefined;
}

/** The crates a retry unlocks along: the plugin pairs among them, and every `-p` spec. */
interface Along {
  pairs: CratePair[];
  specs: string[];
}

/** Why cargo refused an update: a crate too young for the cooldown, one it couldn't settle with
 * the rest of the lock, or a manifest requirement the version falls outside of. */
type Refusal = { young: string } | { conflict: string } | { held: string };

/** The crates cargo refused candidates over on the way, by cause. */
interface Refused {
  young: string[];
  conflicts: string[];
}

/** Read a cargo failure, or null when it is none of the refusals the feature works around. */
function refusalOf(message: string): Refusal | null {
  const young = tooNewCrate(message);
  if (young !== null) {
    return { young };
  }
  const held = unmetRequirement(message);
  if (held !== null) {
    return { held };
  }
  const conflict = resolverConflict(message);
  return conflict === null ? null : { conflict };
}

/** Run one `cargo update` in the job's dir: null once it locked, the refusal otherwise. Any other
 * failure throws, as it says something is broken rather than not yet possible. */
async function attempt(job: LockJob, args: string[]): Promise<Refusal | null> {
  return job.deps.run(['cargo', 'update', ...args], { cwd: job.target.dir, env: job.env }).then(
    () => null,
    (error: unknown) => {
      const refusal = refusalOf(error instanceof Error ? error.message : String(error));
      if (refusal === null) {
        throw error;
      }
      return refusal;
    }
  );
}

/** The note for a lock kept after every candidate was refused. */
function keptNote(job: LockJob, refused: Refused): string {
  const { pair, current, label } = job;
  const fitting = `${label}: ${pair.crate} fitting ${pair.pkg} ${pair.version}`;
  const unique = (crates: string[]) => [...new Set(crates)];
  if (refused.conflicts.length > 0) {
    return `${fitting} conflicts with the lock over ${unique(refused.conflicts).join(', ')}, kept ${current} (run \`cargo update -p ${pair.crate} --precise <version>\` by hand for cargo's reasons)`;
  }
  const others = unique(refused.young).filter(crate => crate !== '' && crate !== pair.crate);
  const cause = others.length > 0 ? ` (cargo refused ${others.join(', ')})` : '';
  return `${fitting} is younger than the release age${cause}, kept ${current}`;
}

/**
 * Lock the crate to the first of `versions` cargo lets through. Each candidate is tried alone
 * first, then once more with the crates it needs moved along (see {@link companions}).
 * `refused` collects why cargo turned candidates down on the way: crates too young for the
 * cooldown (often a dependency released along with the candidate, sometimes one the manifest
 * requires anyway), or ones it couldn't settle with the rest of the lock.
 */
async function lockFirst(
  job: LockJob,
  versions: string[],
  refused: Refused = { young: [], conflicts: [] }
): Promise<void> {
  const [version] = versions;
  if (version === undefined) {
    // a fitting lock missing a newer patch is no mismatch worth a note
    if (!job.fits) {
      stepNote(keptNote(job, refused));
    }
    return;
  }
  const lockFile = join(job.target.dir, 'Cargo.lock');
  // what a retry restores when the crates it moved along can't be settled
  const retry =
    job.along === undefined ? null : { along: job.along, before: await readFile(lockFile, 'utf8') };
  const spec = `${job.pair.crate}@${job.current}`;
  // cargo applies `--precise` to the first `-p` only and unlocks the others, so `spec` leads
  const unlock = (job.along?.specs ?? []).flatMap(crate => ['-p', crate]);
  const refusal = await attempt(job, ['-p', spec, '--precise', version, ...unlock]);
  if (refusal === null) {
    if (retry !== null) {
      await settleRetry(job, versions, refused, retry);
    }
    return;
  }
  if ('held' in refusal) {
    stepNote(
      `${job.label}: ${refusal.held} rules out ${job.pair.crate} ${version}, kept ${job.current}`
    );
    return;
  }
  await afterRefusal(job, versions, refused, refusal);
}

/**
 * Check what a retry that locked did to the crates it moved along. One it took back below its
 * lock (the cooldown does that to a young version locked on purpose) undoes the retry, which goes
 * again with that crate kept; one it took past its package is brought back onto it, else the
 * retry is undone and the candidate counts as refused.
 */
async function settleRetry(
  job: LockJob,
  versions: string[],
  refused: Refused,
  { along, before }: { along: Along; before: string }
): Promise<void> {
  const lockFile = join(job.target.dir, 'Cargo.lock');
  const back = await wentBack(job.target, along.specs);
  if (back.length > 0) {
    await writeFile(lockFile, before);
    const kept = (spec: string) => back.includes(spec);
    const rest: Along = {
      pairs: along.pairs.filter(other => !back.some(spec => spec.startsWith(`${other.crate}@`))),
      specs: along.specs.filter(spec => !kept(spec)),
    };
    if (rest.specs.length > 0) {
      await lockFirst({ ...job, along: rest }, versions, refused);
      return;
    }
    const cause = back.map(spec => spec.replace('@', ' going back from ')).join(', ');
    await afterRefusal(job, versions, refused, { conflict: cause });
    return;
  }
  const unsettled = await settleAlong(job, along.pairs);
  if (unsettled !== null) {
    // a crate left past its package breaks at runtime, so the whole retry is undone
    await writeFile(lockFile, before);
    await afterRefusal(job, versions, refused, { conflict: unsettled });
  }
}

/** Go on after cargo refused the first of `versions`: a conflict alone is retried with the crates
 * it needs moved along, anything else moves on to the next older candidate, tried alone again. */
async function afterRefusal(
  job: LockJob,
  versions: string[],
  refused: Refused,
  refusal: { young: string } | { conflict: string }
): Promise<void> {
  const older = { ...job, along: undefined };
  const rest = versions.slice(1);
  if ('young' in refusal) {
    await lockFirst(older, rest, { ...refused, young: [...refused.young, refusal.young] });
    return;
  }
  if (job.along === undefined) {
    const along = await companions(job.target, job.pair);
    if (along.specs.length > 0) {
      await lockFirst({ ...job, along }, versions, refused);
      return;
    }
  }
  await lockFirst(older, rest, { ...refused, conflicts: [...refused.conflicts, refusal.conflict] });
}

/** Lock one crate to the version of its JavaScript package, or the closest that fits. */
async function alignPair(
  ctx: ModuleContext,
  target: TauriTarget,
  pair: CratePair,
  locked: string[],
  env: Record<string, string>,
  deps: TauriDeps
): Promise<void> {
  const label = relative(ctx.cwd, target.dir) || '.';
  const current = pairedVersion(locked, pair);
  if (current === undefined) {
    // a major apart needs a manifest edit, not a lock
    stepNote(
      `${label}: ${pair.crate} ${locked.join(', ')} is a major apart from ${pair.pkg} ${pair.version}, upgrade by hand`
    );
    return;
  }
  if (pair.match === 'version' && current === pair.version) {
    return;
  }

  const published = await deps.versionsOf(pair.crate).catch(() => null);
  if (published === null) {
    stepNote(`${label}: crates.io index unreachable for ${pair.crate}, kept ${current}`);
    return;
  }
  const fitting = fittingVersions(published, pair);
  const best = fitting[0];
  if (best === undefined) {
    stepNote(
      `${label}: no ${pair.crate} on crates.io fits ${pair.pkg} ${pair.version}, kept ${current}`
    );
    return;
  }
  if (pair.match === 'version' && best !== pair.version && best !== current) {
    stepNote(`${label}: no ${pair.crate} ${pair.version} on crates.io, newest below is ${best}`);
  }
  // only what beats the current lock: a fitting current one stays unless a newer one passes
  const at = fitting.indexOf(current);
  const candidates = at === -1 ? fitting : fitting.slice(0, at);
  if (candidates.length === 0) {
    return;
  }
  if (ctx.dryRun) {
    planLine(`align ${pair.crate} ${current} with ${pair.pkg} ${pair.version} in ${label}`);
    return;
  }
  // a plugin crate fits only on its package's version, which returned above
  const fits = pair.match === 'minor' && at !== -1;
  await lockFirst({ target, pair, current, env, deps, label, fits }, candidates);
}

/** The feature's update, with cargo and the crates.io index injectable for tests. */
export async function updateTauri(
  ctx: ModuleContext,
  deps: TauriDeps = {
    run: execOk,
    versionsOf: crate => publishedCrateVersions(crate),
  }
): Promise<void> {
  const targets = await tauriTargets(ctx);
  // sequential: each `cargo update` rewrites the lockfile the next one reads
  await targets.reduce(async (previous, target) => {
    await previous;
    const { env, gated } = await cargoGate(ctx, target.dir);
    if (gated && !ctx.dryRun) {
      // in the dir, as rustup picks the toolchain by it
      await assertPublishAgeSupport(deps.run, target.dir);
    }
    await target.pairs.reduce(async (before, pair) => {
      await before;
      const locked = await lockedVersions(target, pair.crate);
      if (locked.length > 0) {
        await alignPair(ctx, target, pair, locked, env, deps);
      }
    }, Promise.resolve());
  }, Promise.resolve());
}

export const tauriFeature: Module = {
  kind: ModuleKind.Feature,
  id: 'tauri',
  title: 'Align tauri crates with their JavaScript packages',
  async isUsed(ctx) {
    const toggle = ctx.config.modules['tauri'];
    if (toggle !== undefined) {
      return toggle;
    }
    return (await tauriTargets(ctx)).length > 0;
  },
  // only crates the feature can lock: one a major apart is left to the cargo update
  async managedCrates(ctx) {
    const owned = await Promise.all(
      (await tauriTargets(ctx)).flatMap(target =>
        target.pairs.map(async pair =>
          pairedVersion(await lockedVersions(target, pair.crate), pair) === undefined
            ? null
            : pair.crate
        )
      )
    );
    return [...new Set(owned.filter((crate): crate is string => crate !== null))];
  },
  update: ctx => updateTauri(ctx),
};
