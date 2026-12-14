<p align="center">
  <img src="https://cdn.jsdelivr.net/npm/@enke.dev/bumper/assets/icon/icon.png" alt="bumper" width="128" />
</p>

# Bumper

Central, module-based repo updater that detects a repo's runtime + package manager and bumps everything: Node LTS,
`@types/node`, the Bun release + `@types/bun`, all dependencies, the package manager itself, GitHub
Actions pins, Node and Bun versions in Docker/Compose files, and other base-image tags referenced
there.

## tl;dr

```sh
# install bumper via shell script
curl -fsSL https://raw.githubusercontent.com/enke-dev/bumper/main/install.sh | sh
# run bumper
bmpr update -c

# or invoke bumper directly in the current repo without installing
npx @enke.dev/bumper update         # with npm
pnpm dlx @enke.dev/bumper update    # with pnpm
bunx --bun @enke.dev/bumper update  # with Bun, no Node needed
```

Works across **node/pnpm**, **node/npm** and **bun** repos, single-package or monorepo.

Dependencies are bumped by resolving each package's latest version via the repo's own package
manager (`pnpm view` / `npm view`, so private scoped registries + `.npmrc` auth just work),
rewriting `package.json` specs (preserving `^`/`~`), then letting the package manager reinstall.

Bumps are **peer-aware**: before rewriting, bumper reads the `peerDependencies` of every direct
dependency — for the version it's about to bump _to_, resolved from the registry rather than the
stale one in `node_modules` — and caps each shared dependency to the newest version still
satisfying every declared peer range. So a preset that peer-pins `typescript` to `6.0.3`
(e.g. [`@enke.dev/lint`](https://www.npmjs.com/package/@enke.dev/lint)) holds `typescript` at
`6.0.3` instead of jumping to a newer major that would break the preset — no per-repo config
needed, the declaration lives in the dependency itself. Because the peers are read for the target
version, a peer newly introduced (or changed) by that bump is honored in the **same run** — no
second pass needed to converge.

A package held below `latest` this way is reported with the cause, e.g. `@enke.dev/lit-utils held
at 0.6.3, latest 0.7.0 is excluded by ^0.6.2 (@optiscaners/ui.components@0.65.0)`: such a hold
releases once the capping dependency widens its peer range, `--min-release-age` has no say in it.

A cap never lowers a version though: a package already outside a peer range stays where it is,
reported as e.g. `foo kept at 3.9.9, never lowered, though outside >=1 <3 (peer-pkg@1.0.0)`. The
repo runs on that version, and walking it back can break more than the peer mismatch does.

An **override pin** holds back the same way, the other way round. When the root manifest forces
an exact version of a package the repo doesn't depend on directly (`"overrides": { "rolldown":
"1.2.13" }`, `resolutions`, `pnpm.overrides` or `pnpm-workspace.yaml`), a dependency whose bump
`dependencies` requires another version of it is held at its newest release that still fits the
pin, reported as e.g. `vite held at 8.3.9, latest 8.4.2 is excluded by rolldown 1.2.13 forced by
overrides, vite@8.4.2 needs ~1.4.0`. Bumping past it would run the dependency on a version it
doesn't support, which only the build reports. The pin itself is never moved, it's the repo's
call: the hold releases once the pin is raised or dropped. Pins of direct dependencies follow
their bump instead, and ranges, `$references` and range-scoped keys (`pkg@1.x`) pin nothing.

> **Note** — most network runs through subprocesses (`curl` for the Node dist index, `pnpm`/`npm
view` for versions, `actions-up` via `bunx`), so private-registry auth is handled by the tools
> that own it — the repo's own `.npmrc` just works. The `docker-images` feature is the exception: it
> talks to container registries directly over HTTPS (OCI Distribution API), reading credentials
> from `~/.docker/config.json` (populated by `docker login` locally, `docker/login-action` in CI).

## Install

Published publicly to [npm](https://www.npmjs.com/package/@enke.dev/bumper) as `@enke.dev/bumper`
(a single bundled JS file, `dist/cli.mjs`, running on **Node ≥22** _or_ **Bun**), and as
**self-contained binaries** per platform on the [GitHub releases](https://github.com/enke-dev/bumper/releases)
(the Bun runtime embedded — no local Node/Bun needed).

### Standalone binary (no runtime needed)

Downloads the binary matching your platform from the latest release into `~/.local/bin`
(override with `BUMPER_INSTALL_DIR`):

```sh
curl -fsSL https://raw.githubusercontent.com/enke-dev/bumper/main/install.sh | sh
```

Then invoke `bmpr` directly. Handy when the local Node is too old for the JS bin.

Keep it current with `bmpr upgrade` — it downloads the latest release for your platform and
replaces the running binary in place (re-running `install.sh` works too). A package-manager
install ignores this and is upgraded through that manager instead (the command says so and prints
the global-install command). During `bumper update` an out-of-date binary is flagged with the same
`bumper upgrade` hint rather than a package-manager one.

### Run without installing

Use your package manager's runner to fetch + execute the latest version on the fly:

```sh
npx           @enke.dev/bumper …   # npm
pnpm dlx      @enke.dev/bumper …   # pnpm
bunx --bun    @enke.dev/bumper …   # bun (--bun forces the Bun runtime, no Node needed)
```

### Install globally

```sh
npm  install -g @enke.dev/bumper
pnpm add     -g @enke.dev/bumper
bun  add     -g @enke.dev/bumper
```

Then invoke `bumper` (or `bmpr`) directly.

### From source

Requires [Bun](https://bun.sh) to build.

```sh
bun install     # installs deps + builds ./packages/cli/dist/cli.mjs (prepare hook)
bun run cli …   # run the CLI straight from source, no build needed
bun run dev     # manage GUI with hot reload on 127.0.0.1:2010 (starts `manage` from source on 2011)
```

To get a global `bumper` on your `PATH` from the working tree (e.g. to dogfood it in other
repos), build and link once:

```sh
bun run build            # refresh ./packages/cli/dist/cli.mjs
cd packages/cli && bun link  # symlinks it into ~/.bun/bin (on PATH for a standard Bun install)
```

The link tracks `packages/cli/dist/cli.mjs` live — re-run `bun run build` to update what `bumper` executes;
no need to link again. `bun link` writes the platform-appropriate shim, so this works on Windows too.

## Usage

```sh
bumper                        # no command → shows help
bumper help                   # show help (also: bumper --help, -h)
bumper version                # print the installed version (also: bumper --version, -v)
bumper detect                 # show context + applicable modules for the cwd
bumper detect /path --json    # machine-readable detection
bumper update                 # run every applicable module, in order
bumper update /path/to/repo   # target another repo (defaults to cwd)
bumper manage [path]          # local GUI for cascading updates across many repos (Bun only)
bumper upgrade                # update the bumper binary itself (standalone install only)
```

`bumper version` (or `--version` / `-v`) prints the bare version number and nothing else — no
banner, no decoration — so it can be consumed by scripts.

Every other invocation prints a one-line `bumper v<version>` banner (suppressed under `--json`). During
`update`, bumper also checks the registry for a newer release of itself — the lookup runs
concurrently with the module work, so it adds no perceptible latency — and, if one exists, prints a
hint with the install command afterwards. The check is silent when offline/unresolvable. Skip it
for a single run with `--skip-update-check`, or disable it globally by setting `skipVersionCheck`
in `~/.bumperrc` (top level, next to `repos`).

### Flags

All flags apply to `bumper update`; `--json` is `detect`-only and `--ignore-config` applies to
both. Repeatable flags are given several times — one value each, no comma-separated lists.

| Flag                     | Repeatable | What it does                                                                                 |
| ------------------------ | :--------: | -------------------------------------------------------------------------------------------- |
| `--dry-run`              |     no     | Print every intended step, change nothing on disk.                                           |
| `--commit`, `-c`         |     no     | After updating, commit the changes as `chore: update dependencies` with a summary.           |
| `--format`, `-f`         |     no     | Run the repo's `format` script, or fall back to `eslint --fix` / `prettier --write`.         |
| `--approve`, `-a`        |     no     | Approve scripts via `pnpm approve-builds --all` or `npm approve-scripts --all`.              |
| `--only <id>`            |    yes     | Run **only** the named module(s); everything else is skipped.                                |
| `--skip <id>`            |    yes     | Run everything **except** the named module(s).                                               |
| `--exclude`, `-e <path>` |    yes     | Skip a repo-relative path this run only, without editing config (see [Excludes](#excludes)). |
| `--ignore-config`        |     no     | Ignore `~/.bumperrc` for this run — auto-detect everything, read + write nothing.            |
| `--min-release-age <s>`  |     no     | Only resolve versions published at least `<s>` seconds ago; `0` disables the cooldown.       |
| `--allow-young <pkg>`    |    yes     | Let one package resolve past the cooldown; see [Minimum release age](#minimum-release-age).  |
| `--run-scripts`          |     no     | Install without `--ignore-scripts`; see [Install scripts](#install-scripts).                 |
| `--json`                 |     no     | `detect` only — emit machine-readable detection output.                                      |

`--only` and `--skip` take module ids from the [Modules](#modules) table (`node`, `bun-runtime`,
`types-node`, `tsconfig-node`, `types-bun`, `bun`, `npm`, `pnpm`, `cargo`, `tauri`, `docker-node`, `devcontainer-node`, `docker-bun`, `docker-images`,
`github-actions`, `github-version-files`).

```sh
bumper update --dry-run                               # preview, no writes
bumper update --only node,pnpm                        # just the Node runtime + pnpm modules
bumper update --skip github-actions                   # everything but the actions pinner
bumper update --exclude examples                      # skip a path this run, without editing config
bumper update --exclude examples --exclude fixtures   # repeat the flag for several
bumper update --ignore-config                         # ignore stored excludes/toggles, pure auto-detect
bumper update --min-release-age 604800                # only resolve versions at least a week old
bumper update --commit                                # update, then commit with a summary
bumper update --commit --format                       # update, format, then commit everything
bumper update --commit --approve                      # update, approve scripts, then commit everything
bumper update -c -f -a                                # shorthand for all three
```

With `--commit` (`-c`), bumper runs all requested steps in order — update, approve, format — then
stages everything and commits as `chore: update dependencies` with a markdown body grouping what
changed — dependency specs (`old → new`), the `packageManager` field, the Node/Bun version pins,
and GitHub Action pins, with any other touched files listed by path. The changes are read back from
git after the full run, so the summary reflects exactly what landed. Skipped (with a note) when the
target isn't a git repo, when nothing changed, or under `--dry-run`.

`--approve` (`-a`) runs the package manager's bulk script-approval command —
`pnpm approve-builds --all` for pnpm, `npm approve-scripts --all` for npm (skipped for bun and
older managers that don't support the command). Runs before the formatter and before the commit.

`--format` (`-f`) runs the repo's own `format` npm script when one exists; otherwise it falls back
to `eslint --fix .` or `prettier --write .`, whichever binary is found first in the local
`node_modules/.bin` or on `PATH`. Runs after approve and before the commit. The formatter's edits
are **scoped to files the update touched** — in a git repo, changes it makes to any other file are
reverted afterwards (and files it creates removed), so skipped modules and excluded paths stay
untouched and the commit carries no unrelated reformat noise.

`--ignore-config` bypasses `~/.bumperrc` completely: no entry is read for the target repo and, for
an unknown repo, none is written. Stored excludes and module toggles are skipped — use it to run
exactly what auto-detection finds, or to preview a repo without persisting a default entry.

### Minimum release age

Package managers can quarantine freshly published releases as a supply-chain guard: bun's
`bunfig.toml` (`[install] minimumReleaseAge`, in **seconds**), pnpm's `pnpm-workspace.yaml`
(`minimumReleaseAge`, in **minutes** — and enabled by default at 1440 from pnpm 11). An install
then refuses any version published inside that window:

```
error: Version "@release-it/conventional-changelog@12.0.2" was published within minimum release age of 86400 seconds
```

bumper reads that setting before resolving anything and **stays inside the cooldown**: every
dependency lands on the newest version that already cleared it, instead of on a `latest` the
install would reject. The `minimumReleaseAgeExcludes` / `minimumReleaseAgeExclude` allowlists are
honored too (`name`, `@scope/*` and `name@range` entries), and the run prints the cooldown it
detected:

```
Resolving versions at least 86400s old (bunfig.toml)
```

pnpm's surrounding semantics are mirrored rather than reinvented, so a bump resolves what pnpm
itself would:

| pnpm setting                         | Default                            | What bumper does                                                                                                                                      |
| ------------------------------------ | ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `minimumReleaseAge`                  | `1440` minutes from pnpm 11        | Resolve inside the cooldown.                                                                                                                          |
| `minimumReleaseAgeExclude`           | _(none)_                           | Exempt package, applied per name/glob/version.                                                                                                        |
| `minimumReleaseAgeStrict`            | `true` if configured, else `false` | Strict: leave the dependency untouched when nothing cleared the cooldown. Non-strict: bump to the blocked version, which is what pnpm resolves there. |
| `minimumReleaseAgeIgnoreMissingTime` | `true`                             | A version the registry reports no publish time for passes (or is blocked when `false`).                                                               |

So a pnpm repo that never configured anything keeps installing exactly as pnpm would — the built-in
cooldown is non-strict — while one that opted in gets the strict treatment it asked for. bun has no
equivalent knobs and simply errors on a blocked version, so its gate is always strict with missing
times ignored.

`--min-release-age <seconds>` overrides the detected value — pass a larger one to be stricter than
the repo's own policy, or `0` to resolve plain `latest` again. bun's install is run with the same
value (`--minimum-release-age`), so it accepts what bumper resolved; pnpm's install keeps its own
gate, which fails on a version younger than that. An explicit value is strict. npm has no equivalent setting, so npm repos are never gated. Without a cooldown, resolution
makes no extra registry calls.

`bumper detect` reports the gate it found, in both the human and the `--json` output:

```sh
bumper detect --json | jq .releaseAge
# { "seconds": 86400, "excludes": [], "strict": false, "ignoreMissingTime": true, "source": "pnpm 11 default" }
```

#### Actions

`actions-up` holds back action releases younger than a day on its own. An explicit
`--min-release-age` replaces that (as `--min-age`, in days), so `0` pins the newest release; the
package manager's cooldown doesn't apply to actions.

#### Crates

The `cargo` module holds crates to the same cooldown, through cargo's own gate
(`registry.global-min-publish-age`, cargo 1.100 and newer): bumper hands it the detected value as
`CARGO_REGISTRY_GLOBAL_MIN_PUBLISH_AGE`, unless you set a crates.io publish age yourself, in the
environment, in a `.cargo/config.toml` between the crate and the repo root or in
`$CARGO_HOME/config.toml`. Without either (an npm repo, or a Rust one without a package manager,
and no `--min-release-age`) crates update ungated. An older cargo only warns about the setting and
resolves without it, so with a cooldown in force bumper refuses to run on one
(`rustup update stable`).

A full `cargo update` under the gate rolls every locked version younger than the cooldown back. So
bumper runs it as a dry run only and then updates just the crates that move forward
(`cargo update -p name@version …`), keeping young versions someone locked on purpose. Updates stay
inside the ranges of the `Cargo.toml`s, a new major remains a manual edit, and so do git
dependencies. A `Cargo.toml` requiring a crate younger than the cooldown fails cargo's whole
resolve, so that crate dir is skipped with a note until it clears.

The `tauri` feature owns the crates of a tauri app's exactly pinned JavaScript packages: the cargo
update leaves them alone, and the feature locks them after the package manager pinned the
packages. Each `tauri-plugin-*` crate follows the version of its `@tauri-apps/plugin-*` package: a
plugin's JavaScript and Rust side exchange IPC payloads, so a pair apart breaks at runtime
(`@tauri-apps/plugin-http` 2.9 sends bytes a 2.6 crate rejects). The `tauri` crate is versioned
apart from `@tauri-apps/api` and takes the newest release of its minor, the one the tauri CLI
requires ("Found version mismatched Tauri packages"). It stays inside the cooldown too: a version
younger than it gives way to the next older fitting one, or the lock is kept for a later run. A
`Cargo.toml` requirement the version falls below keeps the lock as well, with a note. tauri
releases its crates in step, so a version cargo can't lock alone (tauri 2.13 needs a
`tauri-utils` the locked `tauri-plugin` 2.7 rules out) is retried with the shared `tauri-plugin`
crate and every plugin crate still behind its package unlocked along. Only plugins whose own
alignment is yet to run move along: the `tauri` crate is aligned first and never moves with a
plugin, and a plugin already kept stays kept. Unlocked crates take the newest release cargo
allows, which may pass their package; such a crate is brought back onto its package right away,
and if it won't go, the whole retry is undone, so no crate moved along is left ahead of its
package. Nor does a retry take an unlocked crate back below its lock, as the cooldown would for a
young version locked on purpose: the retry is undone and tried again with that crate kept. If the
retry doesn't settle it either, the next older fitting version is tried, alone first again, and
a lock that doesn't fit its package is kept with a note once none locks. A cargo failure other
than these refusals still fails the run.

#### Consuming your own fresh releases (`--allow-young`)

The cooldown also bites when a repo should pick up a version _you_ just published from another
repo. `--allow-young <pkg>` (repeatable) lets exactly that package resolve past the gate, and keeps
the subsequent install working: for **pnpm** bumper writes a version-pinned rule
(`'@scope/pkg@1.2.3'`, merged into an existing union) into `minimumReleaseAgeExclude` in
`pnpm-workspace.yaml` — pnpm re-checks the lockfile against the cooldown on every install, so the rule
has to be committed alongside — and prunes pinned versions that have since cleared the cooldown. For
**bun**, whose `bunfig.toml` excludes are plain names and permanent, the install exempts the
package for this run only (`--minimum-release-age-excludes`, bun 1.4.4 and newer, along with the
repo's own excludes, as the flag replaces their list); its dependencies stay gated, and
`--frozen-lockfile` keeps the versions afterwards. `bumper manage` passes the flag automatically.

A pin someone set while it was still inside the cooldown gets the same treatment without the flag:
bumper never walks a pin back, and its clean install re-resolves without a lockfile, which the gate
would refuse. Such pins are found by their publish time and handled like `--allow-young` packages.

### Install scripts

bumper installs with `--ignore-scripts`: only the resolved lockfile matters, and lifecycle scripts
routinely fail in a bare CI checkout (missing tokens, unbuilt `dist`). Afterwards it runs the
scripts of the approved dependencies, best-effort, so `node_modules` ends up as a plain install
leaves it (pnpm's own `postinstall`, for one, swaps its placeholder bin for the native binary):
`npm rebuild` of the packages in `allowScripts` after approving, and for pnpm a `pnpm rebuild`
before approving, which also lets `approve-builds` see the builds the install skipped. The root's
own scripts stay skipped. A repo whose lockfile depends
on a hook opts in with `--run-scripts` (`runScripts` in `~/.bumperrc`, `run-scripts` in the action):
the install then runs every script a plain install runs, the root `preinstall`, `postinstall` and
`prepare` as well as the dependency scripts the package manager trusts (bun's `trustedDependencies`,
pnpm's `allowBuilds`, every one for npm). The typical case is a root `preinstall` generating a
workspace package from a dependency's version: the first of the two installs runs the hook, the
second resolves the package it regenerated. Scripts then run with whatever the install can reach,
in the action the push token in the git config and a registry token in `~/.npmrc`. A `prepare`
installing git hooks (husky) installs them in the action's checkout too, so bumper's own commit
runs them, a pre-commit `lint-staged` included, as it does locally.

## Manage

`bumper manage [path]` scans every git repository under a folder (default `~/Projects`, nested
`owner/repo` layouts included), serves a local GUI and runs cascading updates: each repo gets
`bumper update -afc`, then its configured checks, then — once you confirm, or right away with
`push` set — a push to its configured branch, and — for repos that publish a package — a wait until
the registry lists the new version, so the dependents that follow actually pick it up.

```sh
bumper manage                 # scan ~/Projects, open the GUI in the browser
bumper manage ~/work --port 2011 --no-open
```

- **Stages.** Repos are grouped by dependency stage, derived from the package names other repos in
  the folder publish (private manifests never produce). Cycles and names published by several repos
  are shown as diagnostics instead of edges.
- **Selection.** Each checkbox selects only its repo; nothing cascades on its own. An unselected repo
  whose selected upstream changes is flagged _upstream changes_; the arrow button selects a repo
  together with its dependents. A footer under the list offers _Toggle all_ (selects every repo, or clears the selection when all are selected; with a filter, only the matching ones).
- **Run.** Repos start as soon as their selected upstreams are done, in parallel where possible. A
  failed repo blocks its dependents, which offer _Retry_ and _Run anyway_ (consume whatever is
  published); a repo waiting for its release offers _Skip waiting_. The run belongs to the server
  process — reloading the browser doesn't stop it.
- **Push.** Nothing is pushed unasked: after the checks a repo holds its commit as _awaiting push_
  and offers _Push_ or _Keep local_ (ends its run unpushed; dependents start anyway). Its dependents
  wait for that decision. The `push` setting skips the hold for repos you trust.
- **Minimum release age.** Dependents receive the upstream packages as `--allow-young` (see
  [Minimum release age](#minimum-release-age)), so a freshly released version is consumed without
  lifting the cooldown for anything else. _Ignore minimum release age_ extends that to every
  upstream producer, selected or not.
- **Dry run.** The arrow next to _Update_ switches the button to _Dry run_: `bumper update
--dry-run` in each selected repo, in stage order, on the branch it is on: no fetch, checkout,
  commit, checks or push. The log shows what an update would change.
- **Settings.** The gear opens the repo's `~/.bumperrc` entry: excludes, push branch (an existing
  one or a custom name created from the current branch), checks (script names run through the
  package manager, anything else through the shell), push automatically, wait-for-release, and
  module overrides. Repos
  without an entry run with bumper's defaults.
- **Diagnostics.** Unsupported repos (no manifest, yarn), dirty work tree, behind
  the remote (with a _Fast-forward_ button: `git pull --ff-only`), missing registry credentials,
  graph cycles and ambiguous producers.

`manage` needs the Bun runtime: the standalone binary has it built in, an npm install runs it via
`bunx --bun @enke.dev/bumper manage`. Every other command works on Node as well. The server binds
to `127.0.0.1` with a random port and a per-process token in the URL, so nothing else on the
machine (or a page in another tab) can drive it.

## Modules

Each concern is a self-detecting, self-updating unit behind a common `Module` interface, in one of
three families (mirrored by the `modules/` folder layout): **runtimes**, **package-managers** and
**features**. The update procedure just runs every module whose detector matches, in registry order
— runtimes first (pin versions), then dependency-pinning features, then package managers install (crates included),
then the `tauri` feature aligns crates with the JavaScript packages just pinned, then the remaining
file-rewriting features:

| id                     | kind            | detects                                                                                                                               | does                                                                                                                                                                                                                                   |
| ---------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `node`                 | runtime         | node runtime / `.node-version`                                                                                                        | install latest LTS via fnm/asdf, write `.node-version` + any `.nvmrc`, align `engines.node`, `devEngines.runtime` and node in any `.tool-versions` / `mise.toml`                                                                       |
| `bun-runtime`          | runtime         | bun runtime / `.bun-version`                                                                                                          | resolve latest Bun release, write `.bun-version` (root + members that pin one), align `engines.bun`, `devEngines` entries naming bun and bun in any `.tool-versions` / `mise.toml`                                                     |
| `types-node`           | feature         | `@types/node` in any package                                                                                                          | pin spec to exact latest in the Node LTS major line                                                                                                                                                                                    |
| `tsconfig-node`        | feature         | `@tsconfig/node<major>` in any package                                                                                                | swap an older base for the Node LTS major one, in the manifests and every `tsconfig*.json` that extends it                                                                                                                             |
| `types-bun`            | feature         | `@types/bun` in any package                                                                                                           | pin spec to the newest `@types/bun` not exceeding the pinned Bun release (the exact match when published)                                                                                                                              |
| `bun`                  | package-manager | bun packageManager / lockfile                                                                                                         | self-upgrade, bump specs + `bun@x` packageManager field to the pinned release, reinstall                                                                                                                                               |
| `npm`                  | package-manager | npm packageManager / lockfile                                                                                                         | bump specs to latest, clean reinstall, `approve-scripts --all`, `rebuild` approved                                                                                                                                                     |
| `pnpm`                 | package-manager | pnpm packageManager / lockfile                                                                                                        | self-update, bump specs to latest, clean reinstall, `rebuild`, `approve-builds --all`                                                                                                                                                  |
| `cargo`                | package-manager | `Cargo.lock` beside a `Cargo.toml`                                                                                                    | refresh the lockfile within the `Cargo.toml` ranges and the release age (cargo ≥ 1.100), moving crates forward only, see [Crates](#crates)                                                                                             |
| `tauri`                | feature         | exact `@tauri-apps/plugin-*` / `@tauri-apps/api` pins in the package holding a cargo dir                                              | lock each `tauri-plugin-*` crate to its JavaScript package's version, the `tauri` crate to the newest of `@tauri-apps/api`'s minor, see [Crates](#crates); a major apart is reported                                                   |
| `docker-node`          | feature         | `Dockerfile*` / `compose*.yaml`                                                                                                       | align `node:<ver>` / `NODE_VERSION=` to LTS                                                                                                                                                                                            |
| `devcontainer-node`    | feature         | a node image / feature in `.devcontainer.json` / `.devcontainer/[*/]devcontainer.json`, or a node devcontainer image in a Docker file | align the `typescript-node`/`javascript-node` image major (only to a published tag; owns these images) and the node feature's `version` to LTS                                                                                         |
| `github-version-files` | feature         | `actions/setup-node` / `oven-sh/setup-bun` / `pnpm/action-setup` with a hand-written version, and the pin to read                     | point setup-node/setup-bun at `.node-version` / `.bun-version` (`*-version-file`), drop pnpm's `version` so it reads `packageManager`; expressions, lists, `canary`, steps ahead of `actions/checkout` and `# bumper: skip` lines stay |
| `docker-bun`           | feature         | `oven/bun:` / `BUN_VERSION=` in a Docker/Compose file                                                                                 | align `oven/bun:<ver>` / `BUN_VERSION=` to the pinned Bun release                                                                                                                                                                      |
| `docker-images`        | feature         | `Dockerfile*` / `compose*.yaml`                                                                                                       | bump other base-image tags to newest (same variant + precision), repinning any digest, via the OCI registry API (Docker Hub, GHCR, …); `# bumper: skip` holds one                                                                      |
| `github-actions`       | feature         | `.github/workflows/*.y{a,}ml`                                                                                                         | pin actions via `actions-up`                                                                                                                                                                                                           |

