import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Durable Cloud Object Storage Bridge (Zero External SDK Dependencies).
 *
 * Prevents ephemeral container restarts from wiping generated broadcast cards (.png),
 * synthesized audio bulletins (.wav), or FFmpeg H.264 MP4 renders (.mp4).
 *
 * Supported backends (evaluated in priority order):
 *   1. S3-compatible / Cloudflare R2 via native AWS Signature V4 (`S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`)
 *   2. Supabase Storage REST API (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, optional `SUPABASE_STORAGE_BUCKET`)
 */

export type ObjectStorageBackend = 's3_compatible' | 'supabase_storage' | 'local_ephemeral';

export interface ObjectStorageConfig {
  backend: ObjectStorageBackend;
  configured: boolean;
  bucket: string | null;
  endpoint: string | null;
  publicBaseUrl: string | null;
}

export interface ObjectUploadResult {
  mirrored: boolean;
  backend: ObjectStorageBackend;
  objectKey: string;
  publicUrl: string | null;
  detail: string;
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function sha256Hex(data: Buffer | string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function sanitizeObjectKey(rawKey: string): string {
  return rawKey
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .replace(/\.\.+/g, '.')
    .replace(/[^a-zA-Z0-9/_\-.]/g, '_');
}

export function inferMediaContentType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case '.mp4':
      return 'video/mp4';
    case '.wav':
      return 'audio/wav';
    case '.mp3':
      return 'audio/mpeg';
    case '.png':
      return 'image/png';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.webp':
      return 'image/webp';
    default:
      return 'application/octet-stream';
  }
}

export function resolveObjectStorageConfig(
  env: NodeJS.ProcessEnv = process.env,
): ObjectStorageConfig {
  const s3Endpoint = env.S3_ENDPOINT?.trim().replace(/\/+$/, '');
  const s3Bucket = env.S3_BUCKET?.trim();
  const s3AccessKey = env.S3_ACCESS_KEY_ID?.trim();
  const s3SecretKey = env.S3_SECRET_ACCESS_KEY?.trim();

  if (s3Endpoint && s3Bucket && s3AccessKey && s3SecretKey) {
    const parsed = new URL(s3Endpoint);
    if (parsed.protocol !== 'https:') {
      throw new Error(`Unsafe S3_ENDPOINT protocol "${parsed.protocol}" (HTTPS required).`);
    }
    const publicBase =
      env.STORAGE_PUBLIC_BASE_URL?.trim().replace(/\/+$/, '') ||
      `${s3Endpoint}/${s3Bucket}`;
    return {
      backend: 's3_compatible',
      configured: true,
      bucket: s3Bucket,
      endpoint: s3Endpoint,
      publicBaseUrl: publicBase,
    };
  }

  const supabaseUrl = env.SUPABASE_URL?.trim().replace(/\/+$/, '');
  const supabaseKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (supabaseUrl && supabaseKey) {
    const bucket = env.SUPABASE_STORAGE_BUCKET?.trim() || 'banglar-voice-media';
    return {
      backend: 'supabase_storage',
      configured: true,
      bucket,
      endpoint: `${supabaseUrl}/storage/v1`,
      publicBaseUrl: `${supabaseUrl}/storage/v1/object/public/${bucket}`,
    };
  }

  return {
    backend: 'local_ephemeral',
    configured: false,
    bucket: null,
    endpoint: null,
    publicBaseUrl: null,
  };
}

/**
 * Generates an AWS Signature Version 4 signed PUT request for S3 / Cloudflare R2.
 */
