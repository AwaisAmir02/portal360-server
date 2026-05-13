import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';

export interface Lodgement {
  _id: string;
  organisationId: string;
  organisationName: string;
  isChild: boolean;
  childId?: string;
  childName?: string;
  type: string;
  frequency: string;
  financialYear: string;
  periodLabel: string;
  periodStart: string;
  periodEnd: string;
  dueDate: string;
  extensionDate?: string;
  hasExtension: boolean;
  status: string;
  taskId?: string | null;
  quarter?: number;
  month?: number;
}

@Injectable()
export class LodgementsService {
  constructor(private readonly prisma: PrismaService) {}

  private requireClient(actor: AuthenticatedUser): string {
    if (!actor.clientId) {
      throw new Error('Client ID is required');
    }
    return actor.clientId;
  }

  async getAllLodgements(actor: AuthenticatedUser) {
    const clientId = this.requireClient(actor);

    // Get all CRM entities (organizations) for this client
    const entities = await this.prisma.crmEntityV2.findMany({
      where: {
        clientId,
        status: 'ACTIVE', // Only active entities
      },
      select: {
        id: true,
        entityName: true,
        entityType: true,
      },
    });

    // Generate lodgements for each entity
    const lodgements: Lodgement[] = [];
    const currentYear = new Date().getFullYear();

    for (const entity of entities) {
      // Generate BAS lodgements (Quarterly)
      for (let quarter = 1; quarter <= 4; quarter++) {
        const quarterStart = new Date(currentYear, (quarter - 1) * 3, 1);
        const quarterEnd = new Date(currentYear, quarter * 3, 0);
        const dueDate = new Date(currentYear, quarter * 3, 28); // 28 days after quarter end

        lodgements.push({
          _id: `${entity.id}-BAS-Q${quarter}-${currentYear}`,
          organisationId: entity.id,
          organisationName: entity.entityName || 'Unknown',
          isChild: false,
          type: 'BAS',
          frequency: 'Quarterly',
          financialYear: `FY${currentYear}`,
          periodLabel: `Q${quarter} ${currentYear}`,
          periodStart: quarterStart.toISOString(),
          periodEnd: quarterEnd.toISOString(),
          dueDate: dueDate.toISOString(),
          hasExtension: false,
          status: dueDate < new Date() ? 'overdue' : 'pending',
          taskId: null,
          quarter,
        });
      }

      // Generate IAS lodgements (Monthly)
      for (let month = 1; month <= 12; month++) {
        const monthStart = new Date(currentYear, month - 1, 1);
        const monthEnd = new Date(currentYear, month, 0);
        const dueDate = new Date(currentYear, month, 21); // 21st of next month

        const monthNames = [
          'January',
          'February',
          'March',
          'April',
          'May',
          'June',
          'July',
          'August',
          'September',
          'October',
          'November',
          'December',
        ];

        lodgements.push({
          _id: `${entity.id}-IAS-M${month}-${currentYear}`,
          organisationId: entity.id,
          organisationName: entity.entityName || 'Unknown',
          isChild: false,
          type: 'IAS',
          frequency: 'Monthly',
          financialYear: `FY${currentYear}`,
          periodLabel: `${monthNames[month - 1]} ${currentYear}`,
          periodStart: monthStart.toISOString(),
          periodEnd: monthEnd.toISOString(),
          dueDate: dueDate.toISOString(),
          hasExtension: false,
          status: dueDate < new Date() ? 'overdue' : 'pending',
          taskId: null,
          month,
        });
      }

      // Generate Annual Return
      const fyEnd = new Date(currentYear, 5, 30); // June 30
      const annualDueDate = new Date(currentYear, 9, 31); // October 31

      lodgements.push({
        _id: `${entity.id}-ANNUAL-${currentYear}`,
        organisationId: entity.id,
        organisationName: entity.entityName || 'Unknown',
        isChild: false,
        type: 'Annual Return',
        frequency: 'Annual',
        financialYear: `FY${currentYear}`,
        periodLabel: `FY${currentYear}`,
        periodStart: new Date(currentYear - 1, 6, 1).toISOString(), // July 1 prev year
        periodEnd: fyEnd.toISOString(),
        dueDate: annualDueDate.toISOString(),
        hasExtension: false,
        status: annualDueDate < new Date() ? 'overdue' : 'pending',
        taskId: null,
      });
    }

    // Sort by due date
    lodgements.sort(
      (a, b) => new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime(),
    );

    return {
      success: true,
      count: lodgements.length,
      data: lodgements,
    };
  }
}
