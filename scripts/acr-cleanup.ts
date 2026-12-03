import { execFile } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const DAYS_TO_MILLISECONDS = 24 * 60 * 60 * 1000;

export const CLEANUP_REPOSITORIES = [
  'ctrl-alt-elite-frontend',
  'ctrl-alt-elite-backend',
] as const;
export const RETENTION_DAYS = 20;

export interface ContainerApp {
  name: string;
  resourceGroup: string;
  images: string[];
}

export interface ContainerAppRevision {
  name: string;
  images: string[];
}

export interface ManifestMetadata {
  repository: string;
  digest: string;
  createdTime: string;
  tags: string[];
}

export type CleanupDecision = {
  action: 'delete' | 'keep';
  manifest: ManifestMetadata;
  reason: string;
  ageDays: number;
};

export interface CleanupState {
  protectedDigests: Set<string>;
  decisions: CleanupDecision[];
}

export interface AzureClient {
  listContainerApps(): Promise<ContainerApp[]>;
  listRevisions(app: ContainerApp): Promise<ContainerAppRevision[]>;
  resolveTagDigest(repository: string, tag: string): Promise<string>;
  listManifests(repository: string): Promise<ManifestMetadata[]>;
  deleteManifest(repository: string, digest: string): Promise<void>;
}

export interface CleanupOptions {
  loginServer: string;
  requiredApps: string[];
  repositories: readonly string[];
  now?: Date;
}

type TaggedImage = {
  kind: 'tag';
  repository: string;
  tag: string;
};

type DigestImage = {
  kind: 'digest';
  repository: string;
  digest: string;
};

export type AcrImageReference = TaggedImage | DigestImage;

function parseStringArray(value: unknown, context: string): string[] {
  if (!Array.isArray(value)) {
    throw new Error(`${context} must be an array.`);
  }

  return value.map((item) => {
    if (typeof item !== 'string' || item.length === 0) {
      throw new Error(`${context} contains an invalid image reference.`);
    }
    return item;
  });
}

function parseContainerApp(value: unknown): ContainerApp {
  if (!isRecord(value)) {
    throw new Error('Azure Container Apps returned a non-object item.');
  }

  const name = parseRequiredString(value.name, 'Container App name');
  const resourceGroup = parseRequiredString(
    value.resourceGroup,
    `Container App ${name} resource group`,
  );

  return {
    name,
    resourceGroup,
    images: parseStringArray(value.images, `Container App ${name} images`),
  };
}

function parseRevision(value: unknown): ContainerAppRevision {
  if (!isRecord(value)) {
    throw new Error(
      'Azure Container App revisions returned a non-object item.',
    );
  }

  const name = parseRequiredString(value.name, 'Container App revision name');
  return {
    name,
    images: parseStringArray(
      value.images,
      `Container App revision ${name} images`,
    ),
  };
}

function parseManifest(value: unknown, repository: string): ManifestMetadata {
  if (!isRecord(value)) {
    throw new Error(`ACR returned invalid metadata for ${repository}.`);
  }

  const digest = parseRequiredString(
    value.digest,
    `Manifest digest in ${repository}`,
  );
  const createdTime = parseRequiredString(
    value.createdTime,
    `Manifest ${digest} creation time`,
  );
  const tags =
    value.tags === null || value.tags === undefined
      ? []
      : parseStringArray(value.tags, `Manifest ${digest} tags`);

  return { repository, digest, createdTime, tags };
}

function parseRequiredString(value: unknown, context: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`${context} is missing or invalid.`);
  }
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function runAzJson(args: string[]): Promise<unknown> {
  try {
    const result = await execFileAsync('az', args, {
      encoding: 'utf8',
      maxBuffer: 10 * 1024 * 1024,
    });
    return JSON.parse(result.stdout) as unknown;
  } catch (error) {
    const command = ['az', ...args].join(' ');
    if (error instanceof Error) {
      throw new Error(`Azure CLI failed for "${command}": ${error.message}`, {
        cause: error,
      });
    }
    throw new Error(`Azure CLI failed for "${command}".`, { cause: error });
  }
}

