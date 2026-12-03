import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  type AzureClient,
  buildCleanupDecisions,
  type ContainerApp,
  type ContainerAppRevision,
  collectProtectedDigests,
  executeCleanup,
  type ManifestMetadata,
} from '../scripts/acr-cleanup';

const LOGIN_SERVER = 'example.azurecr.io';
const REPOSITORY = 'ctrl-alt-elite-frontend';
const DAY = 24 * 60 * 60 * 1000;
const DIGEST_A = `sha256:${'a'.repeat(64)}`;
const DIGEST_B = `sha256:${'b'.repeat(64)}`;
const DIGEST_C = `sha256:${'c'.repeat(64)}`;
const INDEX_MEDIA_TYPE = 'application/vnd.oci.image.index.v1+json';
const MANIFEST_MEDIA_TYPE = 'application/vnd.oci.image.manifest.v1+json';
const NOW = new Date('2026-12-03T23:00:00Z');
const CUTOFF = new Date(NOW.getTime() - 20 * DAY);

function manifest(
  digest: string,
  createdTime: Date,
  tags: string[] = [],
  repository = REPOSITORY,
  mediaType = MANIFEST_MEDIA_TYPE,
): ManifestMetadata {
  return {
    repository,
    digest,
    createdTime: createdTime.toISOString(),
    tags,
    mediaType,
  };
}

function createClient(overrides: Partial<AzureClient> = {}): AzureClient {
  return {
    listContainerApps: async () => [
      {
        name: 'frontend',
        resourceGroup: 'dev',
        images: [],
      },
    ],
    listRevisions: async () => [],
    listManifests: async () => [],
    listManifestDependencies: async () => [],
    deleteManifest: async () => {},
    ...overrides,
  };
}

test('deletes only manifests older than 20 days that are unreferenced', () => {
  const decisions = buildCleanupDecisions(
    [
      manifest(DIGEST_A, new Date(CUTOFF.getTime() - DAY)),
      manifest(DIGEST_B, new Date(CUTOFF.getTime())),
    ],
    new Set(),
    CUTOFF,
  );

  assert.equal(decisions[0]?.action, 'delete');
  assert.equal(decisions[1]?.action, 'keep');
});

test('blocks deletion for the repository of a mutable deployment tag', async () => {
  const client = createClient({
    listContainerApps: async () => [
      {
        name: 'frontend',
        resourceGroup: 'dev',
        images: [`${LOGIN_SERVER}/${REPOSITORY}:release-1`],
      },
    ],
    listManifests: async () => [
      manifest(DIGEST_A, new Date(NOW.getTime() - 21 * DAY)),
    ],
  });

  const state = await executeCleanup(
    client,
    {
      loginServer: LOGIN_SERVER,
      requiredApps: ['frontend'],
      repositories: [REPOSITORY],
      now: NOW,
    },
    true,
  );

  assert.equal(state.blockedRepositories.has(REPOSITORY), true);
  assert.equal(state.decisions[0]?.action, 'keep');
});

test('blocks an in-scope tagless image as the implicit latest tag', async () => {
  const client = createClient({
    listContainerApps: async () => [
      {
        name: 'frontend',
        resourceGroup: 'dev',
        images: [`${LOGIN_SERVER}/${REPOSITORY}`],
      },
    ],
    listManifests: async () => [
      manifest(DIGEST_A, new Date(NOW.getTime() - 21 * DAY)),
    ],
  });

  const state = await executeCleanup(
    client,
    {
      loginServer: LOGIN_SERVER,
      requiredApps: ['frontend'],
      repositories: [REPOSITORY],
      now: NOW,
    },
    true,
  );

  assert.equal(state.blockedRepositories.has(REPOSITORY), true);
  assert.equal(state.decisions[0]?.action, 'keep');
});

test('protects direct digest references from Container Apps', async () => {
  const client = createClient({
    listContainerApps: async () => [
      {
        name: 'frontend',
        resourceGroup: 'prod',
        images: [`${LOGIN_SERVER}/${REPOSITORY}@${DIGEST_A}`],
      },
    ],
  });

  const protectedDigests = await collectProtectedDigests(client, {
    loginServer: LOGIN_SERVER,
    requiredApps: ['frontend'],
    repositories: [REPOSITORY],
  });

  assert.deepEqual([...protectedDigests], [`${REPOSITORY}@${DIGEST_A}`]);
});

test('protects digest references that also contain a tag', async () => {
  const client = createClient({
    listContainerApps: async () => [
      {
        name: 'frontend',
        resourceGroup: 'prod',
        images: [`${LOGIN_SERVER}/${REPOSITORY}:release-1@${DIGEST_A}`],
      },
    ],
  });

  const protectedDigests = await collectProtectedDigests(client, {
    loginServer: LOGIN_SERVER,
    requiredApps: ['frontend'],
    repositories: [REPOSITORY],
  });

  assert.deepEqual([...protectedDigests], [`${REPOSITORY}@${DIGEST_A}`]);
});

