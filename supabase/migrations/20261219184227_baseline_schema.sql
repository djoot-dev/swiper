-- Baseline schema snapshot of Swiper (Supabase project nmfuyldsocydurfqxina)
-- Covers migrations through 20261221191739_add_media_cache_embeddings.

create schema if not exists private;
create extension if not exists vector with schema extensions;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table if not exists public.profiles (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  type text not null,
  invite_code text unique,
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint profiles_name_check check (char_length(trim(both from name)) >= 1 and char_length(trim(both from name)) <= 60),
  constraint profiles_type_check check (type = any (array['personal'::text, 'shared'::text]))
);

create table if not exists public.profile_members (
  profile_id uuid not null references public.profiles(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member'::text,
  display_name text,
  joined_at timestamptz not null default now(),
  primary key (profile_id, user_id),
  constraint profile_members_role_check check (role = any (array['owner'::text, 'member'::text]))
);

create table if not exists public.swipes (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  media_type text not null,
  tmdb_id integer not null,
  action text not null,
  media_snapshot jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (profile_id, user_id, media_type, tmdb_id),
  constraint swipes_media_type_check check (media_type = any (array['movie'::text, 'tv'::text])),
  constraint swipes_action_check check (action = any (array['like'::text, 'dislike'::text, 'watchlist'::text, 'skip'::text]))
);

create table if not exists public.taste_weights (
  profile_id uuid not null references public.profiles(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  genres jsonb not null default '{}'::jsonb,
  keywords jsonb not null default '{}'::jsonb,
  decades jsonb not null default '{}'::jsonb,
  people jsonb not null default '{}'::jsonb,
  languages jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (profile_id, user_id)
);

create table if not exists public.media_cache (
  media_type text not null,
  tmdb_id integer not null,
  title text not null,
  overview text,
  poster_path text,
  backdrop_path text,
  genres jsonb not null default '[]'::jsonb,
  keywords jsonb not null default '[]'::jsonb,
  cast_members jsonb not null default '[]'::jsonb,
  directors jsonb not null default '[]'::jsonb,
  writers jsonb not null default '[]'::jsonb,
  studios jsonb not null default '[]'::jsonb,
  release_year integer,
  runtime integer,
  vote_average numeric,
  vote_count integer,
  popularity numeric,
  original_language text,
  raw_source text not null default 'mock'::text,
  enriched_at timestamptz,
  recommended_ids jsonb not null default '[]'::jsonb,
  recommendations_updated_at timestamptz,
  embedding extensions.vector(768),
  embedding_updated_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (media_type, tmdb_id),
  constraint media_cache_media_type_check check (media_type = any (array['movie'::text, 'tv'::text]))
);

-- ---------------------------------------------------------------------------
-- Indexes
-- ---------------------------------------------------------------------------

create index if not exists idx_profiles_created_by on public.profiles (created_by);
create index if not exists idx_profile_members_user_id on public.profile_members (user_id);
create index if not exists idx_swipes_profile_media on public.swipes (profile_id, media_type, tmdb_id);
create index if not exists idx_swipes_profile_user on public.swipes (profile_id, user_id, created_at desc);
create index if not exists idx_swipes_user_id on public.swipes (user_id);
create index if not exists idx_taste_weights_user_id on public.taste_weights (user_id);
create index if not exists media_cache_enriched_at_idx on public.media_cache (enriched_at) where (enriched_at is not null);
create index if not exists media_cache_recs_updated_at_idx on public.media_cache (recommendations_updated_at) where (recommendations_updated_at is not null);
create index if not exists media_cache_embedding_hnsw_idx on public.media_cache using hnsw (embedding extensions.vector_cosine_ops);

-- ---------------------------------------------------------------------------
-- Private RLS Helper Functions
-- ---------------------------------------------------------------------------

create or replace function private.is_profile_member(p_profile_id uuid)
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  select exists (
    select 1
    from public.profile_members pm
    where pm.profile_id = p_profile_id
      and pm.user_id = (select auth.uid())
  );
$$;

create or replace function private.is_profile_owner(p_profile_id uuid)
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  select exists (
    select 1
    from public.profile_members pm
    where pm.profile_id = p_profile_id
      and pm.user_id = (select auth.uid())
      and pm.role = 'owner'
  );
$$;

create or replace function private.shares_space_with_user(p_target_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  select exists (
    select 1
    from public.profile_members pm1
    join public.profile_members pm2 on pm1.profile_id = pm2.profile_id
    join public.profiles p on p.id = pm1.profile_id
    where p.type = 'shared'
      and pm1.user_id = (select auth.uid())
      and pm2.user_id = p_target_user_id
  );
$$;

create or replace function private.is_personal_profile_of_co_member(p_profile_id uuid)
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = p_profile_id
      and p.type = 'personal'
      and private.shares_space_with_user(p.created_by)
  );
$$;

create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_profile_id uuid;
  v_display text;
begin
  v_display := coalesce(
    nullif(left(trim(coalesce(new.raw_user_meta_data->>'display_name', '')), 40), ''),
    nullif(split_part(new.email, '@', 1), ''),
    'Me'
  );

  insert into public.profiles (name, type, created_by)
  values ('My Taste', 'personal', new.id)
  returning id into v_profile_id;

  insert into public.profile_members (profile_id, user_id, role, display_name)
  values (v_profile_id, new.id, 'owner', v_display);

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

-- ---------------------------------------------------------------------------
-- Public RPCs
-- ---------------------------------------------------------------------------

create or replace function public.create_shared_profile(p_name text)
returns public.profiles
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_display text;
  v_code text;
  v_profile public.profiles;
begin
  if v_user_id is null then
    raise exception 'Authentication required';
  end if;

  if p_name is null or char_length(trim(p_name)) < 1 or char_length(trim(p_name)) > 60 then
    raise exception 'Profile name must be between 1 and 60 characters';
  end if;

  v_code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));

  select nullif(trim(pm.display_name), '')
    into v_display
  from public.profile_members pm
  join public.profiles p on p.id = pm.profile_id
  where p.type = 'personal'
    and pm.user_id = v_user_id
  limit 1;

  if v_display is null then
    select coalesce(nullif(split_part(email, '@', 1), ''), 'Member')
      into v_display
    from auth.users
    where id = v_user_id;
  end if;

  insert into public.profiles (name, type, invite_code, created_by)
  values (trim(p_name), 'shared', v_code, v_user_id)
  returning * into v_profile;

  insert into public.profile_members (profile_id, user_id, role, display_name)
  values (v_profile.id, v_user_id, 'owner', v_display);

  return v_profile;