export function signS3PutRequest(params: {
  endpoint: string;
  bucket: string;
  objectKey: string;
  body: Buffer;
  contentType: string;
  accessKeyId: string;
  secretAccessKey: string;
  region?: string;
  now?: Date;
}): { url: string; headers: Record<string, string> } {
  const now = params.now ?? new Date();
  const region = params.region?.trim() || 'auto';
  const service = 's3';
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const safeKey = sanitizeObjectKey(params.objectKey);
  const baseEndpoint = params.endpoint.replace(/\/+$/, '');
  const fullUrl = `${baseEndpoint}/${params.bucket}/${safeKey}`;
  const parsed = new URL(fullUrl);
  const payloadHash = sha256Hex(params.body);

  const canonicalHeaders =
    `content-type:${params.contentType}\n` +
    `host:${parsed.host}\n` +
    `x-amz-content-sha256:${payloadHash}\n` +
    `x-amz-date:${amzDate}\n`;
  const signedHeaders = 'content-type;host;x-amz-content-sha256;x-amz-date';

  const canonicalRequest = [
    'PUT',
    parsed.pathname,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256(`AWS4${params.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = crypto
    .createHmac('sha256', kSigning)
    .update(stringToSign, 'utf8')
    .digest('hex');

  return {
    url: fullUrl,
    headers: {
      'Content-Type': params.contentType,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
      Authorization: `AWS4-HMAC-SHA256 Credential=${params.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    },
  };
}

/**
 * Mirrors a local generated media artifact to configured durable cloud object storage.
 * Returns cleanly without throwing when object storage is unconfigured or unreachable.
 */
export async function mirrorMediaFileToObjectStorage(params: {
  localFilePath: string;
  objectKey: string;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
}): Promise<ObjectUploadResult> {
  const env = params.env ?? process.env;
  const fetchFn = params.fetchImpl ?? fetch;
  const safeKey = sanitizeObjectKey(params.objectKey);

  let cfg: ObjectStorageConfig;
  try {
    cfg = resolveObjectStorageConfig(env);
  } catch (err) {
    return {
      mirrored: false,
      backend: 'local_ephemeral',
      objectKey: safeKey,
      publicUrl: null,
      detail: err instanceof Error ? err.message : 'Invalid object storage config',
    };
  }

  if (!cfg.configured || !cfg.bucket) {
    return {
      mirrored: false,
      backend: 'local_ephemeral',
      objectKey: safeKey,
      publicUrl: null,
      detail: 'Durable object storage not configured (using container /api/media disk).',
    };
  }

  if (!fs.existsSync(params.localFilePath)) {
    return {
      mirrored: false,
      backend: cfg.backend,
      objectKey: safeKey,
      publicUrl: null,
      detail: `Local artifact missing for object mirror: ${path.basename(params.localFilePath)}`,
    };
  }

  const bytes = fs.readFileSync(params.localFilePath);
  const contentType = inferMediaContentType(params.localFilePath);

  if (cfg.backend === 's3_compatible' && cfg.endpoint) {
    try {
      const signed = signS3PutRequest({
        endpoint: cfg.endpoint,
        bucket: cfg.bucket,
        objectKey: safeKey,
        body: bytes,
        contentType,
        accessKeyId: env.S3_ACCESS_KEY_ID!.trim(),
        secretAccessKey: env.S3_SECRET_ACCESS_KEY!.trim(),
        region: env.S3_REGION?.trim() || 'auto',
      });
      const res = await fetchFn(signed.url, {
        method: 'PUT',
        headers: signed.headers,
        body: new Uint8Array(bytes),
        signal: AbortSignal.timeout(30_000),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        return {
          mirrored: false,
          backend: 's3_compatible',
          objectKey: safeKey,
          publicUrl: null,
          detail: `S3/R2 upload returned HTTP ${res.status}: ${errText.slice(0, 120)}`,
        };
      }
      const publicUrl = `${cfg.publicBaseUrl}/${safeKey}`;
      return {
        mirrored: true,
        backend: 's3_compatible',
        objectKey: safeKey,
        publicUrl,
        detail: `Mirrored to S3/R2 bucket "${cfg.bucket}" (${publicUrl})`,
      };
    } catch (err) {
      return {
        mirrored: false,
        backend: 's3_compatible',
        objectKey: safeKey,
        publicUrl: null,
        detail: `S3/R2 mirror error: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  if (cfg.backend === 'supabase_storage' && cfg.endpoint) {
    const supabaseKey = env.SUPABASE_SERVICE_ROLE_KEY!.trim();
    const uploadUrl = `${cfg.endpoint}/object/${encodeURIComponent(cfg.bucket)}/${safeKey}`;
    try {
      const res = await fetchFn(uploadUrl, {
        method: 'POST',
        headers: {
          apikey: supabaseKey,
          Authorization: `Bearer ${supabaseKey}`,
          'Content-Type': contentType,
          'x-upsert': 'true',
        },
        body: new Uint8Array(bytes),
        signal: AbortSignal.timeout(30_000),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        return {
          mirrored: false,
          backend: 'supabase_storage',
          objectKey: safeKey,
          publicUrl: null,
          detail: `Supabase Storage upload returned HTTP ${res.status}: ${errText.slice(0, 120)}`,
        };
      }
      const publicUrl = `${cfg.publicBaseUrl}/${safeKey}`;
      return {
        mirrored: true,
        backend: 'supabase_storage',
        objectKey: safeKey,
        publicUrl,
        detail: `Mirrored to Supabase Storage "${cfg.bucket}" (${publicUrl})`,
      };
    } catch (err) {
      return {
        mirrored: false,
        backend: 'supabase_storage',
        objectKey: safeKey,
        publicUrl: null,
        detail: `Supabase Storage error: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  return {
    mirrored: false,
    backend: 'local_ephemeral',
    objectKey: safeKey,
    publicUrl: null,
    detail: 'Object storage skipped.',
  };
}
