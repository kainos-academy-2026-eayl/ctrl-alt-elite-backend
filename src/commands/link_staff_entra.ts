import 'dotenv/config';
import { stdin, stdout } from 'node:process';
import { createInterface } from 'node:readline/promises';
import { createDatabase } from '../config/database_config';
import { entraConfig } from '../config/entra_config';
import { errorName, log } from '../logger';
import { staffRoles } from '../models/login_model';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
class LinkInputError extends Error {}

async function main(): Promise<void> {
  if (!stdin.isTTY || !stdout.isTTY) {
    throw new LinkInputError('Staff linking requires an interactive terminal.');
  }
  const config = entraConfig(
    'true',
    process.env.ENTRA_TENANT_ID,
    process.env.ENTRA_CLIENT_ID,
  );
  if (!config) throw new LinkInputError('Entra configuration is required.');
  const prompt = createInterface({ input: stdin, output: stdout });
  try {
    const action = (await prompt.question('Action (LINK or UNLINK): ')).trim();
    const email = (await prompt.question('Existing staff email: '))
      .trim()
      .toLowerCase();
    const objectId = (
      await prompt.question('Verified Microsoft Entra user object ID: ')
    )
      .trim()
      .toLowerCase();
    const reference = (
      await prompt.question('Approved change reference: ')
    ).trim();
    if (
      !['LINK', 'UNLINK'].includes(action) ||
      !email ||
      email.length > 254 ||
      !uuid.test(objectId) ||
      !reference ||
      reference.length > 200
    ) {
      throw new LinkInputError(
        'An action, staff email, valid object ID and change reference are required.',
      );
    }
    stdout.write(
      `${action} ${email} and object ${objectId} in tenant ${config.tenantId}. Verify the identity through an independent trusted channel first.\n`,
    );
    if ((await prompt.question(`Type ${action} to continue: `)) !== action) {
      stdout.write('Operation cancelled.\n');
      return;
    }
    const database = createDatabase();
    try {
      const user = await database.user.findUnique({
        where: { email },
        select: { id: true, role: true },
      });
      if (
        !user ||
        (action === 'LINK' && !staffRoles.some((role) => role === user.role))
      ) {
        throw new LinkInputError('The email is not an eligible account.');
      }
      await database.$transaction(async (transaction) => {
        await transaction.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${user.id} FOR UPDATE`;
        const current = await transaction.user.findUnique({
          where: { id: user.id },
          select: { email: true, role: true },
        });
        if (
          !current ||
          current.email !== email ||
          (action === 'LINK' &&
            !staffRoles.some((role) => role === current.role))
        ) {
          throw new LinkInputError('Staff account changed; no changes made.');
        }
        if (action === 'LINK') {
          await transaction.staffEntraIdentity.create({
            data: { userId: user.id, tenantId: config.tenantId, objectId },
          });
        } else {
          const removed = await transaction.staffEntraIdentity.deleteMany({
            where: { userId: user.id, tenantId: config.tenantId, objectId },
          });
          if (removed.count !== 1)
            throw new LinkInputError(
              'The specified staff identity link was not found.',
            );
        }
        await transaction.staffEntraLinkAudit.create({
          data: {
            userId: user.id,
            tenantId: config.tenantId,
            objectId,
            action,
            reference,
          },
        });
      });
      log('info', 'entra_staff_identity_changed', {
        event: 'entra_staff_identity_changed',
        userId: user.id,
        action,
        reference,
      });
      stdout.write(
        `Staff identity ${action === 'LINK' ? 'linked' : 'unlinked'}.\n`,
      );
    } finally {
      await database.$disconnect();
    }
  } finally {
    prompt.close();
  }
}

main().catch((error: unknown) => {
  log('error', 'Staff identity linking failed', { error: errorName(error) });
  console.error(
    error instanceof LinkInputError
      ? error.message
      : 'Staff identity change failed. Check the audit record before retrying.',
  );
  process.exitCode = 1;
});
