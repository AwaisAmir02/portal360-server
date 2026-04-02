import { Test, TestingModule } from '@nestjs/testing';
import { AppController } from './app.controller';
import { HealthService } from './health/health.service';

describe('AppController', () => {
  let appController: AppController;

  beforeEach(async () => {
    const app: TestingModule = await Test.createTestingModule({
      controllers: [AppController],
      providers: [
        {
          provide: HealthService,
          useValue: {
            getDetailedHealth: jest.fn().mockResolvedValue({
              status: 'ok',
              service: 'portal360-backend',
              timestamp: '2026-01-01T00:00:00.000Z',
              checks: {
                database: { status: 'up' },
                redis: { status: 'up' },
              },
            }),
          },
        },
      ],
    }).compile();

    appController = app.get<AppController>(AppController);
  });

  describe('health', () => {
    it('should return ok payload', async () => {
      const res = await appController.health();
      expect(res.status).toBe('ok');
      expect(res.service).toBe('portal360-backend');
      expect(res.timestamp).toBeDefined();
    });
  });
});
