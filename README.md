# Swiper

A mobile-first movie and TV series recommendation app with 4-way Tinder-style swiping, built with **Vite + Vue 3 + Tailwind CSS v4 + `motion-v`** and backed by **Supabase**.

## Features

- **4-Way Swipe Physics** (`motion-v` drag & spring animations)
  - Swipe **Right** → Seen & Liked
  - Swipe **Left** → Seen & Disliked
  - Swipe **Up** → Want to Watch / Watchlist
  - Swipe **Down** → Haven't Seen / Skip
  - Includes **Undo** (`Z` on desktop) and arrow-key shortcuts (`← ↓ ↑ →`)
- **Personalized Taste Engine**
  - Scores titles from weighted genres, keywords, and release decades per profile
  - Mixes tailored picks with wildcard discovery picks and shows a *"Why this pick?"* chip on every card
- **Multi-User & Isolated Profiles**
  - Auto-creates a private **My Taste** personal profile on signup
  - Create or join **Shared Spaces** using 8-character invite codes
  - Blended group recommendations favor shared overlap and boost titles another member already liked
  - Instant **"It's a Match!"** alerts powered by Supabase Realtime
- **TMDB Proxy with Curated Fallback**
  - `supabase/functions/tmdb-proxy` proxies live TMDB data once `TMDB_READ_TOKEN` or `TMDB_API_KEY` is configured as a Supabase Edge Function secret
  - Ships with a curated 36-title catalog with cover art for immediate testing

## Local Setup

```bash
bun install
cp .env.example .env.local
# Fill in VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY
bun run dev
```

## Scripts

- `bun run dev` — start Vite dev server
- `bun run typecheck` — run `vue-tsc --noEmit`
- `bun run build` — build production bundle
- `bun run preview` — preview production build locally

## Enabling Live TMDB Data

1. Deploy `supabase/functions/tmdb-proxy/index.ts` to your Supabase project.
2. Set `TMDB_READ_TOKEN` (or `TMDB_API_KEY`) as a Supabase Edge Function secret.
3. The app automatically switches from the curated mock catalog to live TMDB data.