Adding a concern = adding one module (`*.runtime.ts` / `*.package-manager.ts` / `*.feature.ts`)
implementing the `Module` interface and registering it. `bumper detect` exposes per-module
detection, so a later multi-step CLI or GUI can build on top of the same registry.

## GitHub Action

The composite action at the repo root runs `bumper update --commit`, pushes the result to a
dedicated branch, and opens (or updates) a pull request — no local installation needed. Drop it
into a scheduled workflow in any target repo. In a repo with a `Cargo.lock` it also installs a
minimal stable Rust toolchain through the runner's rustup, for the `cargo` module.

### Minimal setup

Create `.github/workflows/update-dependencies.yml` in your repo:

```yaml
name: update dependencies

on:
  schedule:
    - cron: '0 6 * * 1' # every Monday at 06:00 UTC
  workflow_dispatch: # also allow manual runs

jobs:
  update-dependencies:
    runs-on: ubuntu-latest
    permissions:
      contents: write # push the update branch
      pull-requests: write # open the PR
    steps:
      - uses: enke-dev/bumper@main
        with:
          base: main
```

The job needs `contents: write` (to push the update branch) and `pull-requests: write` (to open
the PR), as shown above.

> **Prerequisite** — GitHub disables Actions-authored PRs by default. Enable **Settings → Actions →
> General → Workflow permissions → "Allow GitHub Actions to create and approve pull requests"**
> (also settable org-wide). Without it the branch is still pushed, but PR creation fails with
> `GitHub Actions is not permitted to create or approve pull requests`.
> Alternatively, pass a PAT or GitHub App token via the
> [`token`](#inputs) input, which bypasses the setting **and** lets the resulting PR trigger your
> other `pull_request` workflows (a bot's default `GITHUB_TOKEN` won't).

### Inputs

All inputs are optional.

| Input             | Default                      | Description                                                                                                                |
| ----------------- | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `base`            | repository default branch    | Base branch for the PR.                                                                                                    |
| `branch`          | `chore/bumper-update`        | Branch name used for the update commit and PR.                                                                             |
| `pr-title`        | `chore: update dependencies` | Title of the created or updated PR.                                                                                        |
| `pr-labels`       | _(none)_                     | Comma-separated labels to apply to the PR (labels must already exist in the repo).                                         |
| `only`            | _(all modules)_              | Run only the listed module ids (comma-separated, e.g. `node,pnpm`).                                                        |
| `skip`            | _(none)_                     | Skip the listed module ids (comma-separated, e.g. `docker-node`).                                                          |
| `exclude`         | _(none)_                     | Space-separated repo-relative paths to exclude (e.g. `examples fixtures`).                                                 |
| `min-release-age` | _(package manager's own)_    | Only resolve versions published at least N seconds ago (see [Minimum release age](#minimum-release-age)); `0` disables.    |
| `format`          | `true`                       | Run the repo's formatter after the update (equivalent to `--format` / `-f`).                                               |
| `approve`         | `true`                       | Approve install scripts after the update, pnpm/npm only (equivalent to `--approve` / `-a`).                                |
| `run-scripts`     | `false`                      | Install with lifecycle scripts (equivalent to `--run-scripts`); see [Install scripts](#install-scripts).                   |
| `token`           | `${{ github.token }}`        | Token used to push the branch and open the PR (pass a PAT/app token to have the PR trigger other workflows).               |
| `setup`           | _(none)_                     | Shell command run before bumper, e.g. `bun run setup` for a workspace the root `preinstall` generates on a fresh checkout. |

Module ids are the values from the `id` column in the [Modules](#modules) table.

> **Note** — the default `GITHUB_TOKEN` can't push changes to `.github/workflows/*` (that needs the
> `workflows` scope), so with it the modules editing workflows (`github-actions`,
> `github-version-files`) are skipped. Provide a PAT/app token via `token` to have them run. The
> formatter respects the skip: its edits to workflow files are reverted, not committed.

> **Note** — the action runs the bumper release its own ref carries: pin the action (to a tag or
> commit) and the CLI stays on that release; `@main` follows the latest one. Installs run without
> lifecycle scripts unless `run-scripts` is on (see [Install scripts](#install-scripts)). bumper scans
> the workspaces before installing, so on a fresh checkout a workspace a hook generates still needs
> the `setup` input.

### Outputs

| Output      | Description                                                    |
| ----------- | -------------------------------------------------------------- |
| `updated`   | `true` when bumper produced a new commit, otherwise `false`.   |
| `branch`    | The update branch name.                                        |
| `base`      | The resolved base branch.                                      |
| `pr-number` | The created or updated PR number (empty when nothing changed). |

### Running steps afterwards

Because it's a step-level action, add your own steps in the same job — they run after the PR is
created. Use the outputs to gate them:

```yaml
jobs:
  update-dependencies:
    runs-on: ubuntu-latest
    permissions:
      contents: write
      pull-requests: write
    steps:
      - id: bump
        uses: enke-dev/bumper@main
        with:
          base: main
      - if: steps.bump.outputs.updated == 'true'
        run: echo "Opened PR #${{ steps.bump.outputs.pr-number }}"
```

### Full example

```yaml
name: update dependencies

on:
  schedule:
    - cron: '0 6 * * 1'
  workflow_dispatch:

jobs:
  update-dependencies:
    runs-on: ubuntu-latest
    permissions:
      contents: write
      pull-requests: write
    steps:
      - uses: enke-dev/bumper@main
        with:
          base: main
          branch: chore/bumper-update
          pr-title: 'chore: update dependencies'
          pr-labels: 'dependencies,automated'
          skip: docker-node
          exclude: examples fixtures
```

## Config (`~/.bumperrc`)

Path-scoped overrides. Running in an unknown repo auto-detects everything and persists a default
entry, so the next run is already scoped:

```jsonc
{
  "skipVersionCheck": true, // global: silence the update self-version check (default: check)
  "repos": {
    "/absolute/path/to/repository": {
      "exclude": ["packages/vendored-pkg"], // repo-relative paths skipped everywhere (see below)
      "runScripts": false, // install with lifecycle scripts, like --run-scripts (default: skipped)
      "modules": { "docker-node": false }, // explicit per-module on/off overrides, keyed by module id
      "branch": "chore/deps", // manage: branch to commit to and push (default: the current one)
      "checks": ["lint", "test"], // manage: run after the update, before the push
      "push": false, // manage: push without asking once the checks pass (default: ask)
      "waitForRelease": true, // manage: wait for the registry release before dependents start
    },
  },
}
```

A stored `modules` toggle is authoritative: `docker-node: false` disables that module even where its
files exist, `true` forces it on. Modules with no entry fall back to auto-detection.

```sh
bumper config list
bumper config get                              # current repo (path defaults to cwd)
bumper config get /path/to/repo                # another repo
bumper config set exclude packages/a packages/b  # current repo
bumper config set runScripts true                 # install with lifecycle scripts
bumper config set /path/to/repo modules.docker-node false
bumper config set branch chore/deps               # manage: push branch ("-" removes it)
bumper config set checks lint test                # manage: checks, in order
bumper config set push true                       # manage: push without asking
bumper config set waitForRelease false
```

`get` and `set` default the path to the current repo — omit it to configure where you're standing.
For `set` a leading config key (`exclude`, `runScripts`, `modules.<id>`, `branch`, `checks`, `push`,
`waitForRelease`) is
what signals the path was omitted.

`bumper detect` marks anything the config drives — a forced module shows `(config: on|off)`, a
stored `exclude` shows `(from config)` — with a footer pointing at the `config set` to change it and
`--ignore-config` to bypass. Run `bumper detect --ignore-config` to see what pure auto-detection
would do.

### Excludes

`exclude` is a list of repo-relative paths (an exact dir/file or any descendant) that bumper
leaves alone. It applies **uniformly**:

- workspace members under an excluded path are dropped from every workspace operation, and
- every file-discovering module (e.g. `docker-node`, which globs `**/Dockerfile*`) skips matches under
  an excluded path — so vendored packages, fixtures, or example projects used for testing are
  never rewritten.

Persist it with `config set … exclude` (space-separated paths, replacing the stored list), or pass
`--exclude <path>` on a single `update` run to add paths for that run only (repeat the flag for
several, merged with the stored list, not saved). The common case: a repo whose own `examples/` are
self-applied test fixtures —

```sh
bumper config set /path/to/repo exclude examples   # always skip
bumper update --exclude examples                   # skip just this run
```

> Modules that read a single fixed file at the repo root (`github-actions`, the package managers)
> are unaffected — `exclude` targets subpaths, and the root is never excluded.

### Holding a single line

`exclude` skips whole files. To hold a single image or version pin, put a `# bumper: skip` comment
(`// bumper: skip` in a devcontainer config) on the line directly above it — a reason may follow,
the comment is matched case-insensitively:

```yaml
services:
  directus:
    # bumper: skip - must match prod's version
    image: directus/directus:11.17.4
```

```dockerfile
# bumper: skip
FROM postgres:16
```

For `docker-images`, the comment holds that ref throughout the file, since a bump rewrites every
occurrence of a ref. `docker-node` and `docker-bun` honor it too, but per line: a skip comment
above a `FROM node:…` / `image: oven/bun:…` or an `ARG NODE_VERSION=` / `BUN_VERSION=` line keeps
just that line off the pinned runtime:

```dockerfile
FROM node:24 AS app
# bumper: skip - legacy worker
FROM node:20 AS worker
```

In workflows, `github-version-files` leaves a `node-version:` / `bun-version:` / pnpm `version:`
line below a skip comment as written, e.g. a job testing the oldest supported Node:

```yaml
- uses: actions/setup-node@v6
  with:
    # bumper: skip - oldest supported node
    node-version: 20
```

The actions themselves are pinned by `actions-up`, which brings its own ignore comments
(`# actions-up-ignore` on a `uses:` line, `# actions-up-ignore-next-line` above it, …).
