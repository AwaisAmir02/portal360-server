import { Test, TestingModule } from '@nestjs/testing';
import { TasksService } from './tasks.service';
import { PrismaService } from '../../prisma/prisma.service';
import { RealtimeEventsService } from '../../common/services/realtime-events.service';
import { RedisService } from '../../redis/redis.service';
import { StorageService } from '../../storage/storage.service';
import { PlanLimitsService } from '../billing/plan-limits.service';
import { WorkflowAutomationService } from '../workflow-automation/workflow-automation.service';
import { RecurrenceService } from './recurrence.service';

describe('TasksService', () => {
  let service: TasksService;
  let prismaService: PrismaService;

  const mockPrismaService = {
    $transaction: jest.fn(),
    task: {
      create: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn(),
    },
    worksheet: {
      findFirst: jest.fn(),
    },
    user: {
      findMany: jest.fn(),
    },
    taskAssignee: {
      createMany: jest.fn(),
    },
  };

  const mockRealtimeEventsService = {
    emitDashboardStatsUpdated: jest.fn(),
  };

  const mockRedisService = {};
  const mockStorageService = {};
  const mockPlanLimitsService = {
    assertCanCreateTask: jest.fn(),
  };
  const mockWorkflowAutomationService = {
    handleTaskCreated: jest.fn(),
  };
  const mockRecurrenceService = {
    createSeries: jest.fn(),
    materializeSeries: jest.fn(),
    createException: jest.fn(),
    splitSeries: jest.fn(),
    rollAllHorizons: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TasksService,
        { provide: PrismaService, useValue: mockPrismaService },
        { provide: RealtimeEventsService, useValue: mockRealtimeEventsService },
        { provide: RedisService, useValue: mockRedisService },
        { provide: StorageService, useValue: mockStorageService },
        { provide: PlanLimitsService, useValue: mockPlanLimitsService },
        { provide: WorkflowAutomationService, useValue: mockWorkflowAutomationService },
        { provide: RecurrenceService, useValue: mockRecurrenceService },
      ],
    }).compile();

    service = module.get<TasksService>(TasksService);
    prismaService = module.get<PrismaService>(PrismaService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('createImmediateRecurringInstances', () => {
    it('should create immediate recurring instances when start date is today', async () => {
      const today = new Date().toISOString().split('T')[0];
      const templateTask = {
        id: 'task-1',
        title: 'Test Task',
        description: 'Test Description',
        priority: 'MEDIUM',
        worksheetId: 'worksheet-1',
        clientId: 'client-1',
        assignedTo: 'user-1',
        assignedBy: 'user-1',
        dueDate: new Date(),
        isLodgement: false,
        recurrenceRule: {
          frequency: 'daily',
          interval: 1,
          startDate: today,
          endCondition: 'after_occurrences',
          remaining: 3,
        },
      };

      const mockTx = {
        task: {
          create: jest.fn().mockResolvedValue({ id: 'new-task-1' }),
        },
        taskAssignee: {
          createMany: jest.fn(),
        },
      };

      // Test the private method by accessing it through the service
      const createInstancesMethod = (service as any).createImmediateRecurringInstances;
      const result = await createInstancesMethod.call(service, mockTx, templateTask, ['user-1'], 'user-1');

      // Should create 3 instances (all occurrences)
      expect(mockTx.task.create).toHaveBeenCalledTimes(3);
      expect(result).toBeUndefined();
    });

    it('should not create instances when start date is in the future', async () => {
      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 1);
      const tomorrowStr = tomorrow.toISOString().split('T')[0];

      const templateTask = {
        id: 'task-1',
        title: 'Test Task',
        recurrenceRule: {
          frequency: 'daily',
          interval: 1,
          startDate: tomorrowStr,
          endCondition: 'after_occurrences',
          remaining: 3,
        },
      };

      const mockTx = {
        task: {
          create: jest.fn(),
        },
        taskAssignee: {
          createMany: jest.fn(),
        },
      };

      const createInstancesMethod = (service as any).createImmediateRecurringInstances;
      const result = await createInstancesMethod.call(service, mockTx, templateTask, [], 'user-1');

      // Should not create any instances
      expect(mockTx.task.create).not.toHaveBeenCalled();
      expect(result).toBeUndefined();
    });

    it('should handle unlimited recurring tasks', async () => {
      const today = new Date().toISOString().split('T')[0];
      const templateTask = {
        id: 'task-1',
        title: 'Test Task',
        recurrenceRule: {
          frequency: 'weekly',
          interval: 1,
          startDate: today,
          endCondition: 'no_end',
        },
      };

      const mockTx = {
        task: {
          create: jest.fn().mockResolvedValue({ id: 'new-task-1' }),
        },
        taskAssignee: {
          createMany: jest.fn(),
        },
      };

      const createInstancesMethod = (service as any).createImmediateRecurringInstances;
      const result = await createInstancesMethod.call(service, mockTx, templateTask, [], 'user-1');

      // Should create 5 instances for unlimited recurring
      expect(mockTx.task.create).toHaveBeenCalledTimes(5);
      expect(result).toBeUndefined();
    });
  });
});