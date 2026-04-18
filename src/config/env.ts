import 'dotenv/config';
import { z } from 'zod';

const EnvSchema = z.object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(8080),
    HOST: z.string().default('0.0.0.0'),
    LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error']).default('info'),

    DATABASE_URL: z.string().url().default('postgres://medrouter:medrouter@localhost:5432/medrouter'),
    PG_POOL_MIN: z.coerce.number().int().min(0).default(2),
    PG_POOL_MAX: z.coerce.number().int().min(1).default(10),
    PG_IDLE_TIMEOUT_MS: z.coerce.number().int().min(1000).default(10000),

    REDIS_URL: z.string().default('redis://localhost:6379'),

    RATE_LIMIT_MAX: z.coerce.number().int().positive().default(120),
    RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),

    OPENAI_API_KEY: z.string().default(''),
    OPENAI_BASE_URL: z.string().url().default('https://api.openai.com/v1'),
    OPENAI_MODEL: z.string().default('gpt-4o-mini'),
    PROMPT_CACHE_SIZE: z.coerce.number().int().positive().default(512),

    KMS_KEY_ID: z.string().default(''),
    AWS_REGION: z.string().default('us-west-2'),
});

export type Env = z.infer<typeof EnvSchema>;

let cached: Env | null = null;

export function getEnv(): Env {
    if (cached) return cached;
    const parsed = EnvSchema.safeParse(process.env);
    if (!parsed.success) {
        // Fail loud and early if someone deploys with a bad config. Nothing good
        // comes from starting a clinical data service on a half-configured box.
        const issues = parsed.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; ');
        throw new Error(`invalid environment: ${issues}`);
    }
    cached = parsed.data;
    return cached;
}
