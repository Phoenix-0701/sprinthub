import { Body, Controller, Get, Post } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { ApiExcludeController, type OpenAPIObject } from '@nestjs/swagger';
import { IsEmail, IsInt, Min } from 'class-validator';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup-app.js';

class ProbeDto {
  @IsEmail() email: string;
  @IsInt() @Min(1) count: number;
}
// Test-only routes exercise global validation/filter; not part of the real application.
@ApiExcludeController()
@Controller('__test')
class ProbeController {
  @Post('validate') validate(@Body() body: ProbeDto) {
    return body;
  }
  @Get('failure') fail() {
    throw new Error('postgresql://password-secret@private-host token-secret');
  }
}

describe('Foundation HTTP integration (no real database)', () => {
  let app: NestExpressApplication;
  let query: ReturnType<typeof vi.fn>;

  async function create(swagger = true) {
    query = vi.fn().mockResolvedValue([{ '?column?': 1 }]);
    const module = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [ProbeController],
    })
      .overrideProvider(PrismaService)
      .useValue({ $queryRaw: query })
      .compile();
    module.get(ConfigService).set('SWAGGER_ENABLED', swagger);
    app = module.createNestApplication<NestExpressApplication>({
      bodyParser: false,
      logger: false,
    });
    await setupApp(app);
  }
  beforeEach(() => create());
  afterEach(async () => {
    await app.close();
  });

  it('serves identity under the versioned prefix', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1').expect(200);
    expect(res.body).toEqual({ name: 'sprinthub-server', apiVersion: 'v1' });
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });
  it('serves Swagger UI and an OpenAPI document with real routes', async () => {
    await request(app.getHttpServer())
      .get('/docs/')
      .expect(200)
      .expect(/swagger-ui/);
    const res = await request(app.getHttpServer())
      .get('/docs-json')
      .expect(200);
    expect(res.body.info.title).toBe('Sprinthub API');
    expect(res.body.paths['/api/v1/health/ready'].get).toBeDefined();
    expect(res.body.paths['/api/v1/health/live'].get).toBeDefined();
    expect(res.body.paths['/api/v1/__test/validate']).toBeUndefined();
  });
  it('publishes a response schema for each numbered operation and each supported success format', async () => {
    const response = await request(app.getHttpServer())
      .get('/docs-json')
      .expect(200);
    const document: OpenAPIObject = response.body;
    const operations = Object.values(document.paths)
      .flatMap((path) => [
        path.get,
        path.post,
        path.patch,
        path.put,
        path.delete,
      ])
      .filter((op) => !!op && /^API-\d+\b/.test(op.summary ?? ''));
    expect(operations.length).toBeGreaterThanOrEqual(91);
    for (const op of operations) {
      if (!op) continue;
      const successes = Object.entries(op.responses).filter(([code]) =>
        /^2\d\d$/.test(code),
      );
      expect(successes.length, op.summary).toBeGreaterThan(0);
      for (const [code, result] of successes) {
        if (code === '204') continue;
        const media =
          result && 'content' in result
            ? Object.values(result.content ?? {})
            : [];
        expect(media.length, `${op.summary} (HTTP ${code})`).toBeGreaterThan(0);
        for (const format of media) {
          expect(format.schema, op.summary).toBeDefined();
          expect(Object.keys(format.schema ?? {}), op.summary).not.toHaveLength(
            0,
          );
        }
      }
    }

    function content(id: number, code = '200') {
      const op = operations.find((item) =>
        item?.summary?.startsWith(`API-${id} `),
      );
      const result = op?.responses[code];
      expect(result, `API-${id} (HTTP ${code})`).toBeDefined();
      return result && 'content' in result ? result.content : undefined;
    }
    const binary = { schema: { type: 'string', format: 'binary' } };
    expect(content(83)).toEqual({
      'application/pdf': binary,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':
        binary,
    });
    expect(content(85)).toEqual({ 'application/pdf': binary });
    expect(content(86, '202')?.['application/json'].schema).toMatchObject({
      required: expect.arrayContaining(['batchJobId', 'maPhienBan']),
    });
    expect(content(88)).toMatchObject({
      'application/pdf': binary,
      'application/json': { schema: { oneOf: expect.any(Array) } },
    });
  });
  it('disables both Swagger UI and JSON when configured off', async () => {
    await app.close();
    await create(false);
    await request(app.getHttpServer()).get('/docs/').expect(404);
    await request(app.getHttpServer()).get('/docs-json').expect(404);
  });
  it('liveness never queries the database', async () => {
    query.mockRejectedValue(new Error('database down'));
    const res = await request(app.getHttpServer())
      .get('/api/v1/health/live')
      .expect(200);
    expect(res.body.status).toBe('ok');
    expect(query).not.toHaveBeenCalled();
  });
  it('readiness executes a database probe', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/health/ready')
      .expect(200);
    expect(res.body.details.database.status).toBe('up');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(query).toHaveBeenCalledOnce();
  });
  it('health alias checks readiness', async () => {
    await request(app.getHttpServer()).get('/api/v1/health').expect(200);
    expect(query).toHaveBeenCalledOnce();
  });
  it('database failure yields 503 without leaking connection details', async () => {
    query.mockRejectedValue(
      new Error('postgresql://password-secret@private-host/db'),
    );
    const res = await request(app.getHttpServer())
      .get('/api/v1/health/ready')
      .expect(503);
    expect(res.body).toMatchObject({
      statusCode: 503,
      code: 'SERVICE_UNAVAILABLE',
      message: 'Service unavailable',
    });
    expect(res.text).not.toContain('password-secret');
    expect(res.body.requestId).toBe(res.headers['x-request-id']);
    await request(app.getHttpServer()).get('/api/v1/health/live').expect(200);
  });
  it('database timeout returns promptly', async () => {
    query.mockImplementation(() => new Promise(() => {}));
    await request(app.getHttpServer())
      .get('/api/v1/health/ready')
      .timeout(2000)
      .expect(503);
  });
  it('accepts valid DTO values', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/__test/validate')
      .send({ email: 'runner@test.invalid', count: 1 })
      .expect(201);
    expect(res.body).toEqual({ email: 'runner@test.invalid', count: 1 });
  });
  it('rejects invalid fields, extra properties and implicit numeric coercion', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/__test/validate')
      .send({ email: 'invalid', count: '1', isAdmin: true })
      .expect(400);
    expect(res.body.message).toEqual(
      expect.arrayContaining([
        'property isAdmin should not exist',
        'email must be an email',
        'count must be an integer number',
      ]),
    );
    expect(res.body.requestId).toBe(res.headers['x-request-id']);
  });
  it('uses the same error envelope for malformed JSON and oversized bodies', async () => {
    const malformed = await request(app.getHttpServer())
      .post('/api/v1/__test/validate')
      .type('json')
      .send('{broken')
      .expect(400);
    expect(malformed.body.message).toBe('Malformed JSON body');
    const oversized = await request(app.getHttpServer())
      .post('/api/v1/__test/validate')
      .send({ value: 'a'.repeat(1024 * 1024) })
      .expect(413);
    expect(oversized.body.requestId).toBeDefined();
  });
  it('hides internal exception contents', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/__test/failure')
      .expect(500);
    expect(res.body.message).toBe('Internal server error');
    expect(res.text).not.toContain('secret');
    expect(res.body.stack).toBeUndefined();
  });
  it('uses the error envelope for unknown routes', async () => {
    const res = await request(app.getHttpServer()).get('/missing').expect(404);
    expect(res.body.code).toBe('NOT_FOUND');
  });
  it('allows the configured frontend origin, without allowing arbitrary origins', async () => {
    const allowed = await request(app.getHttpServer())
      .options('/api/v1')
      .set('Origin', 'http://localhost:3000')
      .set('Access-Control-Request-Method', 'GET')
      .expect(204);
    expect(allowed.headers['access-control-allow-origin']).toBe(
      'http://localhost:3000',
    );
    const denied = await request(app.getHttpServer())
      .get('/api/v1')
      .set('Origin', 'https://untrusted.example')
      .expect(200);
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
  });
  it('limits requests and leaves health probes available', async () => {
    const limit = Number(process.env.RATE_LIMIT_MAX);
    for (let i = 0; i < limit; i++)
      await request(app.getHttpServer()).get('/api/v1').expect(200);
    const res = await request(app.getHttpServer()).get('/api/v1').expect(429);
    expect(res.body.code).toBe('TOO_MANY_REQUESTS');
    expect(res.headers['retry-after']).toBeDefined();
    for (let i = 0; i <= limit; i++)
      await request(app.getHttpServer()).get('/api/v1/health/live').expect(200);
  });
});
