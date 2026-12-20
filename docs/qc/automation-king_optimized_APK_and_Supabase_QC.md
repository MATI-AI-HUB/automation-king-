# automation-king optimized APK and Supabase QC

## APK result

The first build was a valid universal APK build, but universal APKs bundle multiple CPU ABIs. That explains the larger files. The optimized build uses `flutter build apk --split-per-abi` and each APK was test-signed with APK Signature Scheme v2/v3 and verified with `apksigner`.

For a normal modern Android phone, install the `arm64-v8a` file. Do not install the x86_64 file on a normal phone. The `armeabi-v7a` file is for older 32-bit ARM devices.

| App | arm64-v8a | armeabi-v7a | x86_64 |
|---|---:|---:|---:|
| Admin | 21.4 MB | 18.8 MB | 22.6 MB |
| Reader | 21.6 MB | 19.0 MB | 22.7 MB |
| Reporter | 98.7 MB | 78.0 MB | 79.0 MB |
| Studio | 21.2 MB | 18.6 MB | 22.4 MB |
| TV | 23.1 MB | 20.5 MB | 24.3 MB |

Reporter is larger because it includes Agora live video, camera, audio and native streaming libraries. Its size is consistent with the ABI-specific build and is not evidence of a fake or corrupted APK.

## Supabase/backend verification

- Connected project: `MATI-AI-HUB's Project` (`fqqdpngmftoddffvdukn`)
- Supabase status: `ACTIVE_HEALTHY`
- Remote latest migration: `20261104225016_reduce_vercel_cron_frequency`
- Local latest migration: `20261104225016_reduce_vercel_cron_frequency`
- No unapplied repository migration was identified.
- Latest recorded newsroom cron run returned success: fetched 48, processed 2, published 2, failed 0.
- Public API checks currently return HTTP 402 `DEPLOYMENT_DISABLED` for `https://banglarvoice24news.com/api/public/feed.json` and `/api/bv/health`. This is a hosting/deployment availability blocker, not a Supabase schema mismatch.
- Direct Supabase REST access without an API key correctly returns HTTP 401; no key was embedded in the APK.

## Signing limitation

These are test-signed APKs because the repository does not contain a production keystore. They are suitable for device installation/testing, but not for Play Store or production release until the owner supplies/uses the production signing key.
