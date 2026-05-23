import { Test, TestingModule } from '@nestjs/testing';
import { RecurrenceService } from './recurrence.service';
import { PrismaService } from '../../prisma/prisma.service';

describe('RecurrenceService', () => {
  let service: RecurrenceService;

  const mockPrismaService = {
    recurringTaskSeries: {
      create: jest.fn(),
      findUnique: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn(),
    },
    recurrenceException: {
      upsert: jest.fn(),
    },
    task: {
      upsert: jest.fn(),
      update: jest.fn(),
    },
    $transaction: jest.fn((callback) => callback(mockPrismaService)),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RecurrenceService,
        { provide: PrismaService, useValue: mockPrismaService },
      ],
    }).compile();

    service = module.get<RecurrenceService>(RecurrenceService);

    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('createSeries', () => {
    it('should normalize and create a new series and materialize its first horizon', async () => {
      const mockSeries = {
        id: 'series-123',
        clientId: 'client-1',
        templateData: { title: 'Audit Worksheet Task' },
        rrule: 'FREQ=DAILY;INTERVAL=1',
        timezone: 'Australia/Sydney',
        startDate: new Date('2026-05-23T00:00:00.000Z'),
        endCondition: { type: 'never' },
        status: 'active',
        exceptions: [],
      };

      mockPrismaService.recurringTaskSeries.create.mockResolvedValue(mockSeries);
      mockPrismaService.recurringTaskSeries.findUnique.mockResolvedValue(mockSeries);
      mockPrismaService.task.upsert.mockResolvedValue({});

      const seriesId = await service.createSeries({
        clientId: 'client-1',
        templateData: { title: 'Audit Worksheet Task' },
        rrule: 'FREQ=DAILY;INTERVAL=1',
        timezone: 'Australia/Sydney',
        startDate: '2026-05-23T09:00:00',
        endCondition: { type: 'never' },
      });

      expect(seriesId).toEqual('series-123');
      expect(mockPrismaService.recurringTaskSeries.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            clientId: 'client-1',
            rrule: 'FREQ=DAILY;INTERVAL=1',
            timezone: 'Australia/Sydney',
          }),
        }),
      );
    });
  });

  describe('materializeSeries', () => {
    beforeEach(() => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2026-05-23T00:00:00.000Z'));
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('should expand rrule and materialize occurrences inside the horizon while skipping deleted exceptions', async () => {
      const mockSeries = {
        id: 'series-123',
        clientId: 'client-1',
        templateData: { title: 'Daily Sync', priority: 'MEDIUM', worksheetId: 'ws-1', createdBy: 'u-1', assignedTo: 'u-2', billingMode: 'time' },
        rrule: 'FREQ=DAILY;INTERVAL=1',
        timezone: 'UTC',
        startDate: new Date('2026-05-20T00:00:00.000Z'),
        endCondition: { type: 'never' },
        status: 'active',
        exceptions: [
          // A deleted exception on May 21st
          {
            occurrenceDate: new Date('2026-05-21T00:00:00.000Z'),
            isDeleted: true,
          },
          // An override exception on May 22nd
          {
            occurrenceDate: new Date('2026-05-22T00:00:00.000Z'),
            isDeleted: false,
            overrides: { title: 'Special Friday Sync' },
          },
        ],
      };

      mockPrismaService.recurringTaskSeries.findUnique.mockResolvedValue(mockSeries);
      mockPrismaService.task.upsert.mockResolvedValue({});

      // Horizon of 3 days from May 23rd means we expand from startDate (May 20) until May 26.
      // Generated: May 20, 21, 22, 23, 24, 25, 26.
      // May 21 is deleted exception -> skipped.
      // Total materialize tasks: 6 (May 20, 22, 23, 24, 25, 26).
      await service.materializeSeries('series-123', 3);

      expect(mockPrismaService.task.upsert).toHaveBeenCalledTimes(6);
      expect(mockPrismaService.task.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          create: expect.objectContaining({
            title: 'Special Friday Sync', // Overridden for May 22nd
          }),
        }),
      );
    });
  });

  describe('createException', () => {
    it('should upsert a recurrence exception', async () => {
      mockPrismaService.recurrenceException.upsert.mockResolvedValue({});

      const exceptionDate = new Date('2026-05-24T00:00:00.000Z');
      await service.createException({
        seriesId: 'series-123',
        occurrenceDate: exceptionDate,
        isDeleted: true,
        overrides: { title: 'Modified' },
      });

      expect(mockPrismaService.recurrenceException.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            seriesId_occurrenceDate: {
              seriesId: 'series-123',
              occurrenceDate: exceptionDate,
            },
          },
          create: expect.objectContaining({
            seriesId: 'series-123',
            occurrenceDate: exceptionDate,
            isDeleted: true,
          }),
        }),
      );
    });
  });

  describe('splitSeries', () => {
    it('should end the old series and start a new series at splitDate', async () => {
      const mockNewSeries = {
        id: 'series-456',
        clientId: 'client-1',
        templateData: { title: 'Updated Task Title' },
        rrule: 'FREQ=DAILY;INTERVAL=1',
        timezone: 'UTC',
        startDate: new Date('2026-06-01T00:00:00.000Z'),
        endCondition: { type: 'never' },
        status: 'active',
        exceptions: [],
      };
      
      mockPrismaService.recurringTaskSeries.update.mockResolvedValue({});
      mockPrismaService.recurringTaskSeries.create.mockResolvedValue(mockNewSeries);
      mockPrismaService.recurringTaskSeries.findUnique.mockResolvedValue(mockNewSeries);
      mockPrismaService.task.upsert.mockResolvedValue({});

      const splitDate = new Date('2026-06-01T00:00:00.000Z');
      const newSeriesId = await service.splitSeries({
        oldSeriesId: 'series-123',
        splitDate,
        newTemplateData: { title: 'Updated Task Title' },
        newRRule: 'FREQ=DAILY;INTERVAL=1',
        clientId: 'client-1',
      });

      expect(newSeriesId).toEqual('series-456');
      expect(mockPrismaService.recurringTaskSeries.update).toHaveBeenCalledWith({
        where: { id: 'series-123' },
        data: { status: 'ended' },
      });
    });
  });

  describe('rollAllHorizons', () => {
    it('should find all active series and roll/materialize occurrences', async () => {
      const mockActiveSeries = [
        {
          id: 'series-1',
          status: 'active',
          materializeAheadDays: 90,
          startDate: new Date(),
          rrule: 'FREQ=DAILY',
          templateData: { title: 'Daily Task', priority: 'MEDIUM', worksheetId: 'ws-1', createdBy: 'u-1', assignedTo: 'u-2', billingMode: 'time' },
        },
        {
          id: 'series-2',
          status: 'active',
          materializeAheadDays: 60,
          startDate: new Date(),
          rrule: 'FREQ=WEEKLY',
          templateData: { title: 'Weekly Task', priority: 'MEDIUM', worksheetId: 'ws-1', createdBy: 'u-1', assignedTo: 'u-2', billingMode: 'time' },
        },
      ];

      mockPrismaService.recurringTaskSeries.findMany.mockResolvedValue(mockActiveSeries);
      mockPrismaService.recurringTaskSeries.findUnique
        .mockResolvedValueOnce({ ...mockActiveSeries[0], exceptions: [] })
        .mockResolvedValueOnce({ ...mockActiveSeries[1], exceptions: [] });

      await service.rollAllHorizons();

      expect(mockPrismaService.recurringTaskSeries.findMany).toHaveBeenCalledWith({
        where: { status: 'active' },
      });
      expect(mockPrismaService.recurringTaskSeries.update).toHaveBeenCalledTimes(2);
    });
  });
});
