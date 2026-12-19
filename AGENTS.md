# AGENTS.md

Project guide and conventions for AI coding agents working in **Swiper**.

## Overview

**Swiper** is a mobile-first PWA for discovering movies and TV series through 4-way Tinder-style swiping, with a personalized recommendation engine and shared movie-night spaces.

- **Frontend:** Vite 8 + Vue 3 (Composition API, `<script setup>`) + TypeScript + Tailwind CSS v4 + `motion-v` v2 + `lucide-vue-next`
- **Backend:** Supabase (Auth, Postgres + RLS, Realtime, Edge Functions)
- **External Data:** TMDB v3 API proxied through Supabase Edge Function `tmdb-proxy` (with local fallback catalog in `src/lib/mockCatalog.ts`)
- **Hosting:** Cloudflare Pages/Workers auto-deploys pushes to `main` → `https://swiper.kartin.space`
- **Package Manager:** Bun

## Commands

```bash
bun install           # Install dependencies
bun run dev           # Start Vite dev server
bun run typecheck     # Run vue-tsc --noEmit
bun run build         # Production build (Vite 8 / Rolldown)
bun run preview       # Preview production build
```

Always run `bun run typecheck && bun run build` before committing changes.

## Key Constraints & Gotchas

- **TypeScript version:** Keep `typescript` pinned to `^5.9.3`. `vue-tsc@3.4.3` still imports `typescript/lib/tsc`, which was removed in TypeScript 7.x.
- **Secrets:** Never commit `.env.local` or TMDB API keys. Only `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` belong in client env vars. `TMDB_API_KEY` / `TMDB_READ_TOKEN` live strictly in Supabase Edge Function secrets.
- **PostgREST 1,000-row cap:** Users quickly exceed 1,000 swipes across shared spaces. Always paginate swipe reads using `.range()` (`fetchAllSwipesForShared`, `fetchAllSwipesForPersonal` in `src/App.vue`).
- **RLS inner-join trap:** In shared spaces, **do NOT inner-join `profiles`** (`profiles!inner(type)`) when reading `swipes` or `taste_weights`. `public.profiles` RLS hides co-members' personal profile rows, so an inner join silently drops all partner data. Rely on the co-member RLS `SELECT` policies on `swipes` and `taste_weights` directly.
- **Edge Function sync:** Supabase deploys are separate from Cloudflare deploys. Whenever editing `supabase/functions/tmdb-proxy/index.ts`, also redeploy it to Supabase project `nmfuyldsocydurfqxina`.

## Architecture

### Live-Lens Shared Spaces (Single Source of Truth)
- Every user has **one personal profile** (`type = 'personal'`, auto-created on signup via DB trigger).
- **All writes** (`swipes`, `taste_weights`, undo, reset skips, vibe boosts) **always target the user's personal `profile_id`**.
- **Shared spaces** (`type = 'shared'`) are live lenses over their members' personal profiles—zero duplicate swipes. Entering a shared space immediately computes:
  - **Mutual Matches** (`both_watchlist` = *Watch together*, `recommend` = *Partner loved it*, `both_loved` = *Both loved*)
  - **Blended Taste Engine & `For You` picks**
  - **Realtime match alerts** listening on `public.swipes`
- Private RLS helper functions live in the non-exposed `private` schema (`is_profile_member`, `is_profile_owner`, `shares_space_with_user`, `is_personal_profile_of_co_member`).

### Swipe Actions & Recommendation Engine
- 4-way gestures:
  - `like` (Right): `+1.5` weight
  - `watchlist` (Up): `+1.0` weight
  - `dislike` (Left): `-1.5` weight
  - `skip` (Down / Unseen): `0` weight, **30-day snooze** (`SKIP_SNOOZE_MS` in `src/App.vue`) so titles can resurface later
- Client scoring (`src/lib/recommender.ts`) weights: directors/creators (`×1.4`), genres (`×1.0`), real TMDB keywords (`×0.75`), cast (`×0.55`), original language (`×0.35`), release decade (`×0.35`), plus a shared-space partner boost (`+3.5`). Every 3rd slot is a high-rated wildcard/explore pick.
- **TMDB Proxy (`supabase/functions/tmdb-proxy/index.ts`):**
  - Blends popular `/discover`, genre/vibe-filtered `/discover` (including explicit `Rom-Com` `10749,35`), rotating diverse genre buckets so cold-start decks aren't all blockbusters, and seed-based `/{movie|tv}/{id}/recommendations`.
  - `action: "enrich"` calls TMDB `/{movie|tv}/{id}?append_to_response=keywords,credits` to fetch real keywords, directors/creators, top 5 cast, runtime, and language.

### Key Files
- `src/App.vue` — App shell, auth gate, Live-Lens data loading, pagination, Realtime matches, background enrichment, header/tab navigation
- `src/lib/recommender.ts` — Taste weights, shared-space blending, deck ranking, reason tags
- `src/lib/tmdb.ts` — Client wrapper for `tmdb-proxy` with mock fallback
- `src/components/SwipeCard.vue` / `SwipeDeck.vue` — `motion-v` drag/spring card stack and detail drawer
- `src/components/RecommendationsView.vue` — **For You** grid (unlocks at 20 swipes)
- `src/components/WatchlistView.vue` — **Matches** (with match-rule filters), **Watchlist**, and **Liked**
- `src/components/ProfilesView.vue` — Active taste stats, profile switcher, create/join/leave/delete shared spaces
- `src/components/VibePickerModal.vue` — Quick genre/vibe booster that immediately refetches TMDB
- `supabase/functions/tmdb-proxy/index.ts` — TMDB proxy and metadata enricher

## UI & Design Conventions

- **Brand Theme:** **Obsidian (`#09090b`) & Marquee Gold (`amber-300 → amber-500`)** with subtle velvet rose accents, aligned with the Option C cinema card-stack logo (`public/icon.svg`, `icon-192.png`, `icon-512.png`, `apple-touch-icon.png`).
- **Semantic Swipe Colors:** Keep Emerald = Like, Rose = Dislike, Sky = Watchlist, Amber = Unseen for instant gesture recognition.
- **Mobile-first:** Design for `390–402px` iPhone viewports first. Keep header controls compact with `shrink-0` and respect `pt-safe` / `pb-safe` insets.
- **Copy:** Reflect the Live-Lens model—swipes count across *all* spaces automatically; avoid phrasing like *"in this space"* or *"in this profile"* for swipe progress or likes.
