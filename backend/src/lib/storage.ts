import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  DeleteObjectCommand,
  CreateBucketCommand,
  HeadBucketCommand,
  PutBucketCorsCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { env } from "../config";

let client: S3Client | null = null;
let bucketReady: Promise<void> | null = null;

export function storageConfigured(): boolean {
  // S3_ENDPOINT is optional: unset means the AWS default endpoint (MinIO sets it).
  return Boolean(env.S3_BUCKET && env.S3_ACCESS_KEY_ID && env.S3_SECRET_ACCESS_KEY);
}

function s3(): S3Client {
  if (!client) {
    client = new S3Client({
      region: env.S3_REGION,
      endpoint: env.S3_ENDPOINT,
      forcePathStyle: env.S3_FORCE_PATH_STYLE,
      credentials: {
        accessKeyId: env.S3_ACCESS_KEY_ID ?? "",
        secretAccessKey: env.S3_SECRET_ACCESS_KEY ?? "",
      },
    });
  }
  return client;
}

function bucket(): string {
  return env.S3_BUCKET ?? "";
}

/** Creates the private bucket on first use (MinIO locally, S3/R2 in prod). */
export async function ensureBucket(): Promise<void> {
  if (!storageConfigured()) return;
  if (!bucketReady) {
    bucketReady = (async () => {
      try {
        await s3().send(new HeadBucketCommand({ Bucket: bucket() }));
      } catch {
        try {
          await s3().send(new CreateBucketCommand({ Bucket: bucket() }));
        } catch {
          // another instance may have created it concurrently
        }
      }
      // Browsers upload straight to storage with a presigned PUT, so the bucket
      // needs CORS. Mirror the API's own CORS_ORIGIN policy.
      const origins =
        env.CORS_ORIGIN === "*"
          ? ["*"]
          : env.CORS_ORIGIN.split(",").map((origin) => origin.trim()).filter(Boolean);
      try {
        await s3().send(
          new PutBucketCorsCommand({
            Bucket: bucket(),
            CORSConfiguration: {
              CORSRules: [
                {
                  AllowedOrigins: origins.length > 0 ? origins : ["*"],
                  AllowedMethods: ["PUT", "GET", "HEAD"],
                  AllowedHeaders: ["*"],
                  ExposeHeaders: ["ETag"],
                  MaxAgeSeconds: 3600,
                },
              ],
            },
          }),
        );
      } catch {
        // some S3-compatible providers do not support bucket CORS config
      }
    })();
  }
  return bucketReady;
}

export async function presignPut(key: string, contentType: string, expiresIn = 600): Promise<string> {
  await ensureBucket();
  return getSignedUrl(
    s3(),
    new PutObjectCommand({ Bucket: bucket(), Key: key, ContentType: contentType }),
    { expiresIn },
  );
}

export async function presignGet(
  key: string,
  expiresIn = 900,
  downloadName?: string,
): Promise<string> {
  await ensureBucket();
  const command = new GetObjectCommand({
    Bucket: bucket(),
    Key: key,
    // Forces a download with a readable filename when opened.
    ...(downloadName
      ? { ResponseContentDisposition: `attachment; filename="${downloadName.replace(/["\\]/g, "")}"` }
      : {}),
  });
  return getSignedUrl(s3(), command, { expiresIn });
}

export async function putObject(key: string, body: Buffer, contentType: string): Promise<void> {
  await ensureBucket();
  await s3().send(
    new PutObjectCommand({ Bucket: bucket(), Key: key, Body: body, ContentType: contentType }),
  );
}

export async function headObject(
  key: string,
): Promise<{ size: number; contentType: string | null } | null> {
  await ensureBucket();
  try {
    const head = await s3().send(new HeadObjectCommand({ Bucket: bucket(), Key: key }));
    return { size: head.ContentLength ?? 0, contentType: head.ContentType ?? null };
  } catch {
    return null;
  }
}

export async function getObjectBuffer(key: string): Promise<Buffer | null> {
  await ensureBucket();
  try {
    const res = await s3().send(new GetObjectCommand({ Bucket: bucket(), Key: key }));
    const bytes = await res.Body?.transformToByteArray();
    return bytes ? Buffer.from(bytes) : null;
  } catch {
    return null;
  }
}

export async function deleteObject(key: string): Promise<void> {
  await ensureBucket();
  try {
    await s3().send(new DeleteObjectCommand({ Bucket: bucket(), Key: key }));
  } catch {
    // deleting an already-missing object is fine
  }
}
