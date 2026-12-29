-- Persist and synchronize Quick Spin reels and finished Movie Night sessions

alter table public.movie_night_sessions
  drop constraint if exists movie_night_sessions_mode_check;

alter table public.movie_night_sessions
  add constraint movie_night_sessions_mode_check
  check (mode = any (array['runoff'::text, 'discovery'::text, 'spin'::text]));

alter table public.movie_night_sessions
  add column if not exists spin jsonb;

create index if not exists idx_movie_night_sessions_profile_updated
  on public.movie_night_sessions (profile_id, updated_at desc);

create or replace function public.start_movie_night_spin(
  p_profile_id uuid,
  p_filters jsonb,
  p_deck jsonb,
  p_spin jsonb,
  p_winner jsonb,
  p_session_id uuid default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_now timestamptz := clock_timestamp();
  v_existing public.movie_night_sessions%rowtype;
  v_existing_ends_at timestamptz;
  v_duration_ms integer;
  v_spin_payload jsonb;
  v_result public.movie_night_sessions%rowtype;
begin
  if v_user_id is null then
    raise exception 'Not authenticated';
  end if;

  if not private.is_profile_member(p_profile_id) then
    raise exception 'Not a member of this profile';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_profile_id::text || ':spin', 0));

  select *
  into v_existing
  from public.movie_night_sessions
  where profile_id = p_profile_id
    and mode = 'spin'
  order by updated_at desc
  limit 1;

  if found and v_existing.spin is not null and (v_existing.spin ? 'ends_at') then
    begin
      v_existing_ends_at := (v_existing.spin->>'ends_at')::timestamptz;
    exception when others then
      v_existing_ends_at := null;
    end;

    if v_existing_ends_at is not null and v_existing_ends_at > v_now then
      return jsonb_build_object(
        'session', to_jsonb(v_existing),
        'created', false,
        'server_now', v_now
      );
    end if;
  end if;

  v_duration_ms := greatest(250, least(6000, coalesce((p_spin->>'duration_ms')::integer, 2500)));

  v_spin_payload := p_spin || jsonb_build_object(
    'triggered_by', v_user_id,
    'duration_ms', v_duration_ms,
    'started_at', v_now,
    'ends_at', v_now + make_interval(secs => (v_duration_ms::double precision / 1000.0))
  );

  if p_session_id is not null then
    update public.movie_night_sessions
    set filters = p_filters,
        deck = p_deck,
        spin = v_spin_payload,
        winner = p_winner,
        status = 'finished',
        updated_at = v_now
    where id = p_session_id
      and profile_id = p_profile_id
      and mode = 'spin'
    returning * into v_result;
  end if;

  if v_result.id is null then
    insert into public.movie_night_sessions (
      profile_id,
      created_by,
      mode,
      status,
      filters,
      deck,
      spin,
      winner,
      created_at,
      updated_at
    )
    values (
      p_profile_id,
      v_user_id,
      'spin',
      'finished',
      p_filters,
      p_deck,
      v_spin_payload,
      p_winner,
      v_now,
      v_now
    )
    returning * into v_result;
  end if;

  return jsonb_build_object(
    'session', to_jsonb(v_result),
    'created', true,
    'server_now', v_now
  );
end;
$$;

revoke all on function public.start_movie_night_spin(uuid, jsonb, jsonb, jsonb, jsonb, uuid) from public;
grant execute on function public.start_movie_night_spin(uuid, jsonb, jsonb, jsonb, jsonb, uuid) to authenticated;
