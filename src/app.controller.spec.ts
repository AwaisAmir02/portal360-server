import { Test, TestingModule } from '@nestjs/testing';
import { AppController } from './app.controller';

describe('AppController', () => {
  let appController: AppController;

  beforeEach(async () => {
    const app: TestingModule = await Test.createTestingModule({
      controllers: [AppController],
    }).compile();

    appController = app.get<AppController>(AppController);
  });

  describe('health', () => {
    it('should return ok payload', () => {
      const res = appController.health();
      expect(res.status).toBe('ok');
      expect(res.service).toBe('portal360-backend');
      expect(res.timestamp).toBeDefined();
    });
  });
});
