/**
 * Verbatim from cargo 1.100 (paths shortened): `cargo update -p tauri@2.12.7 --precise 2.13.0` in a
 * tauri app whose locked `tauri-plugin` holds `tauri-utils` back.
 */
export const CARGO_CONFLICT = [
  'error: failed to select a version for `tauri-utils`.',
  '    ... required by package `tauri-plugin v2.7.4`',
  '    ... which satisfies dependency `tauri-plugin = "^2.7.1"` (locked to 2.7.4) of package `tauri-plugin-dialog v2.8.4`',
  '    ... which satisfies dependency `tauri-plugin-dialog = "^2"` (locked to 2.8.4) of package `app v0.1.0 (/tmp/app)`',
  'versions that meet the requirements `~2.10.4` are: 2.10.4',
  '',
  'all possible versions conflict with previously selected packages',
  '',
  '  previously selected package `tauri-utils v2.11.0`',
  '    ... which satisfies dependency `tauri-utils = "~2.11.0"` of package `tauri v2.13.0`',
  '    ... which satisfies dependency `tauri = "^2"` of package `app v0.1.0 (/tmp/app)`',
  '',
  'failed to select a version for `tauri-utils` which could resolve this conflict',
].join('\n');
