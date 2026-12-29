# AGENTS.md

Project guide and conventions for AI coding agents working in **Swiper**.

## Overview

**Swiper** is a mobile-first PWA for discovering movies and TV series through 4-way Tinder-style swiping, with a personalized recommendation engine and shared movie-night spaces.

- **Frontend:** Vite 8 + Vue 3 (Composition API, `<script setup>`) + TypeScript + Tailwind CSS v4 + `motion-v` v2 + `lucide-vue-next`
- **Backend:** Supabase (Auth, Postgres + RLS + `pgvector`, Realtime, Edge Functions)
- **External Data:** TMDB v3 API proxied through Supabase Edge Function `tmdb-proxy` (with local fallback catalog in `src/lib/mockCatalog.ts`) + Gemini `gemini-embedding-001` (768-d) semantic embeddings stored in `public.media_cache`
- **Hosting:** Cloudflare Pages/Workers auto-deploys pushes to `main` → `https://swiper.kartin.space`
- **Package Manager:** Bun

## Commands

```bash
bun install           # Install dependencies
bun run dev           # Start Vite dev server
bun test              # Run unit tests (src/lib/recommender.test.ts)
bun run eval          # Run offline temporal replay benchmark (optional: <swipes.json> [--shared] [--json])
bun run typecheck     # Run vue-tsc --noEmit
bun run build         # Production build (Vite 8 / Rolldown)
bun run preview       # Preview production build
```

Always run `bun test && bun run typecheck && bun run build` before committing changes. Every change to the recommendation engine (`src/lib/recommender.ts`, `supabase/functions/tmdb-proxy/index.ts`, or recommendation inputs) must also run `bun run eval` before and after to verify ROC-AUC / NDCG@10 / P@10 / MAP improvements with no regressions.

## Key Constraints & Gotchas

- **TypeScript version:** Keep `typescript` pinned to `^5.9.3`. `vue-tsc@3.4.3` still imports `typescript/lib/tsc`, which was removed in TypeScript 7.x.
- **Secrets:** Never commit `.env.local` or TMDB/Gemini API keys. Only `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` belong in client env vars. `TMDB_API_KEY` / `TMDB_READ_TOKEN` / `GEMINI_API_KEY` live strictly in Supabase Edge Function secrets.
- **PostgREST 1,000-row cap:** Users quickly exceed 1,000 swipes across shared spaces. Always paginate swipe reads using `.range()` (`fetchAllSwipesForShared`, `fetchAllSwipesForPersonal` in `src/App.vue`).
- **RLS inner-join trap:** In shared spaces, **do NOT inner-join `profiles`** (`profiles!inner(type)`) when reading `swipes` or `taste_weights`. `public.profiles` RLS hides co-members' personal profile rows, so an inner join silently drops all partner data. Rely on the co-member RLS `SELECT` policies on `swipes` and `taste_weights` directly.
- **TMDB `/discover` language filter:** TMDB has no `without_original_language` param. For `non-en` filtering, `tmdb-proxy` uses a pipe-separated `with_original_language` list of major non-English languages and `matchesDiscoveryFilters` filters client-side.
- **Edge Function sync:** Pushes to `main` touching `supabase/functions/**` auto-deploy `tmdb-proxy` to Supabase project `nmfuyldsocydurfqxina` (keeping `verify_jwt: true`) via `.github/workflows/deploy-supabase-functions.yml` (requires the `SUPABASE_ACCESS_TOKEN` GitHub secret). If deploying manually via MCP, keep `verify_jwt: true`.
- **Migrations:** Schema, RLS policies, indexes, and RPCs are version-controlled under `supabase/migrations/`.
- **Recommendation evaluation gate:** Every change to the recommendation engine (scoring, affinity, decay, diversity, blending, or retrieval) must be evaluated with `bun run eval` (comparing before/after ROC-AUC, NDCG@10, P@10, and MAP across the synthetic benchmark suite—and real exported swipe JSON when available) in addition to `bun test && bun run typecheck && bun run build`.

## Architecture

### Live-Lens Shared Spaces (Single Source of Truth)
- Every user has **one personal profile** (`type = 'personal'`, auto-created on signup via DB trigger).
- **All writes** (`swipes`, `taste_weights`, undo, reset skips, vibe boosts) **always target the user's personal `profile_id`**.
- **Shared spaces** (`type = 'shared'`) are live lenses over their members' personal profiles—zero duplicate swipes. Entering a shared space immediately computes:
  - **Mutual Matches** (`both_watchlist` = *Watch together*, `recommend` = *Partner loved it*, `both_loved` = *Both loved*) with participant breakdown and a **"Pick for us"** roulette modal
  - **Blended Taste Engine & `For You` picks**
  - **Realtime match alerts** listening on `public.swipes`
  - Host controls: rename space, regenerate invite code (`public.regenerate_invite_code`), remove member, delete space; shareable `?join=CODE` deep links
- Private RLS helper functions live in the non-exposed `private` schema (`is_profile_member`, `is_profile_owner`, `shares_space_with_user`, `is_personal_profile_of_co_member`).

### Swipe Actions & Recommendation Engine
- 4-way gestures:
  - `like` (Right): `+1.5` weight
  - `watchlist` (Up): `+1.0` weight
  - `dislike` (Left): `-1.5` weight
  - `skip` (Down / Unseen): `0` weight, **30-day snooze** (`SKIP_SNOOZE_MS` in `src/App.vue`) so titles can resurface later
