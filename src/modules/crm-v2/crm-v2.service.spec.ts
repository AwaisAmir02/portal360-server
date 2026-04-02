import { BadRequestException } from '@nestjs/common';
import { CrmV2Service } from './crm-v2.service';

describe('CrmV2Service', () => {
  it('rejects ownership total above 100', async () => {
    const prisma = {
      crmFieldProtectionPolicyV2: { findMany: jest.fn().mockResolvedValue([]) },
    } as any;
    const service = new CrmV2Service(prisma);
    await expect(
      service.addClientWizard(
        { userId: 'u1', clientId: 'c1', role: 'USER' as any, email: 'a@a.com' },
        {
          entity: { entityName: 'A', entityType: 'COMPANY' as any },
          contacts: [{ firstName: 'John' }],
          ownerships: [{ ownerType: 'CONTACT' as any, ownerId: 'x', percentage: 120 }],
        },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
