import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class ErrorResponseDto {
  @ApiProperty({ example: 503 }) statusCode: number;
  @ApiProperty({ example: 'SERVICE_UNAVAILABLE' }) code: string;
  @ApiProperty({
    oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
  })
  message: string | string[];
  @ApiPropertyOptional({
    description: 'Chỉ có khi START_SELECTION_REQUIRED.',
    type: 'array',
    items: {
      type: 'object',
      properties: {
        maDangKy: { type: 'string' },
        luotDoc: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              maLuotDoc: { type: 'string' },
              timestampGoc: { type: 'string', format: 'date-time' },
            },
          },
        },
      },
    },
  })
  candidates?: {
    maDangKy: string;
    luotDoc: { maLuotDoc: string; timestampGoc: string }[];
  }[];
  @ApiProperty({ format: 'uuid' }) requestId: string;
  @ApiProperty({ format: 'date-time' }) timestamp: string;
}