- Client scoring (`src/lib/recommender.ts`):
  - Bayesian-smoothed lift affinity with 120-day recency decay across genres, keywords, directors/creators, writers, cast, studios/networks, original language, and release decade
  - Bayesian `vote_count` rating smoothing, strong-genre veto penalty, multi-seed TMDB consensus bonus, `pgvector` semantic similarity bonus (`semantic_score`), vibe boosts, and shared-space partner boost (`+3.5`)
  - Every 3rd slot is a high-rated wildcard/explore pick (respecting negative tastes)
  - `getTasteSummary` powers the taste breakdown card in `ProfilesView.vue` (blended in shared spaces)
- **TMDB Proxy (`supabase/functions/tmdb-proxy/index.ts`):**
  - Default discover pool: blends popular `/discover`, genre/vibe & filter-tuned `/discover` (era, runtime, language, streaming providers), rotating diverse genre buckets, rotated seed recommendations, and `pgvector` semantic matches (`match_media_by_seeds`)
  - `action: "for_you"`: consensus seed recommendations + filtered discover supplement + semantic retrieval hydrated from `media_cache`
  - `action: "search"`: TMDB `search/multi` / `search/movie` / `search/tv` hydrated from `media_cache`
  - `action: "details"`: full metadata + YouTube `trailerKey` + regional `watch/providers` + `imdbId` (with cache write-through and Gemini embedding generation if missing)
  - `action: "enrich"`: batch enrichment (`keywords`, `credits`, `networks`, `production_companies`, `runtime`, `vote_count`) + Gemini embeddings
  - `action: "embed_backfill"`: backfills missing `media_cache.embedding` vectors

### Key Files
- `src/App.vue` — App shell, auth gate, Live-Lens data loading, pagination, Realtime matches, undo/rollback + toasts, `?join=` deep link, password recovery, onboarding
- `src/lib/recommender.ts` — Bayesian affinity, shared-space blending, consensus seeding, `getTasteSummary`, `matchesDiscoveryFilters`, deck ranking
- `src/lib/recommender.test.ts` — Unit tests run with `bun test`
- `src/lib/recommenderEval.ts` — Offline temporal replay metrics, causal holdout evaluator, and deterministic 5-persona benchmark suite
- `scripts/eval-recommender.ts` — CLI scoreboard invoked by `bun run eval`
- `src/lib/tmdb.ts` — Client wrapper for `tmdb-proxy` (discover, for_you, search, details with session cache, enrich) + mock fallback
- `src/components/SwipeCard.vue` / `SwipeDeck.vue` — `motion-v` drag/spring card stack and detail drawer (with lazy trailer/streaming load)
- `src/components/MediaDetailModal.vue` — Reusable detail sheet (trailer, IMDb/TMDB links, streaming providers, writers, studios, cast, 1-tap actions)
- `src/components/SearchModal.vue` — Debounced TMDB search to log already-seen titles
- `src/components/RecommendationsView.vue` — **For You** grid & shelves (unlocks at 20 swipes)
- `src/components/WatchlistView.vue` — **Matches** (participants + "Pick for us" roulette), **Watchlist** (1-tap "Watched ✓"), **Liked**, search/filter/sort
- `src/components/ProfilesView.vue` — Blended taste summary, profile switcher, shareable invite links, create/join/rename/regenerate/remove/leave/delete spaces
- `src/components/VibePickerModal.vue` — Genre boosts + era, runtime, language, and streaming provider filters
- `src/components/OnboardingModal.vue` — First-run setup (display name + starter vibes)
- `public/sw.js` — PWA service worker (caches app shell & TMDB posters; bypasses Supabase; `vite.config.ts` injects the CalVer+SHA `__SWIPER_BUILD_VERSION__` into `dist/sw.js` on build)
- `src/lib/version.ts` — Build-time CalVer + short git SHA metadata helpers (`APP_VERSION_LABEL`, `APP_FULL_VERSION_TEXT`, `formatBuildTime`)
- `src/lib/pwa.ts` — Service worker registration, visibility-change update checks, and reactive "New version available" reload prompt state
- `supabase/migrations/` — Version-controlled Postgres schema, RLS policies, indexes, and RPCs
- `supabase/functions/tmdb-proxy/index.ts` — TMDB proxy, metadata enricher, search/details, and Gemini embedding pipeline

## UI & Design Conventions

- **Brand Theme:** **Obsidian (`#09090b`) & Marquee Gold (`amber-300 → amber-500`)** with subtle velvet rose accents, aligned with the Option C cinema card-stack logo (`public/icon.svg`, `icon-192.png`, `icon-512.png`, `apple-touch-icon.png`).
- **Semantic Swipe Colors:** Keep Emerald = Like, Rose = Dislike, Sky = Watchlist, Amber = Unseen for instant gesture recognition.
- **Mobile-first:** Design for `390–402px` iPhone viewports first. Keep header controls compact with `shrink-0` and respect `pt-safe` / `pb-safe` insets.
- **Copy:** Reflect the Live-Lens model—swipes count across *all* spaces automatically; avoid phrasing like *"in this space"* or *"in this profile"* for swipe progress or likes.