end;
$$;

create or replace function public.join_shared_profile(p_invite_code text)
returns public.profiles
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_display text;
  v_profile public.profiles;
begin
  if v_user_id is null then
    raise exception 'Authentication required';
  end if;

  select * into v_profile
  from public.profiles
  where type = 'shared'
    and invite_code = upper(trim(p_invite_code));

  if v_profile.id is null then
    raise exception 'Invalid invite code';
  end if;

  select nullif(trim(pm.display_name), '')
    into v_display
  from public.profile_members pm
  join public.profiles p on p.id = pm.profile_id
  where p.type = 'personal'
    and pm.user_id = v_user_id
  limit 1;

  if v_display is null then
    select coalesce(nullif(split_part(email, '@', 1), ''), 'Member')
      into v_display
    from auth.users
    where id = v_user_id;
  end if;

  insert into public.profile_members (profile_id, user_id, role, display_name)
  values (v_profile.id, v_user_id, 'member', v_display)
  on conflict (profile_id, user_id) do nothing;

  return v_profile;
end;
$$;

create or replace function public.update_display_name(p_name text)
returns text
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_clean text;
begin
  if v_user_id is null then
    raise exception 'Authentication required';
  end if;

  v_clean := trim(coalesce(p_name, ''));
  if char_length(v_clean) < 1 or char_length(v_clean) > 40 then
    raise exception 'Display name must be between 1 and 40 characters';
  end if;

  update public.profile_members
  set display_name = v_clean
  where user_id = v_user_id;

  return v_clean;
end;
$$;

create or replace function public.match_media(
  query_embedding extensions.vector,
  p_media_type text default null,
  p_exclude_keys text[] default '{}'::text[],
  p_limit integer default 40
)
returns table(
  media_type text,
  tmdb_id integer,
  title text,
  overview text,
  poster_path text,
  backdrop_path text,
  genres jsonb,
  keywords jsonb,
  cast_members jsonb,
  directors jsonb,
  writers jsonb,
  studios jsonb,
  release_year integer,
  runtime integer,
  vote_average numeric,
  vote_count integer,
  popularity numeric,
  original_language text,
  enriched_at timestamptz,
  semantic_score double precision
)
language sql
stable
set search_path to 'public', 'extensions'
as $$
  select
    m.media_type, m.tmdb_id, m.title, m.overview, m.poster_path, m.backdrop_path,
    m.genres, m.keywords, m.cast_members, m.directors, m.writers, m.studios,
    m.release_year, m.runtime, m.vote_average, m.vote_count, m.popularity,
    m.original_language, m.enriched_at,
    (1 - (m.embedding <=> query_embedding))::double precision as semantic_score
  from public.media_cache m
  where m.embedding is not null
    and m.poster_path is not null
    and (p_media_type is null or m.media_type = p_media_type)
    and not ((m.media_type || ':' || m.tmdb_id::text) = any(p_exclude_keys))
  order by m.embedding <=> query_embedding
  limit least(greatest(p_limit, 1), 100);
