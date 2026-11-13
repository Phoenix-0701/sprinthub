import { Controller, Get, Header, Inject } from '@nestjs/common';
import {
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { HealthCheck } from '@nestjs/terminus';
import { SkipThrottle } from '@nestjs/throttler';
import { ErrorResponseDto } from '../common/http/error-response.dto.js';
import { HealthService } from './health.service.js';

@ApiTags('Health')
@SkipThrottle()
@Controller('health')
export class HealthController {
  constructor(@Inject(HealthService) private readonly health: HealthService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @HealthCheck()
  @ApiOperation({
    summary: 'Kiểm tra backend sẵn sàng và kết nối database (giống /ready)',
  })
  @ApiServiceUnavailableResponse({ type: ErrorResponseDto })
  check() {
    return this.health.ready();
  }

  @Get('live')
  @Header('Cache-Control', 'no-store')
  @HealthCheck()
  @ApiOperation({
    summary: 'Kiểm tra ứng dụng còn hoạt động, không truy vấn database',
  })
  live() {
    return this.health.live();
  }

  @Get('ready')
  @Header('Cache-Control', 'no-store')
  @HealthCheck()
  @ApiOperation({
    summary: 'Kiểm tra sẵn sàng nhận request bằng SELECT 1 tới database',
  })
  @ApiServiceUnavailableResponse({ type: ErrorResponseDto })
  ready() {
    return this.health.ready();
  }
}
