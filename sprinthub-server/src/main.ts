import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import type { Environment } from './config/environment.js';
import { setupApp } from './setup-app.js';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
  });
  await setupApp(app);
  app.enableShutdownHooks();
  const config = app.get(ConfigService<Environment, true>);
  const port = config.get('PORT', { infer: true });
  await app.listen(port, config.get('HOST', { infer: true }));
  Logger.log(`API: http://localhost:${port}/api/v1`, 'Bootstrap');
  if (config.get('SWAGGER_ENABLED', { infer: true }))
    Logger.log(`Swagger: http://localhost:${port}/docs`, 'Bootstrap');
}
void bootstrap().catch(() => {
  Logger.error(
    'Backend startup failed. Check environment settings and port availability.',
    'Bootstrap',
  );
  process.exitCode = 1;
});