async function runAz(args: string[]): Promise<void> {
  try {
    await execFileAsync('az', args, {
      encoding: 'utf8',
      maxBuffer: 10 * 1024 * 1024,
    });
  } catch (error) {
    const command = ['az', ...args].join(' ');
    if (error instanceof Error) {
      throw new Error(`Azure CLI failed for "${command}": ${error.message}`, {
        cause: error,
      });
    }
    throw new Error(`Azure CLI failed for "${command}".`, { cause: error });
  }
}

export function createAzureClient(registry: string): AzureClient {
  return {
    async listContainerApps() {
      const output = await runAzJson([
        'containerapp',
        'list',
        '--query',
        '[].{name:name,resourceGroup:resourceGroup,images:properties.template.containers[].image}',
        '--output',
        'json',
      ]);
      if (!Array.isArray(output)) {
        throw new Error('Azure Container Apps returned invalid output.');
      }
      return output.map(parseContainerApp);
    },

    async listRevisions(app) {
      const output = await runAzJson([
        'containerapp',
        'revision',
        'list',
        '--name',
        app.name,
        '--resource-group',
        app.resourceGroup,
        '--all',
        '--query',
        '[].{name:name,images:properties.template.containers[].image}',
        '--output',
        'json',
      ]);
      if (!Array.isArray(output)) {
        throw new Error(
          `Azure revisions for ${app.resourceGroup}/${app.name} returned invalid output.`,
        );
      }
      return output.map(parseRevision);
    },

    async resolveTagDigest(repository, tag) {
      const output = await runAzJson([
        'acr',
        'manifest',
        'show-metadata',
        '--registry',
        registry,
        '--name',
        `${repository}:${tag}`,
        '--output',
        'json',
      ]);
      if (!isRecord(output)) {
        throw new Error(
          `ACR returned invalid metadata for ${repository}:${tag}.`,
        );
      }
      return parseRequiredString(
        output.digest,
        `Resolved digest for ${repository}:${tag}`,
      );
    },

    async listManifests(repository) {
      const output = await runAzJson([
        'acr',
        'manifest',
        'list-metadata',
        '--registry',
        registry,
        '--name',
        repository,
        '--orderby',
        'time_desc',
        '--output',
        'json',
      ]);
      if (!Array.isArray(output)) {
        throw new Error(
          `ACR returned invalid manifest data for ${repository}.`,
        );
      }
      return output.map((manifest) => parseManifest(manifest, repository));
    },

    async deleteManifest(repository, digest) {
      await runAz([
        'acr',
        'repository',
        'delete',
        '--name',
        registry,
        '--image',
        `${repository}@${digest}`,
        '--yes',
      ]);
    },
  };
}

export function parseAcrImageReference(
  image: string,
  loginServer: string,
  repositories: readonly string[],
): AcrImageReference | undefined {
  const prefix = `${loginServer}/`;
  if (!image.startsWith(prefix)) {
    return undefined;
  }

  const reference = image.slice(prefix.length);
  const digestSeparator = reference.indexOf('@');
  if (digestSeparator >= 0) {
    const repository = reference.slice(0, digestSeparator);
    if (!repositories.includes(repository)) {
      return undefined;
    }
    const digest = reference.slice(digestSeparator + 1);
    assertDigest(digest, image);
    return { kind: 'digest', repository, digest };
  }

  const tagSeparator = reference.lastIndexOf(':');
  if (tagSeparator < 0) {
    throw new Error(`ACR image reference ${image} has no tag or digest.`);
  }

  const repository = reference.slice(0, tagSeparator);
  if (!repositories.includes(repository)) {
    return undefined;
  }
  const tag = reference.slice(tagSeparator + 1);
  if (tag.length === 0) {
    throw new Error(`ACR image reference ${image} has an empty tag.`);
  }
  return { kind: 'tag', repository, tag };
}

