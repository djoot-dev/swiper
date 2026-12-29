-- Add indexes matching paginated ORDER BY updated_at DESC queries on public.swipes
-- to eliminate external disk sorts as swipe history grows.

create index if not exists idx_swipes_profile_updated_at
  on public.swipes (profile_id, updated_at desc);

create index if not exists idx_swipes_user_updated_at
  on public.swipes (user_id, updated_at desc);
