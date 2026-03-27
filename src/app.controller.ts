import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from './common/decorators/public.decorator';

@ApiTags('Health')
@Controller()
export class AppController {
  @Public()
  @SkipThrottle()
  @Get('health')
  @ApiOperation({ summary: 'Liveness probe' })
  @ApiResponse({
    status: 200,
    description: 'Service is up',
    schema: {
      example: {
        success: true,
        message: 'Success',
        data: {
          status: 'ok',
          service: 'portal360-backend',
          timestamp: '2025-01-01T00:00:00.000Z',
        },
      },
    },
  })
  health() {
    return {
      status: 'ok',
      service: 'portal360-backend',
      timestamp: new Date().toISOString(),
    };
  }
}