function assertDigest(digest: string, image: string): void {
  if (!/^sha256:[0-9a-f]{64}$/.test(digest)) {
    throw new Error(`ACR image reference ${image} has an invalid digest.`);
  }
}

function manifestKey(repository: string, digest: string): string {
  assertDigest(digest, `${repository}@${digest}`);
  return `${repository}@${digest}`;
}

export async function collectProtectedDigests(
  client: AzureClient,
  options: Pick<
    CleanupOptions,
    'loginServer' | 'requiredApps' | 'repositories'
  >,
): Promise<Set<string>> {
  const apps = await client.listContainerApps();
  if (apps.length === 0) {
    throw new Error(
      'Azure returned no Container Apps; refusing to classify ACR images as unused.',
    );
  }

  const missingApps = options.requiredApps.filter(
    (required) => !apps.some((app) => app.name === required),
  );
  if (missingApps.length > 0) {
    throw new Error(
      `Required Container Apps were not discovered: ${missingApps.join(', ')}.`,
    );
  }

  const imageReferences = new Set<string>();
  for (const app of apps) {
    for (const image of app.images) {
      imageReferences.add(image);
    }

    const revisions = await client.listRevisions(app);
    for (const revision of revisions) {
      for (const image of revision.images) {
        imageReferences.add(image);
      }
    }
  }

  const protectedDigests = new Set<string>();
  for (const image of imageReferences) {
    const reference = parseAcrImageReference(
      image,
      options.loginServer,
      options.repositories,
    );
    if (!reference) {
      continue;
    }

    if (reference.kind === 'digest') {
      protectedDigests.add(manifestKey(reference.repository, reference.digest));
      continue;
    }

    const digest = await client.resolveTagDigest(
      reference.repository,
      reference.tag,
    );
    protectedDigests.add(manifestKey(reference.repository, digest));
  }

  return protectedDigests;
}

export function buildCleanupDecisions(
  manifests: readonly ManifestMetadata[],
  protectedDigests: ReadonlySet<string>,
  cutoff: Date,
): CleanupDecision[] {
  return manifests.map((manifest) => {
    const createdAt = Date.parse(manifest.createdTime);
    if (!Number.isFinite(createdAt)) {
      throw new Error(
        `Manifest ${manifest.repository}@${manifest.digest} has an invalid creation time.`,
      );
    }

    assertDigest(manifest.digest, `${manifest.repository}@${manifest.digest}`);
    const ageDays =
      (cutoff.getTime() + RETENTION_DAYS * DAYS_TO_MILLISECONDS - createdAt) /
      DAYS_TO_MILLISECONDS;
    const key = manifestKey(manifest.repository, manifest.digest);

    if (protectedDigests.has(key)) {
      return {
        action: 'keep',
        manifest,
        ageDays,
        reason: 'referenced by a Container App or retained revision',
      };
    }

    if (createdAt >= cutoff.getTime()) {
      return {
        action: 'keep',
        manifest,
        ageDays,
        reason: 'not older than 20 days',
      };
    }

    return {
      action: 'delete',
      manifest,
      ageDays,
      reason: 'older than 20 days and unreferenced',
    };
  });
}

export async function inspectCleanupState(
  client: AzureClient,
  options: CleanupOptions,
): Promise<CleanupState> {
  const protectedDigests = await collectProtectedDigests(client, options);
  const cutoff = new Date(
    (options.now ?? new Date()).getTime() -
      RETENTION_DAYS * DAYS_TO_MILLISECONDS,
  );
  const manifests = (
    await Promise.all(
      options.repositories.map((repository) =>
        client.listManifests(repository),
      ),
    )
  ).flat();

  return {
    protectedDigests,
    decisions: buildCleanupDecisions(manifests, protectedDigests, cutoff),
  };
}

