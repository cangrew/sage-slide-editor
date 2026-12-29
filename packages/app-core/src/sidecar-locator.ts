// Finds the sidecar (the SidecarLocator part of SidecarSupervisor.swift): the one bundled in a
// packaged app, else the repository whose `packages/sidecar` the development app runs.
//
// Repository, in order: `SAGE_REPO` in the environment; `<resources>/sage-repo-path`, written by
// the packaging script; then the folders above the executable (Electron's binary inside the
// repository's node_modules). `node` comes from `SAGE_NODE`, `<resources>/sage-node-path` (a
// desktop launch has a minimal PATH), then PATH and the usual install locations.

import { readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { bundledConfiguration, bundledPresent, developmentConfiguration, isExecutable, type SidecarConfiguration } from './process-transport.ts';
import { existsSync } from 'node:fs';

export type Environment = Readonly<Record<string, string | undefined>>;

export const SYSTEM_NODE_DIRS: readonly string[] = ['/usr/local/bin', '/usr/bin'];

export interface LocatorInput {
  environment: Environment;
  /** The app's resources folder (Electron `process.resourcesPath`), if any. */
  resources?: string;
  /** The running executable (Electron `process.execPath`), if any. */
  executable?: string;
  /** The user's home folder (default: os.homedir()). */
  home?: string;
  /** System folders searched last for node (default SYSTEM_NODE_DIRS). */
  systemDirs?: readonly string[];
}

export type LocatorError = 'noRepo' | 'noNode';

export type LocatorResult =
  | { ok: true; config: SidecarConfiguration }
  | { ok: false; error: LocatorError; message: string };

const versionParts = (v: string) => v.replace(/^v/, '').split('.').map((n) => Number(n) || 0);
function compareVersions(a: string, b: string): number {
  const pa = versionParts(a), pb = versionParts(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** The bin folders of nvm's installed versions, newest first. */
function nvmDirs(environment: Environment, home: string): string[] {
  const root = join(environment['NVM_DIR'] || join(home, '.nvm'), 'versions/node');
  let versions: string[];
  try {
    versions = readdirSync(root);
  } catch {
    return [];
  }
  return [...versions].sort(compareVersions).reverse().map((v) => join(root, v, 'bin'));
}

function fnmDirs(environment: Environment, home: string): string[] {
  const data = environment['XDG_DATA_HOME'] || join(home, '.local/share');
  const multishell = environment['FNM_MULTISHELL_PATH'];
  return [
    ...(multishell ? [join(multishell, 'bin')] : []),
    join(environment['FNM_DIR'] || join(data, 'fnm'), 'aliases/default/bin'),
    join(home, '.fnm/aliases/default/bin'),
  ];
}

/**
 * Finds a `node` executable: PATH, then ~/.local/bin, nvm (NVM_BIN, then the newest installed
 * version), fnm, and the system folders.
 */
export function findNode(environment: Environment = process.env, home = homedir(), systemDirs: readonly string[] = SYSTEM_NODE_DIRS): string | undefined {
  const dirs = [
    ...(environment['PATH'] ?? '').split(':'),
    join(home, '.local/bin'),
    ...(environment['NVM_BIN'] ? [environment['NVM_BIN']] : []),
    ...nvmDirs(environment, home),
    ...fnmDirs(environment, home),
    ...systemDirs,
  ];
  return dirs.filter((d) => d !== '').map((d) => join(d, 'node')).find(isExecutable);
}

function readResource(resources: string | undefined, name: string): string | undefined {
  if (resources === undefined) return undefined;
  try {
    const t = readFileSync(join(resources, name), 'utf8').trim();
    return t === '' ? undefined : t;
  } catch {
    return undefined;
  }
}

const MAX_PARENT_LEVELS = 8;

export const SidecarLocator = {
  repoPathResource: 'sage-repo-path',
  nodePathResource: 'sage-node-path',

  isRepo(path: string): boolean {
    return existsSync(join(path, 'packages/sidecar/src/main.ts'));
  },

  repoRoot({ environment, resources, executable }: LocatorInput): string | undefined {
    const candidates: string[] = [];
    const env = environment['SAGE_REPO'];
    if (env) candidates.push(env);
    const baked = readResource(resources, SidecarLocator.repoPathResource);
    if (baked) candidates.push(baked);
    if (executable !== undefined) {
      let dir = dirname(executable);
      for (let i = 0; i < MAX_PARENT_LEVELS; i++, dir = dirname(dir)) candidates.push(dir);
    }
    const found = candidates.find(SidecarLocator.isRepo);
    return found === undefined ? undefined : resolve(found);
  },

  node({ environment, resources, home, systemDirs }: LocatorInput): string | undefined {
    const explicit = [environment['SAGE_NODE'], readResource(resources, SidecarLocator.nodePathResource)];
    return explicit.find((p): p is string => p !== undefined && isExecutable(p)) ?? findNode(environment, home, systemDirs);
  },

  /**
   * True when the app should run its own bundled sidecar: it has one, and `SAGE_REPO` does not
   * name a repository (an explicit SAGE_REPO lets a developer run a packaged app against a checkout).
   */
  usesBundle({ environment, resources }: LocatorInput): boolean {
    const env = environment['SAGE_REPO'];
    if (env && SidecarLocator.isRepo(env)) return false;
    return bundledPresent(resources);
  },

  /** The sidecar configuration: bundled in a packaged app, else development, or what is missing. */
  configuration(input: LocatorInput): LocatorResult {
    if (input.resources !== undefined && SidecarLocator.usesBundle(input)) {
      return { ok: true, config: bundledConfiguration(input.resources) };
    }
    const repo = SidecarLocator.repoRoot(input);
    if (repo === undefined) return { ok: false, error: 'noRepo', message: SidecarLocator.describe('noRepo') };
    const node = SidecarLocator.node(input);
    if (node === undefined) return { ok: false, error: 'noNode', message: SidecarLocator.describe('noNode') };
    return { ok: true, config: developmentConfiguration(repo, node) };
  },

  describe(error: LocatorError): string {
    return error === 'noRepo'
      ? 'The sage-slide-editor repository was not found. Set SAGE_REPO, or rebuild the app with its packaging script.'
      : 'node was not found. Set SAGE_NODE, or install Node.js (for example with your package manager, nvm or fnm).';
  },
} as const;