test('protects images retained by inactive Container App revisions', async () => {
  const app: ContainerApp = {
    name: 'backend',
    resourceGroup: 'prod',
    images: [`${LOGIN_SERVER}/${REPOSITORY}@${DIGEST_A}`],
  };
  const revisions: ContainerAppRevision[] = [
    {
      name: 'inactive-revision',
      images: [`${LOGIN_SERVER}/${REPOSITORY}@${DIGEST_B}`],
    },
  ];
  const client = createClient({
    listContainerApps: async () => [app],
    listRevisions: async () => revisions,
  });

  const protectedDigests = await collectProtectedDigests(client, {
    loginServer: LOGIN_SERVER,
    requiredApps: ['backend'],
    repositories: [REPOSITORY],
  });

  assert.equal(protectedDigests.has(`${REPOSITORY}@${DIGEST_B}`), true);
});

test('protects every tag belonging to a referenced digest', async () => {
  const client = createClient({
    listContainerApps: async () => [
      {
        name: 'frontend',
        resourceGroup: 'dev',
        images: [`${LOGIN_SERVER}/${REPOSITORY}@${DIGEST_A}`],
      },
    ],
  });
  const protectedDigests = await collectProtectedDigests(client, {
    loginServer: LOGIN_SERVER,
    requiredApps: ['frontend'],
    repositories: [REPOSITORY],
  });
  const decision = buildCleanupDecisions(
    [
      manifest(DIGEST_A, new Date(CUTOFF.getTime() - DAY), [
        'stable',
        'commit-123',
      ]),
    ],
    protectedDigests,
    CUTOFF,
  )[0];

  assert.equal(decision?.action, 'keep');
});

test('protects platform manifests below a deployed image index', async () => {
  const client = createClient({
    listContainerApps: async () => [
      {
        name: 'frontend',
        resourceGroup: 'dev',
        images: [`${LOGIN_SERVER}/${REPOSITORY}@${DIGEST_A}`],
      },
    ],
    listManifests: async () => [
      manifest(
        DIGEST_A,
        new Date(NOW.getTime() - 21 * DAY),
        ['release'],
        REPOSITORY,
        INDEX_MEDIA_TYPE,
      ),
      manifest(DIGEST_B, new Date(NOW.getTime() - 30 * DAY)),
    ],
    listManifestDependencies: async () => [DIGEST_B],
  });

  const state = await executeCleanup(
    client,
    {
      loginServer: LOGIN_SERVER,
      requiredApps: ['frontend'],
      repositories: [REPOSITORY],
      now: NOW,
    },
    true,
  );

  assert.equal(state.protectedDigests.has(`${REPOSITORY}@${DIGEST_B}`), true);
  assert.equal(
    state.decisions.find((decision) => decision.manifest.digest === DIGEST_B)
      ?.action,
    'keep',
  );
});

test('protects children of image indexes retained by the 20-day rule', async () => {
  const client = createClient({
    listManifests: async () => [
      manifest(
        DIGEST_A,
        new Date(NOW.getTime() - 2 * DAY),
        ['recent'],
        REPOSITORY,
        INDEX_MEDIA_TYPE,
      ),
      manifest(DIGEST_B, new Date(NOW.getTime() - 30 * DAY)),
    ],
    listManifestDependencies: async () => [DIGEST_B],
  });

  const state = await executeCleanup(
    client,
    {
      loginServer: LOGIN_SERVER,
      requiredApps: ['frontend'],
      repositories: [REPOSITORY],
      now: NOW,
    },
    true,
  );

  assert.equal(
    state.decisions.find((decision) => decision.manifest.digest === DIGEST_B)
      ?.action,
    'keep',
  );
});

test('protects nested image index dependencies recursively', async () => {
  const client = createClient({
    listContainerApps: async () => [
      {
        name: 'frontend',
        resourceGroup: 'dev',
        images: [`${LOGIN_SERVER}/${REPOSITORY}@${DIGEST_A}`],
      },
    ],
    listManifests: async () => [
      manifest(
        DIGEST_A,
        new Date(NOW.getTime() - 21 * DAY),
        [],
        REPOSITORY,
        INDEX_MEDIA_TYPE,
      ),
      manifest(
        DIGEST_B,
        new Date(NOW.getTime() - 30 * DAY),
        [],
        REPOSITORY,
        INDEX_MEDIA_TYPE,
      ),
      manifest(DIGEST_C, new Date(NOW.getTime() - 40 * DAY)),
    ],
    listManifestDependencies: async (_repository, digest) =>
      digest === DIGEST_A ? [DIGEST_B] : [DIGEST_C],
  });

  const state = await executeCleanup(
    client,
    {
      loginServer: LOGIN_SERVER,
      requiredApps: ['frontend'],
      repositories: [REPOSITORY],
      now: NOW,
    },
    true,
  );

  assert.equal(state.protectedDigests.has(`${REPOSITORY}@${DIGEST_C}`), true);
});

