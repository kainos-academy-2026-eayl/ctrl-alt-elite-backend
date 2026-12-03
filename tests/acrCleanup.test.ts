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
} from '../.github/scripts/acr-cleanup';

const LOGIN_SERVER = 'example.azurecr.io';
const REPOSITORY = 'ctrl-alt-elite-frontend';
const DAY = 24 * 60 * 60 * 1000;
const DIGEST_A = `sha256:${'a'.repeat(64)}`;
const DIGEST_B = `sha256:${'b'.repeat(64)}`;
const NOW = new Date('2026-12-03T23:00:00Z');
const CUTOFF = new Date(NOW.getTime() - 20 * DAY);

function manifest(
  digest: string,
  createdTime: Date,
  tags: string[] = [],
  repository = REPOSITORY,
): ManifestMetadata {
  return {
    repository,
    digest,
    createdTime: createdTime.toISOString(),
    tags,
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
    resolveTagDigest: async () => DIGEST_A,
    listManifests: async () => [],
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

test('resolves deployment tags to protected digests', async () => {
  const client = createClient({
    listContainerApps: async () => [
      {
        name: 'frontend',
        resourceGroup: 'dev',
        images: [`${LOGIN_SERVER}/${REPOSITORY}:release-1`],
      },
    ],
    resolveTagDigest: async () => DIGEST_B,
  });

  const protectedDigests = await collectProtectedDigests(client, {
    loginServer: LOGIN_SERVER,
    requiredApps: ['frontend'],
    repositories: [REPOSITORY],
  });

  assert.deepEqual([...protectedDigests], [`${REPOSITORY}@${DIGEST_B}`]);
  assert.equal(
    buildCleanupDecisions(
      [manifest(DIGEST_B, new Date(CUTOFF.getTime() - DAY))],
      protectedDigests,
      CUTOFF,
    )[0]?.action,
    'keep',
  );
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
    resolveTagDigest: async () => {
      throw new Error('Digest references must not be resolved as tags.');
    },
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
    images: [`${LOGIN_SERVER}/${REPOSITORY}:current`],
  };
  const revisions: ContainerAppRevision[] = [
    {
      name: 'inactive-revision',
      images: [`${LOGIN_SERVER}/${REPOSITORY}:rollback`],
    },
  ];
  const client = createClient({
    listContainerApps: async () => [app],
    listRevisions: async () => revisions,
    resolveTagDigest: async (_repository, tag) =>
      tag === 'rollback' ? DIGEST_B : DIGEST_A,
  });

  const protectedDigests = await collectProtectedDigests(client, {
    loginServer: LOGIN_SERVER,
    requiredApps: ['backend'],
    repositories: [REPOSITORY],
  });

  assert.equal(protectedDigests.has(`${REPOSITORY}@${DIGEST_B}`), true);
});

test('protects a manifest when any tag on it is deployed', async () => {
  const client = createClient({
    listContainerApps: async () => [
      {
        name: 'frontend',
        resourceGroup: 'dev',
        images: [`${LOGIN_SERVER}/${REPOSITORY}:stable`],
      },
    ],
    resolveTagDigest: async () => DIGEST_A,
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
    resolveTagDigest: async () => {
      throw new Error('Unrelated images must not be resolved.');
    },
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
    resolveTagDigest: async () => {
      throw new Error('Unrelated repositories must not be resolved.');
    },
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

test('fails closed when a deployed tag cannot be resolved', async () => {
  const client = createClient({
    listContainerApps: async () => [
      {
        name: 'frontend',
        resourceGroup: 'dev',
        images: [`${LOGIN_SERVER}/${REPOSITORY}:missing`],
      },
    ],
    resolveTagDigest: async () => {
      throw new Error('tag was not found');
    },
  });

  await assert.rejects(
    collectProtectedDigests(client, {
      loginServer: LOGIN_SERVER,
      requiredApps: ['frontend'],
      repositories: [REPOSITORY],
    }),
    /tag was not found/,
  );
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
            ? [`${LOGIN_SERVER}/${REPOSITORY}:current`]
            : [`${LOGIN_SERVER}/${REPOSITORY}:rollback`],
      },
    ],
    resolveTagDigest: async (_repository, tag) =>
      tag === 'current' ? DIGEST_A : DIGEST_B,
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
