import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const validator = path.join(repo, "scripts/video-factory/validate-media-manifest.mjs");

async function runFixture(asset) {
  const dir = await mkdtemp(path.join(tmpdir(), "bv-media-"));
  try {
    await mkdir(path.join(dir, "clips"));
    const bytes = Buffer.from("fixture media bytes");
    await writeFile(path.join(dir, "clips/clip.mp4"), bytes);
    const manifest = { assets: [asset(bytes)] };
    const file = path.join(dir, "manifest.json");
    await writeFile(file, JSON.stringify(manifest));
    return spawnSync(process.execPath, [validator, file], { encoding: "utf8" });
  } finally { await rm(dir, { recursive: true, force: true }); }
}

const validAsset = (bytes) => ({
  file: "clips/clip.mp4", source_url: "https://media.example/source",
  creator: "Example Creator", license: "CC BY", license_url: "https://creativecommons.org/licenses/by/4.0/",
  sha256: createHash("sha256").update(bytes).digest("hex"),
  usage: "illustrative", on_screen_label: "প্রতীকী ফুটেজ"
});

test("accepts a file with provenance and matching checksum", async () => {
  const result = await runFixture(validAsset);
  assert.equal(result.status, 0, result.stderr);
});

test("rejects path traversal", async () => {
  const result = await runFixture((bytes) => ({ ...validAsset(bytes), file: "../outside.mp4" }));
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /path traversal/);
});

test("rejects checksum mismatch", async () => {
  const result = await runFixture((bytes) => ({ ...validAsset(bytes), sha256: "0".repeat(64) }));
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /checksum mismatch/);
});

test("requires illustrative-footage disclosure", async () => {
  const result = await runFixture((bytes) => ({ ...validAsset(bytes), on_screen_label: "" }));
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /প্রতীকী ফুটেজ/);
});