test('fails closed when a retained index child is missing', async () => {
  const client = createClient({
    listManifests: async () => [
      manifest(
        DIGEST_A,
        new Date(NOW.getTime() - 2 * DAY),
        ['recent'],
        REPOSITORY,
        INDEX_MEDIA_TYPE,
      ),
    ],
    listManifestDependencies: async () => [DIGEST_B],
  });

  await assert.rejects(
    executeCleanup(
      client,
      {
        loginServer: LOGIN_SERVER,
        requiredApps: ['frontend'],
        repositories: [REPOSITORY],
        now: NOW,
      },
      true,
    ),
    /references missing child/,
  );
});

test('ignores Container App images from other registries', async () => {
  const client = createClient({
    listContainerApps: async () => [
      {
        name: 'frontend',
        resourceGroup: 'dev',
        images: [
          'docker.io/library/nginx:stable',
          `other.azurecr.io/${REPOSITORY}:stable`,
        ],
      },
    ],
  });

  const protectedDigests = await collectProtectedDigests(client, {
    loginServer: LOGIN_SERVER,
    requiredApps: ['frontend'],
    repositories: [REPOSITORY],
  });

  assert.equal(protectedDigests.size, 0);
});

test('ignores unrelated repositories in the configured ACR', async () => {
  const client = createClient({
    listContainerApps: async () => [
      {
        name: 'frontend',
        resourceGroup: 'dev',
        images: [`${LOGIN_SERVER}/other-team-app:prod-v1`],
      },
    ],
  });

  const protectedDigests = await collectProtectedDigests(client, {
    loginServer: LOGIN_SERVER,
    requiredApps: ['frontend'],
    repositories: [REPOSITORY],
  });

  assert.equal(protectedDigests.size, 0);
});

test('ignores tagless references to unrelated repositories', async () => {
  const client = createClient({
    listContainerApps: async () => [
      {
        name: 'frontend',
        resourceGroup: 'dev',
        images: [`${LOGIN_SERVER}/other-team-app`],
      },
    ],
  });

  const protectedDigests = await collectProtectedDigests(client, {
    loginServer: LOGIN_SERVER,
    requiredApps: ['frontend'],
    repositories: [REPOSITORY],
  });

  assert.equal(protectedDigests.size, 0);
});

test('fails closed when required deployment discovery is incomplete', async () => {
  const client = createClient({
    listContainerApps: async () => [],
  });

  await assert.rejects(
    collectProtectedDigests(client, {
      loginServer: LOGIN_SERVER,
      requiredApps: ['frontend'],
      repositories: [REPOSITORY],
    }),
    /returned no Container Apps/,
  );
});

test('never deletes from a repository with a deployed mutable tag', async () => {
  const client = createClient({
    listContainerApps: async () => [
      {
        name: 'frontend',
        resourceGroup: 'dev',
        images: [`${LOGIN_SERVER}/${REPOSITORY}:missing`],
      },
    ],
    listManifests: async () => [
      manifest(DIGEST_A, new Date(NOW.getTime() - 21 * DAY)),
    ],
    deleteManifest: async () => {
      assert.fail('A blocked repository must not be deleted from.');
    },
  });

  const state = await executeCleanup(
    client,
    {
      loginServer: LOGIN_SERVER,
      requiredApps: ['frontend'],
      repositories: [REPOSITORY],
      now: NOW,
    },
    false,
  );

  assert.equal(state.decisions[0]?.action, 'keep');
});

test('deletes an eligible manifest after a stable safety recheck', async () => {
  const deleted: string[] = [];
  const client = createClient({
    listManifests: async () => [
      manifest(DIGEST_A, new Date(NOW.getTime() - 21 * DAY)),
    ],
    deleteManifest: async (repository, digest) => {
      deleted.push(`${repository}@${digest}`);
    },
  });

  await executeCleanup(
    client,
    {
      loginServer: LOGIN_SERVER,
      requiredApps: ['frontend'],
      repositories: [REPOSITORY],
      now: NOW,
    },
    false,
  );

  assert.deepEqual(deleted, [`${REPOSITORY}@${DIGEST_A}`]);
});

test('does not delete anything when pre-delete state drifts', async () => {
  let inventoryCount = 0;
  let deleted = 0;
  const client = createClient({
    listContainerApps: async () => [
      {
        name: 'frontend',
        resourceGroup: 'dev',
        images:
          inventoryCount++ === 0
            ? [`${LOGIN_SERVER}/${REPOSITORY}@${DIGEST_A}`]
            : [`${LOGIN_SERVER}/${REPOSITORY}@${DIGEST_B}`],
      },
    ],
    listManifests: async () => [
      manifest(DIGEST_A, new Date(NOW.getTime() - 21 * DAY), ['current']),
      manifest(DIGEST_B, new Date(NOW.getTime() - 22 * DAY), ['rollback']),
    ],
    deleteManifest: async () => {
      deleted += 1;
    },
  });

  await assert.rejects(
    executeCleanup(
      client,
      {
        loginServer: LOGIN_SERVER,
        requiredApps: ['frontend'],
        repositories: [REPOSITORY],
        now: NOW,
      },
      false,
    ),
    /protected digests changed/,
  );
  assert.equal(deleted, 0);
});
