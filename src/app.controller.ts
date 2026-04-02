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
  @Get('health')
  @ApiOperation({
    summary: 'Readiness probe (PostgreSQL + Redis)',
    description:
      'Returns 200 when DB and Redis are reachable; 503 if degraded. Use for Azure App Service health checks.',
  })
  @ApiResponse({
    status: 200,
    description: 'All checks passed',
  })
  @ApiResponse({ status: 503, description: 'Database or Redis unavailable' })
  health() {
    return this.healthService.getDetailedHealth();
  }
}
