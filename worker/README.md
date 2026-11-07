# বাংলার ভয়েস — AI Worker Pipeline

## ওভারভিউ

২৪/৭ স্বয়ংক্রিয় বাংলা সংবাদ পাইপলাইন। ৭টি এজেন্ট মিলে কাজ করে:

| # | এজেন্ট | কাজ |
|---|--------|-----|
| 1 | Collector | RSS ফিড থেকে কাঁচা সংবাদ সংগ্রহ |
| 2 | Rewriter | বাংলায় পুনর্লিখন (AI বা ডিটার্মিনিস্টিক) |
| 3 | Media | ছবি/মিডিয়া সংযুক্তি |
| 4 | Editor | মান যাচাই ও স্কোরিং |
| 5 | Publisher | ব্যাকএন্ডে প্রকাশ |
| 6 | Social | সোশ্যাল মিডিয়ায় ব্রডকাস্ট |
| 7 | Supervisor | মানব-অনুমোদন ও পর্যবেক্ষণ |

## দ্রুত শুরু

    # Dependencies ইনস্টল
    npm install

    # Environment কপি করো
    cp .env.example .env

    # ডেভেলপমেন্ট (হট-রিলোড)
    npm run dev

    # প্রোডাকশন
    npm start

## Environment Variables

| Variable | বর্ণনা | দরকারি? |
|----------|--------|---------|
| INTERVAL_MINUTES | পোলিং বিরতি (মিনিট) | ডিফল্ট: 15 |
| NEWS_RSS_URLS | কাস্টম ফিড (কমা-সেপারেটেড) | না |
| CHAT_AI_BASE_URL | AI API বেস URL | না |
| CHAT_AI_MODEL | মডেল নাম | না |
| CHAT_AI_KEY | AI API কী (খালি = অফলাইন) | না |
| BV_BASE_URL | ব্যাকএন্ড URL | হ্যাঁ |
| NEWSROOM_INGEST_KEY | Ingest সিক্রেট | হ্যাঁ |
| AUTO_PUBLISH | স্বয়ংক্রিয় প্রকাশ | না |
| TELEGRAM_BOT_TOKEN | টেলিগ্রাম বোট | না |

সম্পূর্ণ তালিকা: .env.example দেখো।

## ডকার / Railway ডিপ্লয়

    # লোকাল বিল্ড ও রান
    docker build -t bv-worker .
    docker run --env-file .env bv-worker

Railway-তে:
1. New Project > Deploy from GitHub
2. Root Directory: worker
3. Environment variables সেট করো
4. অটো-ডিপ্লয়

## স্ট্রাকচার

    worker/
    ├── src/
    │   ├── index.ts          # Entry point
    │   ├── config.ts         # Env parsing
    │   └── agents/
    │       ├── collector.ts
    │       ├── rewriter.ts
    │       ├── media.ts
    │       ├── orchestrator.ts
    │       ├── supervisor.ts
    │       ├── registry.ts
    │       ├── chain-agents.ts
    │       ├── chat.ts
    │       └── types.ts
    ├── Dockerfile
    ├── .dockerignore
    ├── package.json
    ├── tsconfig.json
    └── .env.example

## টেস্ট

    npx vitest run


## ভিডিও ডিস্ট্রিবিউশন Queue (Facebook / YouTube)

- Queue consumer: `src/agents/video-distribution.ts`; scheduled GitHub Actions workflow `.github/workflows/video-distribution.yml` প্রতি ৫ মিনিটে সর্বোচ্চ ২টি queue job process করে এবং `workflow_dispatch`-ও সমর্থন করে।
- Workflow চালাতে repository Actions secrets `SUPABASE_URL` এবং `SUPABASE_SERVICE_ROLE_KEY` আবশ্যক। এগুলো না থাকলে workflow স্পষ্টভাবে fail করবে; কোনো secret log করা হয় না।
- `private.video_distribution_config.enabled` হলো database feature flag। Production project-এ বর্তমান read-only inspection-এ এটি enabled পাওয়া গেছে। Worker-এর `VIDEO_DISTRIBUTION_WORKER_ENABLED=true` workflow নিজে সেট করে।
- Editorial approval RPC verified render asset নিশ্চিত করে, website video-কে `published` করে, generation job-কে `publishing` করে এবং enabled + identity-verified Facebook/YouTube account-এ transaction-এর মধ্যে idempotent queue rows তৈরি করে।
- Platform identity `social_platforms.names_verified=true` না হলে সেই platform queue-তে যায় না। Facebook production snapshot-এ enabled/verified; YouTube enabled হলেও identity এখনও unverified, তাই YouTube publishing gated থাকে।
- Render assets private `reels` bucket-এ থাকে। Worker approval-এর সময় সংরক্ষিত পুরোনো signed URL ব্যবহার করে না; প্রতি delivery attempt-এ `render_path` থেকে নতুন ১ ঘণ্টার signed URL তৈরি করে।
- Facebook Page native video upload: Graph API `/{page-id}/videos`; YouTube upload: OAuth refresh token + configured channel identity verification + resumable upload।
- Credentials Supabase `api_vault` থেকে runtime-এ resolve হয়; source code বা logs-এ secret রাখা হয় না।
- Existing YouTube watch/embed URLs direct media file নয়; worker কেবল verified private Storage render object-কে upload source হিসেবে নেয়। Existing catalogue videos স্বয়ংক্রিয়ভাবে পুনরায় upload করা হয় না।

**Release gate:** workflow file main branch-এ merge এবং Actions secrets যাচাই না হওয়া পর্যন্ত worker scheduling কার্যকর বলে গণ্য করা যাবে না। Queue row `succeeded`, provider video ID এবং provider URL না পাওয়া পর্যন্ত social publishing PASS নয়।
