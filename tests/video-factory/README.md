# Video factory tests

Run the API-free manifest tests with:

```sh
node --test tests/video-factory/manifest.test.mjs
```

Render/QC smoke test requires FFmpeg and FFprobe. Use a locally licensed test
clip and audio file; do not upload or publish the fixture. The distribution
worker's existing queue remains independently feature-flagged and must not be
enabled as part of these tests.
