import { BadRequestException } from '@nestjs/common';
import { CrmV2Service } from './crm-v2.service';

describe('CrmV2Service', () => {
  it('rejects ownership total above 100', async () => {
    const prisma = {
      crmFieldProtectionPolicyV2: { findMany: jest.fn().mockResolvedValue([]) },
    } as any;
    const workflowAutomation = { handleClientAdded: jest.fn() } as any;
    const email = { sendMail: jest.fn() } as any;
    const storage = {} as any;
    const planLimits = { assertCanCreateWorkspace: jest.fn() } as any;
    const complianceLodgement = { seedLodgementsForEntity: jest.fn() } as any;
    const service = new CrmV2Service(prisma, workflowAutomation, email, storage, planLimits, complianceLodgement);
    await expect(
      service.addClientWizard(
        { userId: 'u1', clientId: 'c1', role: 'USER' as any, email: 'a@a.com' },
        {
          entity: {
            entityName: 'A',
            entityType: 'COMPANY' as any,
            companyCategory: 'General',
            email: 'entity@example.com',
          },
          contacts: [
            {
              firstName: 'John',
              lastName: 'Doe',
              email: 'john@example.com',
              phone: '0400000000',
              role: 'Director' as any,
            },
          ],
          ownerships: [
            { ownerType: 'CONTACT' as any, ownerId: 'x', ownershipPercentage: 120 },
          ],
        },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