$$;

create or replace function public.match_media_by_seeds(
  p_media_type text,
  p_seed_ids integer[],
  p_exclude_keys text[] default '{}'::text[],
  p_limit integer default 40
)
returns table(
  media_type text,
  tmdb_id integer,
  title text,
  overview text,
  poster_path text,
  backdrop_path text,
  genres jsonb,
  keywords jsonb,
  cast_members jsonb,
  directors jsonb,
  writers jsonb,
  studios jsonb,
  release_year integer,
  runtime integer,
  vote_average numeric,
  vote_count integer,
  popularity numeric,
  original_language text,
  enriched_at timestamptz,
  semantic_score double precision
)
language sql
stable
set search_path to 'public', 'extensions'
as $$
  with seeds as (
    select m.tmdb_id, m.embedding
    from public.media_cache m
    where m.media_type = p_media_type
      and m.tmdb_id = any(p_seed_ids)
      and m.embedding is not null
  ),
  scored as (
    select
      c.tmdb_id,
      (1 - (c.embedding <=> s.embedding))::double precision as sim,
      row_number() over (partition by c.tmdb_id order by c.embedding <=> s.embedding) as rn
    from public.media_cache c
    cross join seeds s
    where c.media_type = p_media_type
      and c.embedding is not null
      and c.poster_path is not null
      and not (c.tmdb_id = any(p_seed_ids))
      and not ((c.media_type || ':' || c.tmdb_id::text) = any(p_exclude_keys))
  ),
  agg as (
    select tmdb_id, avg(sim) as semantic_score
    from scored
    where rn <= 2
    group by tmdb_id
    order by avg(sim) desc
    limit least(greatest(p_limit, 1), 100)
  )
  select
    m.media_type, m.tmdb_id, m.title, m.overview, m.poster_path, m.backdrop_path,
    m.genres, m.keywords, m.cast_members, m.directors, m.writers, m.studios,
    m.release_year, m.runtime, m.vote_average, m.vote_count, m.popularity,
    m.original_language, m.enriched_at, a.semantic_score
  from agg a
  join public.media_cache m
    on m.media_type = p_media_type
   and m.tmdb_id = a.tmdb_id
  order by a.semantic_score desc;
$$;

-- ---------------------------------------------------------------------------
-- Row Level Security Policies
-- ---------------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.profile_members enable row level security;
alter table public.swipes enable row level security;
alter table public.taste_weights enable row level security;
alter table public.media_cache enable row level security;

create policy "Authenticated users can read media cache"
  on public.media_cache for select to authenticated using (true);

create policy "Members can view their profiles"
  on public.profiles for select using (private.is_profile_member(id));

create policy "Owners can update their profiles"
  on public.profiles for update using (private.is_profile_owner(id)) with check (private.is_profile_owner(id));

create policy "Owners can delete their profiles"
  on public.profiles for delete using (private.is_profile_owner(id) and type = 'shared'::text);

create policy "Members can view members of their profiles"
  on public.profile_members for select using (private.is_profile_member(profile_id));

create policy "Users can leave shared profiles or owners can remove members"
  on public.profile_members for delete using (
    ((user_id = (select auth.uid())) or private.is_profile_owner(profile_id))
    and exists (select 1 from public.profiles p where p.id = profile_members.profile_id and p.type = 'shared'::text)
  );

create policy "Members can view swipes in their profiles"
  on public.swipes for select using (private.is_profile_member(profile_id));

create policy "Co-members can view personal swipes for matching"
  on public.swipes for select using (private.is_personal_profile_of_co_member(profile_id));

create policy "Members can insert their own swipes"
  on public.swipes for insert with check ((user_id = (select auth.uid())) and private.is_profile_member(profile_id));

create policy "Members can update their own swipes"
  on public.swipes for update using ((user_id = (select auth.uid())) and private.is_profile_member(profile_id))
  with check ((user_id = (select auth.uid())) and private.is_profile_member(profile_id));

create policy "Members can delete their own swipes"
  on public.swipes for delete using ((user_id = (select auth.uid())) and private.is_profile_member(profile_id));

create policy "Members can view taste weights in their profiles"
  on public.taste_weights for select using (private.is_profile_member(profile_id));

create policy "Co-members can view personal taste weights for blending"
  on public.taste_weights for select using (private.is_personal_profile_of_co_member(profile_id));

create policy "Members can upsert their own taste weights"
  on public.taste_weights for insert with check ((user_id = (select auth.uid())) and private.is_profile_member(profile_id));

create policy "Members can update their own taste weights"
  on public.taste_weights for update using ((user_id = (select auth.uid())) and private.is_profile_member(profile_id))
  with check ((user_id = (select auth.uid())) and private.is_profile_member(profile_id));
