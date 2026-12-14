# @enke.dev/bumper

## [0.22.1](https://github.com/enke-dev/bumper/compare/0.22.0...0.22.1) (2026-12-14)

### Bug Fixes

* **core:** run approved install scripts after the clean install ([339a803](https://github.com/enke-dev/bumper/commit/339a8030707db9e10ecf3d9a95cfc4c1016da0dc))

# [0.22.0](https://github.com/enke-dev/bumper/compare/0.21.4...0.22.0) (2026-12-10)

### Features

* **core:** hold dependencies that clash with an override pin ([6af4522](https://github.com/enke-dev/bumper/commit/6af4522a9cbb64bfdd1d0d1f41431cb66eb5c171))

## [0.21.4](https://github.com/enke-dev/bumper/compare/0.21.3...0.21.4) (2026-12-09)

### Bug Fixes

* **core:** unlock tauri plugin crates along with a conflicting lock ([64e585a](https://github.com/enke-dev/bumper/commit/64e585a2e6f3766c7d73f4cda6dbfa1d592f3093))

## [0.21.3](https://github.com/enke-dev/bumper/compare/0.21.2...0.21.3) (2026-11-25)

### Bug Fixes

* **core:** never lower a version for a peer cap ([3c45ffc](https://github.com/enke-dev/bumper/commit/3c45ffcbb2542800f1c34d86702beea9ac6da10c))

## [0.21.2](https://github.com/enke-dev/bumper/compare/0.21.1...0.21.2) (2026-11-24)

### Bug Fixes

* **core:** hand an explicit release age to actions-up ([09f3e28](https://github.com/enke-dev/bumper/commit/09f3e28fd344f265f32391f72078b81499ceb0a1))

## [0.21.1](https://github.com/enke-dev/bumper/compare/0.21.0...0.21.1) (2026-11-24)

# [0.21.0](https://github.com/enke-dev/bumper/compare/0.20.0...0.21.0) (2026-11-24)

### Bug Fixes

* **core:** accept a pin younger than the cooldown on the clean install ([42ff113](https://github.com/enke-dev/bumper/commit/42ff113ec430691f2991f4da7fd02c47e0dfa48d))
* **core:** retry a registry lag with growing waits, never a cooldown refusal ([921496e](https://github.com/enke-dev/bumper/commit/921496e5dc7db6412aebe01e6cfb5cc55e50e4c1))

### Features

* **action:** set up rust for repos with a cargo lockfile ([11c735d](https://github.com/enke-dev/bumper/commit/11c735db365c5258fabb2f8d90e4b887f1087401))
* **core:** align tauri crates with their javascript packages ([f4b9878](https://github.com/enke-dev/bumper/commit/f4b98787744bfe86cc87482836a1318c4e74ccea))
* **core:** opt into install scripts with --run-scripts ([d2f824c](https://github.com/enke-dev/bumper/commit/d2f824cc65517f5d199cc6d7166e8a584f81a541))
* **core:** update crates with cargo under the release age ([96c31c1](https://github.com/enke-dev/bumper/commit/96c31c1e01c975eb44a300725946e6a9730899ba))

# [0.20.0](https://github.com/enke-dev/bumper/compare/0.19.0...0.20.0) (2026-11-11)

### Bug Fixes

* **core:** respect a prerelease latest tagged below a stable ([cc66bd1](https://github.com/enke-dev/bumper/commit/cc66bd191551140ef48e85a5a7a6df4a064ce7fb))
* **ui:** disable the run mode picker whenever no run can start ([ef7f906](https://github.com/enke-dev/bumper/commit/ef7f9064d6636122a592b41b57f1849d38a75210))

### Features

* **ui:** toasts for notices, restart dev backend on source changes ([80b68cd](https://github.com/enke-dev/bumper/commit/80b68cda0ab1c13ed5b61a8b1ce52acf05c64e86))
* **ui:** toggle-all footer in the repo list, drop the header Clear ([f43853b](https://github.com/enke-dev/bumper/commit/f43853b7300383651a1b3b5e7bf8a5297d98eaa6))

# [0.19.0](https://github.com/enke-dev/bumper/compare/0.18.4...0.19.0) (2026-11-11)

### Bug Fixes

* **ui:** keep the repo list inside its panel, break log lines ([5595519](https://github.com/enke-dev/bumper/commit/55955194658a07ffbbd5a3f8248f9241fbd61197))

### Features

* **manage:** ask before pushing, fast-forward repos behind remote ([205b9cd](https://github.com/enke-dev/bumper/commit/205b9cd078dfc891a6764358d1b9c0ea8b85e2d8))
* **manage:** dry run, log clearing, remembered stage collapse ([e710253](https://github.com/enke-dev/bumper/commit/e710253f0566d319c3fbf7f614e8c9fd74a9ee79))

## [0.18.4](https://github.com/enke-dev/bumper/compare/0.18.3...0.18.4) (2026-11-11)

## [0.18.3](https://github.com/enke-dev/bumper/compare/0.18.2...0.18.3) (2026-11-04)

## [0.18.2](https://github.com/enke-dev/bumper/compare/0.18.1...0.18.2) (2026-11-02)

### Bug Fixes

* **action:** add a setup input run before bumper ([d5f6cf4](https://github.com/enke-dev/bumper/commit/d5f6cf42fd2054c94c237d89ddfabf961347a3dd))
* **action:** run the CLI release of the action's ref ([a21c5cd](https://github.com/enke-dev/bumper/commit/a21c5cd34c67e14b5b48b8be914fc94aaded7da3))

## [0.18.1](https://github.com/enke-dev/bumper/compare/0.18.0...0.18.1) (2026-10-29)

### Bug Fixes

* **bun:** install within the --min-release-age override ([f9b217b](https://github.com/enke-dev/bumper/commit/f9b217be779cc91f8a19c8701c6f48142122d08c))
* **deps:** name the peer that holds a dependency below latest ([8322221](https://github.com/enke-dev/bumper/commit/83222215b1fc7902de737cbbde09ec94216a3323))
* keep stable pins off prereleases tagged latest ([b9dfefd](https://github.com/enke-dev/bumper/commit/b9dfefdac92bae7d715714e23e2db8b6d65bb77d))

# [0.18.0](https://github.com/enke-dev/bumper/compare/0.17.0...0.18.0) (2026-10-29)

### Bug Fixes

* **docker-node:** leave images merely ending in -node alone ([f81c1f3](https://github.com/enke-dev/bumper/commit/f81c1f305626ea9160aa828e405bf63d1e9f9da9))
* find files in dot dirs, asking git for the file list ([9d99521](https://github.com/enke-dev/bumper/commit/9d99521c36f5c531af69eb1f97533f1f8ab7f645))

### Features

* **devcontainer-node:** align node in devcontainer configs ([f67829a](https://github.com/enke-dev/bumper/commit/f67829af9002533171ce409acc21c5090834ef49))
* **github:** read node/bun/pnpm versions from their pins in workflows ([5ccaee6](https://github.com/enke-dev/bumper/commit/5ccaee672a8ae115d4d3ba6294d769f931d56c14))
* **runtimes:** align devEngines and tool manager configs ([3ef8d3a](https://github.com/enke-dev/bumper/commit/3ef8d3aa807301719cf90d8e8c36db0dc75e9a50))
* **tsconfig-node:** move @tsconfig/node<major> to the node lts major ([3bdde5e](https://github.com/enke-dev/bumper/commit/3bdde5eb4428e0e9989b21f791b5ce140eaac59b))

# [0.17.0](https://github.com/enke-dev/bumper/compare/0.16.1...0.17.0) (2026-10-27)

### Features

* **docker:** hold an image with a `# bumper: skip` comment ([ad05f55](https://github.com/enke-dev/bumper/commit/ad05f559484c127f43825c6ba78a6a87019e6588))

## [0.16.1](https://github.com/enke-dev/bumper/compare/0.16.0...0.16.1) (2026-10-27)

# [0.16.0](https://github.com/enke-dev/bumper/compare/0.15.1...0.16.0) (2026-10-27)

### Features

* **ui:** add theme toggle, repo filter and stage hints ([cc5e436](https://github.com/enke-dev/bumper/commit/cc5e436510759ce02b4667802993007d4780254f))

## [0.15.1](https://github.com/enke-dev/bumper/compare/0.15.0...0.15.1) (2026-10-27)

### Bug Fixes

* add `workflows: write` permission to update-dependencies job ([#18](https://github.com/enke-dev/bumper/issues/18)) ([23e47d3](https://github.com/enke-dev/bumper/commit/23e47d3534377327da02fc60e8352d00de3b008e))

# [0.15.0](https://github.com/enke-dev/bumper/compare/0.14.0...0.15.0) (2026-10-05)

### Features

* **manage:** lazy diagnostics, fork detection, symlink-aware scan ([ea06bd3](https://github.com/enke-dev/bumper/commit/ea06bd3225f21aec9ecad17383685fc6bcb357fd))

# [0.14.0](https://github.com/enke-dev/bumper/compare/0.13.6...0.14.0) (2026-10-05)

### Features

* add --allow-young and a shared config schema ([1dfcdcd](https://github.com/enke-dev/bumper/commit/1dfcdcd89384f012cc7f8e37e3bea3aece9bc7cc))
* **cli:** add bmpr manage with a Bun-only local GUI server ([84dbf02](https://github.com/enke-dev/bumper/commit/84dbf0293381c301361de16ab0c55aee53f81a6c))
* **core:** add manage workspace scan, graph, runner and scheduler ([db4abcd](https://github.com/enke-dev/bumper/commit/db4abcdb86f1fee7b190a3b1a55a8d56ffa4f917))
* **ui:** add the manage GUI (Lit + Web Awesome) ([666b79a](https://github.com/enke-dev/bumper/commit/666b79a2cec3b9ca38f5806cbd7ad12a41527aa5))

## [0.13.6](https://github.com/enke-dev/bumper/compare/0.13.5...0.13.6) (2026-10-05)

## [0.13.5](https://github.com/enke-dev/bumper/compare/0.13.4...0.13.5) (2026-09-21)

## [0.13.4](https://github.com/enke-dev/bumper/compare/0.13.3...0.13.4) (2026-09-14)

### Bug Fixes

* respect package manager minimum release age ([ab7e885](https://github.com/enke-dev/bumper/commit/ab7e885756319ccb41e42312078361cda592cb30))

## [0.13.3](https://github.com/enke-dev/bumper/compare/0.13.2...0.13.3) (2026-09-14)

## [0.13.2](https://github.com/enke-dev/bumper/compare/0.13.1...0.13.2) (2026-09-08)

### Bug Fixes

* **deps:** retry install when registry lags behind publish ([6522d34](https://github.com/enke-dev/bumper/commit/6522d34a375ab949df91d4f3f93341953e251dba))
* **output:** don't print step errors twice ([f9d2426](https://github.com/enke-dev/bumper/commit/f9d24264c13c64570092d846e5259f876e9677b7))

## [0.13.1](https://github.com/enke-dev/bumper/compare/0.13.0...0.13.1) (2026-09-03)

### Bug Fixes

* **upgrade:** scope nested overrides to their parent package ([905ab7e](https://github.com/enke-dev/bumper/commit/905ab7e9ddc36109d184ce8584a01b944700b150))

# [0.13.0](https://github.com/enke-dev/bumper/compare/0.12.0...0.13.0) (2026-09-03)

### Features

* bun version in docker files ([83dab75](https://github.com/enke-dev/bumper/commit/83dab750d392fcc8ad17d49a1518032d75a7e8c0))

# [0.12.0](https://github.com/enke-dev/bumper/compare/0.11.2...0.12.0) (2026-09-02)

### Bug Fixes

* **format:** scope formatter changes to files the update touched ([2b57d64](https://github.com/enke-dev/bumper/commit/2b57d64eaddb7f5793e2a03d7152b8ab3a69e3cd))

### Features

* support .bun-version and @types/bun ([5cd9a8a](https://github.com/enke-dev/bumper/commit/5cd9a8ab664b03500229c577b71b45a8ef8c6e0d))

## [0.11.2](https://github.com/enke-dev/bumper/compare/0.11.1...0.11.2) (2026-09-01)

## [0.11.1](https://github.com/enke-dev/bumper/compare/0.11.0...0.11.1) (2026-08-16)

### Bug Fixes

* add version command and --version/-v flag ([dbd6ad9](https://github.com/enke-dev/bumper/commit/dbd6ad984d3908340e6e1d78139fc25171663010))

# [0.11.0](https://github.com/enke-dev/bumper/compare/0.10.2...0.11.0) (2026-08-16)

### Features

* add --format (-f) and --approve (-a) flags to bumper update ([#10](https://github.com/enke-dev/bumper/issues/10)) ([f2f1ded](https://github.com/enke-dev/bumper/commit/f2f1ded8a78ad047139d51cea96c765e1134bdf2))

## [0.10.2](https://github.com/enke-dev/bumper/compare/0.10.1...0.10.2) (2026-08-13)

## [0.10.1](https://github.com/enke-dev/bumper/compare/0.10.0...0.10.1) (2026-08-07)

# [0.10.0](https://github.com/enke-dev/bumper/compare/0.9.0...0.10.0) (2026-07-28)

### Bug Fixes

* **upgrade:** drop v prefix from release asset URL ([a5c330e](https://github.com/enke-dev/bumper/commit/a5c330e8090a3b4d88276f7f5ebd95e56705b607))

### Features

* **deps:** let overrides exempt a package from peer caps ([ae76436](https://github.com/enke-dev/bumper/commit/ae76436773a31412629bb3ba381e5530308a5a68))

# [0.9.0](https://github.com/enke-dev/bumper/compare/0.8.1...0.9.0) (2026-07-28)

### Features

* **deps:** let overrides exempt a package from peer caps ([8a88e60](https://github.com/enke-dev/bumper/commit/8a88e600b43924c65a8ae385f189e6ad4286ec4b))

## [0.8.1](https://github.com/enke-dev/bumper/compare/0.8.0...0.8.1) (2026-07-28)

### Bug Fixes

* **action:** skip corepack prepare for bun-pinned repos ([c4a0b80](https://github.com/enke-dev/bumper/commit/c4a0b801a0eb02d5b49c3fdfad9ba57f18409937))
* **deps:** respect hyphen and wildcard peer ranges as bump caps ([eb33916](https://github.com/enke-dev/bumper/commit/eb33916224449f66231072681a00ffa141c4fa7b))
* **fs:** preserve a file's own formatting when rewriting it ([8828cd8](https://github.com/enke-dev/bumper/commit/8828cd8785b67c0444a15519674f8ce53e357e3d))

# [0.8.0](https://github.com/enke-dev/bumper/compare/0.7.1...0.8.0) (2026-07-24)


### Features

* **upgrade:** self-update the standalone binary via `bumper upgrade` ([323a89f](https://github.com/enke-dev/bumper/commit/323a89f590fb6a5f7b2d77a70b6272a5c004e208))

## [0.7.1](https://github.com/enke-dev/bumper/compare/0.7.0...0.7.1) (2026-07-24)

# [0.7.0](https://github.com/enke-dev/bumper/compare/0.6.1...0.7.0) (2026-07-24)


### Features

* **docker-images:** base-image tag bumping + verkit/semver-utils version tooling ([#3](https://github.com/enke-dev/bumper/issues/3)) ([1b4a89c](https://github.com/enke-dev/bumper/commit/1b4a89c76d42d1d56c7d7f76483d70ebba6f715b))

## [0.6.1](https://github.com/enke-dev/bumper/compare/0.6.0...0.6.1) (2026-07-24)


### Bug Fixes

* **dist:** compile binaries with the released version; previews GitHub-only ([#6](https://github.com/enke-dev/bumper/issues/6)) ([18eb4f0](https://github.com/enke-dev/bumper/commit/18eb4f09a8cd70428f5526f85c458b1a6f2f33e5))

# [0.6.0](https://github.com/enke-dev/bumper/compare/0.5.3...0.6.0) (2026-07-24)


### Features

* **dist:** self-contained binaries via a reusable build, GH release, curl installer ([#4](https://github.com/enke-dev/bumper/issues/4)) ([ae7005c](https://github.com/enke-dev/bumper/commit/ae7005c02431adf34558186c55484ec4931fa534))
* **node:** align .nvmrc and engines.node to the pinned LTS ([7627b85](https://github.com/enke-dev/bumper/commit/7627b85ab67f7de0cadc7645aad7b655fac47d03))

## [0.5.3](https://github.com/enke-dev/bumper/compare/0.5.2...0.5.3) (2026-07-21)


### Bug Fixes

* **gh:** don't stage token .npmrc when it's a tracked file ([c886a94](https://github.com/enke-dev/bumper/commit/c886a94a2f72d7f3791f1100a294617473448daf))

## [0.5.2](https://github.com/enke-dev/bumper/compare/0.5.1...0.5.2) (2026-07-21)


### Bug Fixes

* **gh:** keep the registry .npmrc out of the update commit ([f6008e6](https://github.com/enke-dev/bumper/commit/f6008e6c448e21075ac508047f0763d590f9dbb7))

## [0.5.1](https://github.com/enke-dev/bumper/compare/0.5.0...0.5.1) (2026-07-21)


### Bug Fixes

* **gh:** drop ${{ secrets }} expression from input description ([56bc561](https://github.com/enke-dev/bumper/commit/56bc5613cc6664db48817f98e83f987dd9d1dcf7))

# [0.5.0](https://github.com/enke-dev/bumper/compare/0.4.12...0.5.0) (2026-07-21)


### Features

* **gh:** optional private-registry auth for the reinstall ([bdc0761](https://github.com/enke-dev/bumper/commit/bdc0761627cdee49cbf94e0af4c6e5ea47249985))

## [0.4.12](https://github.com/enke-dev/bumper/compare/0.4.11...0.4.12) (2026-07-20)


### Bug Fixes

* run the reinstall with --ignore-scripts ([da943d8](https://github.com/enke-dev/bumper/commit/da943d8e585851ec70a23d21e60e9eb69604aa04))

## [0.4.11](https://github.com/enke-dev/bumper/compare/0.4.10...0.4.11) (2026-07-20)


### Bug Fixes

* **gh:** drop --bun so spawned package managers run under real Node ([0df77dd](https://github.com/enke-dev/bumper/commit/0df77dd6995f9fb9d6019cfd4316cb758c893ffb))

## [0.4.10](https://github.com/enke-dev/bumper/compare/0.4.9...0.4.10) (2026-07-20)


### Bug Fixes

* **gh:** persist COREPACK_ENABLE_DOWNLOAD_PROMPT to later steps ([6d7bda7](https://github.com/enke-dev/bumper/commit/6d7bda7b9e4b1985bacd048185fc9c1a5358ec80))

## [0.4.9](https://github.com/enke-dev/bumper/compare/0.4.8...0.4.9) (2026-07-20)


### Bug Fixes

* **gh:** actually provision pnpm/yarn via Corepack in CI ([7c18b67](https://github.com/enke-dev/bumper/commit/7c18b678cf462915c17b0b30379bb789a4369cc6))

## [0.4.8](https://github.com/enke-dev/bumper/compare/0.4.7...0.4.8) (2026-07-20)


### Bug Fixes

* **gh:** set up Node + Corepack so pnpm/yarn repos work ([a952621](https://github.com/enke-dev/bumper/commit/a952621ba7a9b86bf783e46b108b7477f8e78913))

## [0.4.7](https://github.com/enke-dev/bumper/compare/0.4.6...0.4.7) (2026-07-20)

## [0.4.6](https://github.com/enke-dev/bumper/compare/0.4.5...0.4.6) (2026-07-20)

## [0.4.5](https://github.com/enke-dev/bumper/compare/0.4.4...0.4.5) (2026-07-20)

## [0.4.4](https://github.com/enke-dev/bumper/compare/0.4.3...0.4.4) (2026-07-20)

## [0.4.3](https://github.com/enke-dev/bumper/compare/0.4.2...0.4.3) (2026-07-20)


### Bug Fixes

* **gh:** surface the "Actions can't create PRs" setting clearly ([a74fd7f](https://github.com/enke-dev/bumper/commit/a74fd7f2b140e5db200041349625b44644bcee09))

## [0.4.2](https://github.com/enke-dev/bumper/compare/0.4.1...0.4.2) (2026-07-20)


### Bug Fixes

* **gh:** don't let a missing PR label abort the run ([7267617](https://github.com/enke-dev/bumper/commit/72676176da34dfd3fee076667f18364241dba006))

## [0.4.1](https://github.com/enke-dev/bumper/compare/0.4.0...0.4.1) (2026-07-20)


### Bug Fixes

* **gha:** correct setup-bun pin in the composite action ([d837b36](https://github.com/enke-dev/bumper/commit/d837b36bdb6293c015a742418c54234901e923fe))

# [0.4.0](https://github.com/enke-dev/bumper/compare/0.3.0...0.4.0) (2026-07-20)


### Features

* **gh:** add reusable bumper update action and README docs ([c36f4b2](https://github.com/enke-dev/bumper/commit/c36f4b21c4d8177c318995fbe03f1dcedfc53b6e))

# [0.3.0](https://github.com/enke-dev/bumper/compare/0.2.0...0.3.0) (2026-07-18)


### Features

* **cli:** add -e shorthand for --exclude ([a87288d](https://github.com/enke-dev/bumper/commit/a87288d7ed224e89f0af50070eba11bf280787e9))
* **update:** --commit to commit the run with a summary ([4802209](https://github.com/enke-dev/bumper/commit/4802209e820621fc44a6b0fa6d1eb4bccd2ea2cc))

# [0.2.0](https://github.com/enke-dev/bumper/compare/0.1.1...0.2.0) (2026-07-18)


### Features

* **cli:** print version banner on every run ([b175e9b](https://github.com/enke-dev/bumper/commit/b175e9bfbf4cf4961910489cfa9bd7ffffc3cb04))
* **update:** hint when a newer bumper is published ([ddb234c](https://github.com/enke-dev/bumper/commit/ddb234c0ea23a09324a0138bbd4dba7607bd3ff0))

## [0.1.1](https://github.com/enke-dev/bumper/compare/0.1.0...0.1.1) (2026-07-18)

# [0.1.0](https://github.com/enke-dev/bumper/compare/0.0.10...0.1.0) (2026-07-18)


### Bug Fixes

* **detect:** honor --exclude and mark exclude provenance ([f3fdbbd](https://github.com/enke-dev/bumper/commit/f3fdbbde9d00ed29b0197617074d66f307aa7811))


### Features

* **cli:** add --ignore-config flag ([56f2631](https://github.com/enke-dev/bumper/commit/56f26314cee6a9768c826cdf4e8d9a6cad940620))
* **detect:** surface config-driven module + exclude state ([e11c878](https://github.com/enke-dev/bumper/commit/e11c8781a1965331b848a558b9a6de0aaaca89b0))

## [0.0.10](https://github.com/enke-dev/bumper/compare/0.0.9...0.0.10) (2026-07-18)


### Bug Fixes

* make clean install idempotent ([17bafed](https://github.com/enke-dev/bumper/commit/17bafed796a10c8a2e2f4b4fde5cc8786e2c8600))

## [0.0.9](https://github.com/enke-dev/bumper/compare/0.0.8...0.0.9) (2026-07-13)


### Bug Fixes

* never downgrade a pin ([67204d4](https://github.com/enke-dev/bumper/commit/67204d4e5543bef5578a8ee875e466d1278926c0))

## [0.0.8](https://github.com/enke-dev/bumper/compare/0.0.7...0.0.8) (2026-07-13)


### Bug Fixes

* never downgrade a pinned prerelease ([76a8673](https://github.com/enke-dev/bumper/commit/76a86739ef82ff790b31352688f5c57ece90c6d9))
* skip git-ignored workspace members ([e348125](https://github.com/enke-dev/bumper/commit/e348125881785997ae0d5a4c681ef6812f0b383b))

## [0.0.7](https://github.com/enke-dev/bumper/compare/0.0.6...0.0.7) (2026-07-13)


### Bug Fixes

* align peer dep resolution order ([c5ed8b6](https://github.com/enke-dev/bumper/commit/c5ed8b6f03c0ac0140cdb04fefe774a4165d3450))

## [0.0.6](https://github.com/enke-dev/bumper/compare/0.0.5...0.0.6) (2026-07-13)


### Bug Fixes

* remove stale lock files before update ([3698d3e](https://github.com/enke-dev/bumper/commit/3698d3e8c49975ddb2790e801de18d1d0844bdda))

## [0.0.5](https://github.com/enke-dev/bumper/compare/0.0.4...0.0.5) (2026-07-13)


### Bug Fixes

* resolve peer deps post update ([1374bac](https://github.com/enke-dev/bumper/commit/1374bacd37b0889e0fb0a46cee71a9bfb79b6fb8))

## [0.0.4](https://github.com/enke-dev/bumper/compare/0.0.3...0.0.4) (2026-07-13)


### Bug Fixes

* ignore change log in linter ([f4f31ac](https://github.com/enke-dev/bumper/commit/f4f31ac91b9478ff33851d339ed14bcb72924fb5))
* self update npm only to node lts ([8af50e5](https://github.com/enke-dev/bumper/commit/8af50e517ea6787f5bff65e08886e5e40d93b067))

## [0.0.3](https://github.com/enke-dev/bumper/compare/0.0.2...0.0.3) (2026-07-13)


### Bug Fixes

* pin node types ([5c0ee61](https://github.com/enke-dev/bumper/commit/5c0ee61761ab20da2f66e48ea0f7378d7e0be079))

## [0.0.2](https://github.com/enke-dev/bumper/compare/0.0.1...0.0.2) (2026-07-13)

## 0.0.1 (2026-07-13)
