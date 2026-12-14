/** Minimal `package.json` shape this tool reads or edits. */
export interface PackageJson {
  name?: string;
  version?: string;
  packageManager?: string;
  private?: boolean;
  repository?: string | { type?: string; url?: string; directory?: string };
  publishConfig?: { registry?: string; access?: string };
  engines?: Record<string, string>;
  scripts?: Record<string, string>;
  workspaces?: string[] | { packages?: string[] };
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  /** npm's install-script approvals, keyed by `name@version` (or `name`). */
  allowScripts?: Record<string, boolean>;
  [key: string]: unknown;
}
