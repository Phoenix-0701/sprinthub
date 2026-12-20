import { NotFoundException, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { json, urlencoded } from 'express';
import type { Request, Response, NextFunction } from 'express';
import helmet from 'helmet';
import type { Environment } from './config/environment.js';
import { HttpExceptionFilter } from './common/http/http-exception.filter.js';
import { requestContext } from './common/http/request-context.js';

// Shared by the real server and HTTP integration tests.
export async function setupApp(app: NestExpressApplication) {
  const config = app.get(ConfigService<Environment, true>);
  const trustProxyHops = config.get('TRUST_PROXY_HOPS', { infer: true });
  app.set('trust proxy', trustProxyHops === 0 ? false : trustProxyHops);
  app.disable('x-powered-by');
  app.use(requestContext(config.get('REQUEST_LOG_ENABLED', { infer: true })));
  // Keep the rest of Helmet enabled; localhost should not be upgraded to HTTPS.
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          'upgrade-insecure-requests':
            config.get('NODE_ENV', { infer: true }) === 'production'
              ? []
              : null,
        },
      },
    }),
  );
  app.enableCors({
    origin: config.get('CORS_ORIGINS', { infer: true }),
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'Idempotency-Key',
      'X-Station-Api-Key',
    ],
    exposedHeaders: ['X-Request-Id', 'Retry-After'],
  });
  app.use(json({ limit: '1mb' }));
  app.use(urlencoded({ extended: false, limit: '1mb' }));
  const errors = new HttpExceptionFilter();
  // Handle parser errors before Nest's Express adapter turns them into generic exceptions.
  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) =>
    errors.reply(error, res),
  );
  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: false },
      validationError: { target: false, value: false },
    }),
  );
  app.useGlobalFilters(errors);

  if (config.get('SWAGGER_ENABLED', { infer: true })) {
    const options = new DocumentBuilder()
      .setTitle('Sprinthub API')
      .setDescription(
        'API nền tảng của Sprinthub. Mở một endpoint, chọn Try it out rồi Execute để gọi thử. Google Login là tùy chọn (API-105 đến API-107). Dùng Authorize với accessToken để thử API hồ sơ và nhận lời mời.',
      )
      .setVersion('1.0.0')
      .addApiKey(
        { type: 'apiKey', in: 'header', name: 'X-Station-Api-Key' },
        'stationKey',
      )
      .addBearerAuth()
      .build();
    const document = SwaggerModule.createDocument(app, options);
    SwaggerModule.setup('docs', app, document, {
      jsonDocumentUrl: 'docs-json',
      swaggerOptions: {
        persistAuthorization: false,
        displayRequestDuration: true,
      },
    });
  }
  await app.init();
  // Nest 12 scopes its 404 handler to the global prefix. Cover paths outside /api/v1 too.
  app.use((_req: Request, res: Response) =>
    errors.reply(new NotFoundException('Route not found'), res),
  );
}
