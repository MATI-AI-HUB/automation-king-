# Video factory: render and editorial handoff

## What this patch adds

- Deterministic FFmpeg H.264/AAC MP4 renderer for vertical (1080x1920) and
  landscape (1920x1080) outputs.
- FFprobe technical QC, black-frame/silence diagnostic logs and SHA-256 output.
- API-free, provenance-first media manifest and validator.
- Node built-in tests for path traversal, checksum integrity and stock-footage
  disclosure.

It does not change production Supabase, Vercel, existing newsroom publishing,
or social credentials. It does not automatically publish.

## Render

Install FFmpeg/FFprobe and Python 3. Supply one approved visual source, Bengali
voice audio and timed Bengali SRT/ASS captions (mandatory):

```sh
bash scripts/video-factory/render.sh \
  --input media-library/clips/approved-visual.mp4 \
  --audio work/voice-bn.mp3 \
  --captions work/captions.ass \
  --format vertical \
  --output work/output/reel.mp4

bash scripts/video-factory/qc.sh work/output/reel.mp4 vertical
```

For website/YouTube landscape output, use `--format landscape` and pass
`landscape` to QC. Tune `PRESET` and `CRF` only after benchmarking on the
actual runner. CRF is quality-based, not a guaranteed file-size target.
Measure at least ten representative renders and report median and p95 duration
before setting a production SLA.

## Editorial and distribution boundary

The intended handoff remains:

`render -> QC -> private Storage -> needs_review -> editor approval -> distribution queue`.

The existing distribution consumer is already present in
`worker/src/agents/video-distribution.ts` and polls only when
`VIDEO_DISTRIBUTION_WORKER_ENABLED=true`. The database queue also has its own
feature gate. This patch deliberately does not turn either gate on.

The current worker requires `videos.status='published'` before provider
upload, while the audited approval RPC transitions the generation job to
`publishing`. Verify the separate website video publication/status transition
in the full preview integration before enabling the social consumer. Do not
bypass editorial approval or change the worker to publish drafts.

YouTube must remain blocked until the worker verifies the configured channel
ID against the authenticated channel identity. No credentials belong in Git,
workflow logs, or queue payloads.

## Checks

```sh
node --test tests/video-factory/manifest.test.mjs
bash scripts/video-factory/qc.sh work/output/reel.mp4 vertical
```

A passing technical QC is not editorial approval. Bengali pronunciation,
caption timing, scene relevance/continuity, factual accuracy and disclosure
must be reviewed by an editor before publication.
