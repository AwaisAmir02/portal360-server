/**
 * One-off cleanup for muhammadibrahimaltaf312@gmail.com:
 *
 *   1. Revert the Portal 360 tenant subscription back to professional_monthly
 *      (it was temporarily switched to advanced_monthly when we thought he
 *       had his own tenant).
 *   2. Delete his three throw-away CRM v2 entities ("Entity 1", "Developer
 *      Test", "Entity 1") plus his CrmContactV2 record.
 *   3. Delete his connected Gmail account row.
 *   4. Delete the User itself (cascades RefreshToken, OTP, Passkey, etc.).
 *
 * Portal 360 internal tenant (Rimsha, Awais, Alex Khan, ...) and the other
 * 36 members of the tenant are NOT touched.
 *
 * Usage:
 *   npx ts-node --compiler-options '{"module":"CommonJS"}' \
 *     scripts/delete-user-ibrahim.ts
 *   # add the flag --apply to actually commit; otherwise it's a dry-run.
 */
import 'dotenv/config';
import { SubscriptionStatus } from '@prisma/client';
import { createMigratePrisma } from './mongo-migrate/lib/prisma-client';

const TARGET_EMAIL = 'muhammadibrahimaltaf312@gmail.com';
const REVERT_PLAN_CODE = 'professional_monthly';

async function main() {
  const apply = process.argv.includes('--apply');
  const prisma = createMigratePrisma();

  try {
    const user = await prisma.user.findUnique({
      where: { email: TARGET_EMAIL },
      select: {
        id: true,
        email: true,
        clientId: true,
        firstName: true,
        lastName: true,
        role: true,
        memberKind: true,
      },
    });

    if (!user) {
      console.log(`No user found for ${TARGET_EMAIL}.`);
      return;
    }
    if (!user.clientId) {
      console.log(`User ${TARGET_EMAIL} has no clientId — nothing to scope against`);
      return;
    }

    console.log('Target user:', user);

    // 1. Find the subscription on his tenant
    const sub = await prisma.subscription.findUnique({
      where: { clientId: user.clientId },
      include: { plan: { select: { code: true } } },
    });
    console.log(
      `Tenant subscription: plan=${sub?.plan.code} status=${sub?.status}`,
    );
    const revertPlan = await prisma.plan.findUnique({
      where: { code: REVERT_PLAN_CODE },
      select: { id: true, code: true, name: true },
    });
    if (!revertPlan) throw new Error(`Plan ${REVERT_PLAN_CODE} missing`);

    // 2. CRM entities + contact owned by ibrahim
    const entities = await prisma.crmEntityV2.findMany({
      where: { clientId: user.clientId, email: TARGET_EMAIL },
      select: { id: true, entityName: true, entityType: true },
    });
    const contacts = await prisma.crmContactV2.findMany({
      where: { clientId: user.clientId, email: TARGET_EMAIL },
      select: { id: true, firstName: true, lastName: true, entityId: true },
    });

    // 3. His email account row(s)
    const emailAccounts = await prisma.emailAccount.findMany({
      where: { userId: user.id },
      select: { id: true, emailAddress: true, provider: true },
    });

    // 4. Anything that would block User.delete()? Worksheets created by him,
    //    tasks created by him, etc. We checked counts earlier — all 0.
    const worksheetsCreated = await prisma.worksheet.count({
      where: { createdBy: user.id },
    });
    const tasksCreated = await prisma.task.count({
      where: { createdBy: user.id },
    });
    const taskMultiAssignees = await prisma.taskAssignee.count({
      where: { userId: user.id },
    });
    const channelMemberships = await prisma.chatChannelMember.count({
      where: { userId: user.id },
    });

    console.log('\nPlanned changes:');
    console.log(
      `  • Revert subscription plan ${sub?.plan.code} -> ${revertPlan.code} (no other field touched)`,
    );
    console.log(`  • Delete ${entities.length} CrmEntityV2 row(s):`);
    for (const e of entities) console.log(`      - ${e.id} (${e.entityName})`);
    console.log(`  • Delete ${contacts.length} CrmContactV2 row(s):`);
    for (const c of contacts) console.log(`      - ${c.id} (${c.firstName} ${c.lastName})`);
    console.log(`  • Delete ${emailAccounts.length} EmailAccount row(s):`);
    for (const a of emailAccounts) console.log(`      - ${a.id} (${a.emailAddress})`);
    console.log(`  • Delete User ${user.id} (${user.email})`);
    console.log(
      `\nCross-check (must be zero or near-zero for clean User.delete):`,
    );
    console.log(`  worksheets created by him:     ${worksheetsCreated}`);
    console.log(`  tasks created by him:          ${tasksCreated}`);
    console.log(`  task multi-assignees:          ${taskMultiAssignees}`);
    console.log(`  chat channel memberships:      ${channelMemberships}`);

    if (!apply) {
      console.log('\nDRY RUN — pass --apply to commit the changes.');
      return;
    }

    console.log('\nApplying...');

    await prisma.$transaction(async (tx) => {
      // 1) Revert subscription plan on tenant
      if (sub && sub.plan.code !== REVERT_PLAN_CODE) {
        await tx.subscription.update({
          where: { id: sub.id },
          data: {
            planId: revertPlan.id,
            // Keep status / cycle / period as-is (already ACTIVE / MONTHLY).
            status: SubscriptionStatus.ACTIVE,
          },
        });
        console.log(`  ✓ Subscription plan reverted to ${REVERT_PLAN_CODE}`);
      } else {
        console.log(`  · Subscription already on ${REVERT_PLAN_CODE}, skip`);
      }

      // 2) Delete contacts FIRST so the entity FK from contact (if any) is gone.
      if (contacts.length) {
        const r = await tx.crmContactV2.deleteMany({
          where: { id: { in: contacts.map((c) => c.id) } },
        });
        console.log(`  ✓ Deleted ${r.count} CrmContactV2 row(s)`);
      }

      // 3) Delete entities. Their cascades drop contacts/ownerships/links.
      if (entities.length) {
        const r = await tx.crmEntityV2.deleteMany({
          where: { id: { in: entities.map((e) => e.id) } },
        });
        console.log(`  ✓ Deleted ${r.count} CrmEntityV2 row(s)`);
      }

      // 4) Email accounts
      if (emailAccounts.length) {
        const r = await tx.emailAccount.deleteMany({
          where: { id: { in: emailAccounts.map((a) => a.id) } },
        });
        console.log(`  ✓ Deleted ${r.count} EmailAccount row(s)`);
      }

      // 5) Finally drop the user (cascades to refresh tokens etc.)
      await tx.user.delete({ where: { id: user.id } });
      console.log(`  ✓ Deleted User ${user.email}`);
    });

    console.log('\nDone.');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch(async (err) => {
  console.error(err);
  process.exit(1);
});
