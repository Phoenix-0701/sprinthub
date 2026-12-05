import type { ApiResponseSchemaHost } from '@nestjs/swagger';

export type ResponseSchema = ApiResponseSchemaHost['schema'];
type Properties = Record<string, ResponseSchema>;

export const textValue: ResponseSchema = { type: 'string' };
export const integer: ResponseSchema = { type: 'integer' };
export const numeric: ResponseSchema = { type: 'number' };
export const booleanValue: ResponseSchema = { type: 'boolean' };
export const timestamp: ResponseSchema = {
  type: 'string',
  format: 'date-time',
};
// Prisma.Decimal serializes as a string unless the service explicitly converts it.
export const decimalString: ResponseSchema = {
  type: 'string',
  example: '10.5',
};
export const binaryFile: ResponseSchema = { type: 'string', format: 'binary' };

export function objectSchema(
  required: Properties,
  optional: Properties = {},
): ResponseSchema {
  const keys = Object.keys(required);
  return {
    type: 'object',
    properties: { ...required, ...optional },
    ...(keys.length ? { required: keys } : {}),
  };
}
export function arrayOf(items: ResponseSchema): ResponseSchema {
  return { type: 'array', items };
}
export function nullable(schema: ResponseSchema): ResponseSchema {
  return {
    ...schema,
    nullable: true,
    ...(schema.enum ? { enum: [...schema.enum, null] } : {}),
  };
}
export function values(...allowed: string[]): ResponseSchema {
  return { type: 'string', enum: allowed };
}
export function paginated(
  item: ResponseSchema,
  extra: Properties = {},
): ResponseSchema {
  return objectSchema({
    items: arrayOf(item),
    page: integer,
    limit: integer,
    total: integer,
    ...extra,
  });
}

export const auditEntry = objectSchema({
  id: textValue,
  createdAt: timestamp,
  entityType: textValue,
  entityId: textValue,
  action: textValue,
  actorUserId: nullable(textValue),
  reason: nullable(textValue),
  beforeData: {
    description:
      'Dữ liệu JSON trước thao tác, phụ thuộc loại sự kiện. Có thể là null.',
  },
  afterData: {
    description:
      'Dữ liệu JSON sau thao tác, phụ thuộc loại sự kiện. Có thể là null.',
  },
});
