import { z } from "zod";

const envSchema = z.object({
  DATABASE_URL: z.string().min(1),
  PORT: z.coerce.number().int().positive().default(4000),
  HOST: z.string().default("0.0.0.0"),
  JWT_SECRET: z.string().min(16, "JWT_SECRET must be at least 16 chars — set a long random value in .env"),
  JWT_EXPIRES_IN: z.string().default("7d"),
  FEE_PERCENT: z.coerce.number().int().min(0).max(100).default(10),
  CORS_ORIGIN: z.string().default("*"),
  // Optional integrations: endpoints using them return 503 when unset.
  S3_ENDPOINT: z.string().url().optional(),
  S3_REGION: z.string().default("us-east-1"),
  S3_BUCKET: z.string().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  S3_FORCE_PATH_STYLE: z
    .string()
    .default("true")
    .transform((v) => v !== "false"),
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().default("gemini-3-flash-preview"),
  // Tried only when the primary model returns 404 (model not available to this key).
  GEMINI_MODEL_FALLBACK: z.string().optional(),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  // eslint-disable-next-line no-console
  console.error("Invalid environment:", parsed.error.flatten().fieldErrors);
  throw new Error("Invalid environment configuration — see .env.example");
}

export const env = parsed.data;
