# বাংলার ভয়েস — সেটআপ গাইড

## প্রজেক্ট স্ট্রাকচার

    Banglarvoice-apps/
    ├── frontend/              # Next.js 14 ওয়েব অ্যাপ
    ├── mobile_monorepo/       # Flutter অ্যাপস (৫টি)
    ├── worker/                # AI পাইপলাইন ওয়ার্কার
    ├── backend/               # PocketBase (Go binary)
    ├── supabase/              # Supabase (Edge Functions + Migrations)
    ├── docs/                  # ডকুমেন্টেশন
    └── .github/workflows/     # CI/CD

## Prerequisites

- Node.js 20+
- Flutter 3.24+ (মোবাইল ডেভেলপমেন্টের জন্য)
- Docker (ব্যাকএন্ড ও ওয়ার্কার ডিপ্লয়ের জন্য)
- Supabase CLI (optional)

## Frontend সেটআপ

    cd frontend
    cp .env.example .env.local
    # .env.local-এ মান বসাও
    npm install --legacy-peer-deps
    npm run dev
    # http://localhost:3000

### Vercel Deploy

1. Vercel-এ প্রজেক্ট ইমপোর্ট করো
2. Root Directory: frontend
3. Framework: Next.js (অটো-ডিটেক্ট)
4. Environment Variables সেট করো (.env.example দেখো)
5. Deploy

## Worker সেটআপ

    cd worker
    cp .env.example .env
    # .env-এ মান বসাও
    npm install
    npm run dev

### Railway Deploy

1. railway.app > New Project > Deploy from GitHub
2. Root Directory: worker
3. Environment variables সেট করো
4. অটো-ডিপ্লয়

## ব্যাকএন্ড (PocketBase)

    cd backend
    docker build -t bv-backend .
    docker run -p 8090:8090 bv-backend

## মোবাইল অ্যাপ

    cd mobile_monorepo/apps/reader_app
    flutter pub get
    flutter run

### APK বিল্ড (লোকাল)

    flutter build apk --release

### APK বিল্ড (CI)

main ব্রাঞ্চে পুশ করলে GitHub Actions অটোমেটিক বিল্ড করে।
Artifacts ডাউনলোড করা যায় Actions ট্যাব থেকে।

## GitHub Secrets

| Secret | কাজ |
|--------|-----|
| ANDROID_KEYSTORE_BASE64 | Base64-encoded keystore |
| KEYSTORE_PASSWORD | Keystore পাসওয়ার্ড |
| KEY_ALIAS | Key alias |
| KEY_PASSWORD | Key পাসওয়ার্ড |
| VPS_HOST | VPS IP/hostname |
| VPS_USER | SSH ইউজার |
| VPS_SSH_KEY | SSH প্রাইভেট কী |
| TELEGRAM_BOT_TOKEN | Telegram বট টোকেন (পাবলিক চ্যানেল পোস্ট ও পার্সোনাল HITL প্রিভিউর জন্য) |
| TELEGRAM_CHANNEL_ID | পাবলিক Telegram চ্যানেল আইডি (`@banglarvoice` বা `-100...`) |
| TELEGRAM_ADMIN_CHAT_ID | (ঐচ্ছিক) মালিকের পার্সোনাল Telegram ইউজার আইডি। ফাঁকা থাকলে `getChatAdministrators` দিয়ে চ্যানেল ক্রিয়েটর/অ্যাডমিন আইডি অটো-ডিটেক্ট হবে |
| HITL_APPROVAL_TIMEOUT_SEC | (ঐচ্ছিক, ডিফল্ট `6`) পার্সোনাল ইনবক্সে অনুমোদনের অপেক্ষার সময় (সেকেন্ড, `5–7` সীমার মধ্যে) |
| FB_DAILY_CARD_LIMIT | (ঐচ্ছিক, ডিফল্ট `20`) দৈনিক ফটোকার্ড পাবলিশিং সীমা (`15–24`) |

### Automated Social Publishing & 6s HITL Gate (06:00–24:00 BDT)

- `editorial-cards.yml` প্রতি ঘণ্টায় **০৬:০৫ থেকে ২৩:০৫ BDT** পর্যন্ত ১৮ বার চলে, যাতে দৈনিক কমপক্ষে **১৫টি ইউনিক ফটোকার্ড** প্রকাশ হয় (Supabase ডুপ্লিকেট চেক সহ)।
- প্রতিটি ফটোকার্ড ও পাবলিক YouTube ভিডিও প্রকাশের আগে `telegram_hitl.py` মালিকের পার্সোনাল Telegram ইনবক্সে **`[✅ Approve Now]`** এবং **`[❌ Reject]`** বাটনসহ প্রিভিউ পাঠায়।
- **৬ সেকেন্ডের মধ্যে** `Reject` না করলে (বা `Approve Now` চাপলে) অটো-অ্যাপ্রুভ হয়ে সঙ্গে সঙ্গে **Telegram Channel** ও **Facebook Page (+ প্রথম কমেন্টে লিংক)** / **YouTube**-এ প্রকাশিত হয়।
- `TELEGRAM_ADMIN_CHAT_ID` সেট না থাকলে বটকে একবার `/start` মেসেজ পাঠিয়ে রাখুন; `getChatAdministrators` থেকে মালিকের আইডি নিজেই খুঁজে নেওয়া হবে। ইনবক্স API ব্যর্থ বা HTTP 409 হলেও পাবলিশিং কখনো থামবে না (`fail_safe_approved`)।

## গুরুত্বপূর্ণ নিয়ম

- কেস্টোর ফাইল কখনো কমিট করবে না
- .env ফাইল কখনো কমিট করবে না
- সব সিক্রেট GitHub Secrets-এ রাখো
- *.bak ফাইল কমিট হবে না (.gitignore-এ আছে)
