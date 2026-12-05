import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { Request, Response, NextFunction } from 'express';

export function requestContext(logEnabled: boolean) {
  const logger = new Logger('HTTP');
  return (req: Request, res: Response, next: NextFunction) => {
    res.locals.receivedAt = new Date();
    const started = performance.now();
    const requestId = randomUUID();
    res.locals.requestId = requestId;
    res.setHeader('X-Request-Id', requestId);
    if (logEnabled) {
      res.once('finish', () => {
        // Route template only: never log body, query, cookies, auth headers or raw URL.
        const route = req.route as { path?: unknown } | undefined;
        logger.log({
          requestId,
          method: req.method,
          route:
            typeof route?.path === 'string'
              ? route.path
              : '<unmatched-or-static>',
          statusCode: res.statusCode,
          durationMs: Math.round(performance.now() - started),
        });
      });
    }
    next();
  };
}
