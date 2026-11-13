import { ApiProperty } from '@nestjs/swagger';

export class ErrorResponseDto {
  @ApiProperty({ example: 503 }) statusCode: number;
  @ApiProperty({ example: 'SERVICE_UNAVAILABLE' }) code: string;
  @ApiProperty({
    oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
  })
  message: string | string[];
  @ApiProperty({ format: 'uuid' }) requestId: string;
  @ApiProperty({ format: 'date-time' }) timestamp: string;
}
