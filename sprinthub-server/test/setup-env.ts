// Test values win over .env/.env.local. Prisma is replaced by a fake in HTTP tests.
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'postgresql://test:test@127.0.0.1:1/test';
process.env.DIRECT_URL = process.env.DATABASE_URL;
process.env.SWAGGER_ENABLED = 'true';
process.env.REQUEST_LOG_ENABLED = 'false';
process.env.CORS_ORIGINS = 'http://localhost:3000';
process.env.RATE_LIMIT_MAX = '120';
process.env.HEALTH_DATABASE_TIMEOUT_MS = '100';
process.env.TRUST_PROXY_HOPS = '0';

process.env.AUTH_JWT_SECRET = 'a'.repeat(64);
process.env.AUTH_MAIL_KEY = 'b'.repeat(64);
process.env.GOOGLE_CLIENT_ID = '';
process.env.MAIL_MODE = 'local';
process.env.MAIL_WORKER_ENABLED = 'false';
process.env.VNP_TMN_CODE = 'TESTUC05';
process.env.VNP_HASH_SECRET = 'uc05_only_for_tests_0123456789ABCDEF';
process.env.VNP_RETURN_URL = 'http://localhost:3000/payments/return';
process.env.FRONTEND_URL = 'http://localhost:3000';
