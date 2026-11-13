import { Controller, Get, Inject } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { AppService } from './app.service.js';
import { ErrorResponseDto } from './common/http/error-response.dto.js';

@ApiTags('System')
@Controller()
export class AppController {
  constructor(@Inject(AppService) private readonly appService: AppService) {}

  @Get()
  @ApiOperation({ summary: 'Thông tin backend Sprinthub' })
  @ApiOkResponse({
    schema: {
      type: 'object',
      properties: {
        name: { type: 'string', example: 'sprinthub-server' },
        apiVersion: { type: 'string', example: 'v1' },
      },
      required: ['name', 'apiVersion'],
    },
  })
  @ApiTooManyRequestsResponse({ type: ErrorResponseDto })
  getInfo() {
    return this.appService.getInfo();
  }
}
