import { HttpException } from '@nestjs/common';

export function authError(
  status: number,
  code: string,
  message: string,
): never {
  throw new HttpException({ code, message }, status);
}
export const normalizeEmail = (email: string) => email.trim().toLowerCase();
