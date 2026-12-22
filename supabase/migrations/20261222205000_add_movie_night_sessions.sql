-- Live Movie Night (Matches Runoff) sessions and isolated votes

create table if not exists public.movie_night_sessions (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  created_by uuid not null references auth.users(id) on delete cascade,
  mode text not null default 'runoff'::text,
  status text not null default 'lobby'::text,
  filters jsonb not null default '{}'::jsonb,
  deck jsonb not null default '[]'::jsonb,
  winner jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint movie_night_sessions_mode_check check (mode = any (array['runoff'::text, 'discovery'::text])),
  constraint movie_night_sessions_status_check check (status = any (array['lobby'::text, 'active'::text, 'finished'::text, 'cancelled'::text]))
);

create table if not exists public.movie_night_votes (
  session_id uuid not null references public.movie_night_sessions(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  media_type text not null,
  tmdb_id integer not null,
  vote text not null,
  created_at timestamptz not null default now(),
  primary key (session_id, user_id, media_type, tmdb_id),
  constraint movie_night_votes_media_type_check check (media_type = any (array['movie'::text, 'tv'::text])),
  constraint movie_night_votes_vote_check check (vote = any (array['yes'::text, 'no'::text, 'maybe'::text]))
);

create index if not exists idx_movie_night_sessions_profile_created
  on public.movie_night_sessions (profile_id, created_at desc);

create index if not exists idx_movie_night_sessions_active
  on public.movie_night_sessions (profile_id)
  where (status = any (array['lobby'::text, 'active'::text]));

create index if not exists idx_movie_night_votes_user_id
  on public.movie_night_votes (user_id);

alter table public.movie_night_sessions enable row level security;
alter table public.movie_night_votes enable row level security;

create policy "Members can view movie night sessions"
  on public.movie_night_sessions for select
  using (private.is_profile_member(profile_id));

create policy "Members can create movie night sessions"
  on public.movie_night_sessions for insert
  with check (
    (created_by = (select auth.uid()))
    and private.is_profile_member(profile_id)
  );

create policy "Members can update movie night sessions"
  on public.movie_night_sessions for update
  using (private.is_profile_member(profile_id))
  with check (private.is_profile_member(profile_id));

create policy "Members can view votes in their movie night sessions"
  on public.movie_night_votes for select
  using (
    exists (
      select 1
      from public.movie_night_sessions s
      where s.id = movie_night_votes.session_id
        and private.is_profile_member(s.profile_id)
    )
  );

create policy "Members can insert their own movie night votes"
  on public.movie_night_votes for insert
  with check (
    (user_id = (select auth.uid()))
    and exists (
      select 1
      from public.movie_night_sessions s
      where s.id = movie_night_votes.session_id
        and private.is_profile_member(s.profile_id)
    )
  );

create policy "Members can update their own movie night votes"
  on public.movie_night_votes for update
  using (
    (user_id = (select auth.uid()))
    and exists (
      select 1
      from public.movie_night_sessions s
      where s.id = movie_night_votes.session_id
        and private.is_profile_member(s.profile_id)
    )
  )
  with check (
    (user_id = (select auth.uid()))
    and exists (
      select 1
      from public.movie_night_sessions s
      where s.id = movie_night_votes.session_id
        and private.is_profile_member(s.profile_id)
    )
  );

create policy "Members can delete their own movie night votes"
  on public.movie_night_votes for delete
  using (
    (user_id = (select auth.uid()))
    and exists (
      select 1
      from public.movie_night_sessions s
      where s.id = movie_night_votes.session_id
        and private.is_profile_member(s.profile_id)
    )
  );

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'movie_night_sessions'
  ) then
    alter publication supabase_realtime add table public.movie_night_sessions;
  end if;

  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'movie_night_votes'
  ) then
    alter publication supabase_realtime add table public.movie_night_votes;
  end if;
end $$;