export function sameSet(
  left: ReadonlySet<string>,
  right: ReadonlySet<string>,
): boolean {
  return (
    left.size === right.size && [...left].every((value) => right.has(value))
  );
}

function deletionKeys(decisions: readonly CleanupDecision[]): Set<string> {
  return new Set(
    decisions
      .filter((decision) => decision.action === 'delete')
      .map((decision) =>
        manifestKey(decision.manifest.repository, decision.manifest.digest),
      ),
  );
}

export async function executeCleanup(
  client: AzureClient,
  options: CleanupOptions,
  dryRun: boolean,
): Promise<CleanupState> {
  const stableOptions = {
    ...options,
    now: options.now ?? new Date(),
  };
  const initialState = await inspectCleanupState(client, stableOptions);
  writeReport(initialState.decisions, dryRun, 'initial inspection');

  if (dryRun) {
    return initialState;
  }

  const recheckedState = await inspectCleanupState(client, stableOptions);
  if (
    !sameSet(initialState.protectedDigests, recheckedState.protectedDigests)
  ) {
    throw new Error(
      'Container App protected digests changed during cleanup; refusing deletion.',
    );
  }
  if (
    !sameSet(
      deletionKeys(initialState.decisions),
      deletionKeys(recheckedState.decisions),
    )
  ) {
    throw new Error(
      'ACR deletion candidates changed during cleanup; refusing deletion.',
    );
  }

  const candidates = recheckedState.decisions.filter(
    (decision) => decision.action === 'delete',
  );
  for (const candidate of candidates) {
    await client.deleteManifest(
      candidate.manifest.repository,
      candidate.manifest.digest,
    );
  }

  writeReport(recheckedState.decisions, false, 'deletion completed');
  return recheckedState;
}

function writeReport(
  decisions: readonly CleanupDecision[],
  dryRun: boolean,
  heading: string,
): void {
  const deleteCount = decisions.filter(
    (decision) => decision.action === 'delete',
  ).length;
  const keepCount = decisions.length - deleteCount;

  console.log(
    `${heading}: ${dryRun ? 'dry run' : 'delete mode'}; ${deleteCount} delete candidates, ${keepCount} protected.`,
  );
  for (const decision of decisions) {
    console.log(
      `${decision.action.toUpperCase()} ${decision.manifest.repository}@${decision.manifest.digest} (${decision.ageDays.toFixed(1)} days): ${decision.reason}`,
    );
  }

  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (summaryPath) {
    appendFileSync(
      summaryPath,
      [
        `## ACR cleanup: ${heading}`,
        '',
        `- Mode: ${dryRun ? 'dry run' : 'delete'}`,
        `- Delete candidates: ${deleteCount}`,
        `- Protected manifests: ${keepCount}`,
        '',
      ].join('\n'),
    );
  }
}

function requiredEnvironment(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`${name} is required.`);
  }
  return value;
}

function parseDryRun(value: string | undefined): boolean {
  if (value === undefined || value === 'true') {
    return true;
  }
  if (value === 'false') {
    return false;
  }
  throw new Error('DRY_RUN must be true or false.');
}

async function main(): Promise<void> {
  const registry = requiredEnvironment('ACR_NAME');
  const loginServer = requiredEnvironment('ACR_LOGIN_SERVER');
  const requiredApps = requiredEnvironment('ACR_REQUIRED_CONTAINER_APPS')
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);

  await executeCleanup(
    createAzureClient(registry),
    {
      loginServer,
      requiredApps,
      repositories: CLEANUP_REPOSITORIES,
    },
    parseDryRun(process.env.DRY_RUN),
  );
}

const entrypoint = process.argv[1];
if (entrypoint && import.meta.url === pathToFileURL(entrypoint).href) {
  main().catch((error: unknown) => {
    console.error(
      error instanceof Error ? error.message : 'ACR cleanup failed.',
    );
    process.exitCode = 1;
  });
}
