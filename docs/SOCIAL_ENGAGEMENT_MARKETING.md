# Social Engagement & Direct Marketing

## What this adds
- Admin newsroom page: `/admin/social-engagement`.
- Draft queue for relevant Facebook public/page-post discussions.
- Mandatory human editorial approval before dispatch.
- Single-item publish action through the official Facebook Graph API v26.0 comments edge.
- Audit record for target, author, approval, provider comment ID, result and failure reason.
- Conservative guards: one comment per target post in 24 hours and five successful comments per newsroom UTC day.

## Operator workflow
1. Open the original Facebook post and verify it is relevant to Banglar Voice coverage.
2. Record the post URL and its Graph API post ID (`page_id_post_id`).
3. Write a specific, factual Bengali contribution. Do not paste generic promotional copy or unrelated links.
4. Save as draft.
5. A newsroom editor reviews the context and approves or rejects.
6. Publish one approved comment at a time. Facebook may reject comments on posts/pages where the Page token lacks the required access or permissions; the UI records that failure and does not retry automatically.

## Direct marketing options
The existing Social Manager and publishing calendar remain responsible for owned-channel posts. This engagement desk adds a compliant earned-engagement workflow. Cross-platform comments are intentionally not faked: Instagram, LinkedIn, X and Telegram have distinct API capabilities and permission rules. They must be implemented only against supported official APIs and verified account scopes.

## Security and production boundaries
- All endpoints are under `/api/admin` and pass through the existing newsroom role middleware.
- Database table is RLS enabled and inaccessible to anon/authenticated; server-side service role only.
- No provider token is sent to the browser.
- No scraping, browser automation, bulk comments, auto-generated mass replies, or unattended auto-commenting.
- The migration is additive. It has not been applied to Production by this PR.
- Existing Vercel deployment restrictions and provider permission scopes remain external release gates.

## Validation still required
Run frontend typecheck, lint and tests in GitHub Actions; apply migration to disposable PostgreSQL/Supabase first; verify admin role and real Facebook Page token scopes in Preview; only then request Production approval.
