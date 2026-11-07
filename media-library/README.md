# Curated media library

This directory is for manually downloaded, individually reviewed media. It does
not call stock-media APIs and does not treat illustrative stock footage as
evidence of a real event.

For every asset, record its original source URL, creator, exact applicable
license, license URL, download date and SHA-256 in `manifest.json`. Copy
`manifest.example.json` and replace every placeholder. The validator rejects
placeholder checksums, missing files, traversal paths and unreviewed license
labels.

Use only media whose individual license permits the intended commercial/editorial
use. A site-wide license summary is not proof that a particular asset is
licensed. Keep attribution where required by the asset's license. For stock or
illustrative footage, show the visible Bengali label **প্রতীকী ফুটেজ** in the
video. Never imply that stock footage depicts the reported event.

Do not commit copyrighted downloads to Git. Store large media in the approved
private Supabase Storage bucket after editorial review; keep only manifests and
small licensed design assets in this repository.
