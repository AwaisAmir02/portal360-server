import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from './common/decorators/public.decorator';
import { HealthService } from './health/health.service';

@ApiTags('Health')
@Controller()
export class AppController {
  constructor(private readonly healthService: HealthService) {}

  @Public()
  @SkipThrottle()
  @Get('livez')
  @ApiOperation({
    summary: 'Liveness probe',
    description:
      'Returns 200 when the NestJS process is running. Use for Azure warmup and container liveness.',
  })
  @ApiResponse({
    status: 200,
    description: 'Process is alive',
  })
  livez() {
    return {
      status: 'ok' as const,
      service: 'portal360-backend',
      timestamp: new Date().toISOString(),
    };
  }

  @Public()
  @SkipThrottle()
  @Get('readyz')
  @ApiOperation({
    summary: 'Readiness probe (PostgreSQL + Redis)',
    description:
      'Returns 200 when DB and Redis are reachable; 503 if degraded. Use for infrastructure readiness checks, not warmup.',
  })
  @ApiResponse({
    status: 200,
    description: 'All checks passed',
  })
  @ApiResponse({ status: 503, description: 'Database or Redis unavailable' })
  readyz() {
    return this.healthService.getDetailedHealth();
  }
}
