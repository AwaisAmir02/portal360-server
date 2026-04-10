import { Test, TestingModule } from '@nestjs/testing';
import { PrismaService } from './prisma.service';
import { PrismaClientManager } from './prisma-client.manager';
import { TenantContextService } from '../tenant/tenant-context.service';

describe('PrismaService', () => {
  let service: PrismaService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TenantContextService,
        {
          provide: PrismaClientManager,
          useValue: {
            createRoutingProxy: () => ({
              $connect: async () => undefined,
              $disconnect: async () => undefined,
            }),
          },
        },
        {
          provide: PrismaService,
          useFactory: (manager: PrismaClientManager) =>
            manager.createRoutingProxy(),
          inject: [PrismaClientManager],
        },
      ],
    }).compile();

    service = module.get<PrismaService>(PrismaService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });
});
