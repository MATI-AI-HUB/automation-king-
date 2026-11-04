import { createHash } from "node:crypto";
import { createReadStream, statSync } from "node:fs";

const required = ["SUPABASE_URL", "VIDEO_UPLOAD_TOKEN", "VIDEO_JOB_ID", "ARTICLE_ID", "VIDEO_FILE"];
for (const key of required) if (!process.env[key]) throw new Error(`Missing environment variable: ${key}`);

const base = process.env.SUPABASE_URL.replace(/\/$/, "");
const auth = `Bearer ${process.env.VIDEO_UPLOAD_TOKEN}`;
const file = process.env.VIDEO_FILE;
const jobId = process.env.VIDEO_JOB_ID;
const articleId = process.env.ARTICLE_ID;
const size = statSync(file).size;
if (!file.toLowerCase().endsWith(".mp4") || size < 1 || size > 100 * 1024 * 1024) {
  throw new Error("MP4 must be non-empty and no larger than the reels bucket 100 MiB limit");
}

const sha = createHash("sha256");
for await (const chunk of createReadStream(file)) sha.update(chunk);
const sha256 = sha.digest("hex");

async function endpoint(body) {
  const response = await fetch(`${base}/functions/v1/video-upload-authorize`, {
    method: "POST",
    headers: { authorization: auth, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`Upload endpoint failed (${response.status}): ${result.error ?? "unknown"}`);
  return result;
}

const grant = await endpoint({ action: "authorize", job_id: jobId, article_id: articleId });
const signedUrl = grant.signed_url.startsWith("http") ? grant.signed_url : `${base}/storage/v1${grant.signed_url}`;
const uploadResponse = await fetch(signedUrl, {
  method: "POST",
  headers: {
    "authorization": `Bearer ${grant.token}`,
    "content-type": "video/mp4",
    "x-upsert": "false",
  },
  body: createReadStream(file),
  duplex: "half",
});
if (!uploadResponse.ok) {
  const detail = await uploadResponse.text();
  throw new Error(`Storage upload failed (${uploadResponse.status}): ${detail.slice(0, 500)}`);
}

const verified = await endpoint({
  action: "finalize",
  job_id: jobId,
  article_id: articleId,
  path: grant.path,
  size_bytes: size,
  sha256,
});
console.log(JSON.stringify(verified, null, 2));
if (!verified.verified || verified.sha256 !== sha256) throw new Error("Storage verification did not pass");
