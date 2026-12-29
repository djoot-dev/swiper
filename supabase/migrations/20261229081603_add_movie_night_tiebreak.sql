-- Persist synchronized Movie Night tie-break plans with atomic server timestamps

alter table public.movie_night_sessions
  add column if not exists tiebreak jsonb;

create or replace function public.start_movie_night_tiebreak(
  p_session_id uuid,
  p_tiebreak jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_session public.movie_night_sessions%rowtype;
  v_now timestamptz := clock_timestamp();
  v_existing_ends_at timestamptz;
  v_duration_ms integer;
  v_payload jsonb;
begin
  if v_user_id is null then
    raise exception 'Not authenticated';
  end if;

  select *
  into v_session
  from public.movie_night_sessions
  where id = p_session_id
  for update;

  if not found then
    raise exception 'Movie Night session not found';
  end if;

  if v_session.status in ('finished', 'cancelled') or v_session.winner is not null then
    raise exception 'Movie Night session is already closed';
  end if;

  if v_session.tiebreak is not null and (v_session.tiebreak ? 'ends_at') then
    begin
      v_existing_ends_at := (v_session.tiebreak->>'ends_at')::timestamptz;
    exception when others then
      v_existing_ends_at := null;
    end;

    if v_existing_ends_at is not null and v_existing_ends_at > v_now then
      return jsonb_build_object(
        'tiebreak', v_session.tiebreak,
        'created', false,
        'server_now', v_now
      );
    end if;
  end if;

  v_duration_ms := greatest(1000, least(6000, coalesce((p_tiebreak->>'duration_ms')::integer, 2400)));

  v_payload := p_tiebreak || jsonb_build_object(
    'triggered_by', v_user_id,
    'duration_ms', v_duration_ms,
    'started_at', v_now,
    'ends_at', v_now + make_interval(secs => (v_duration_ms::double precision / 1000.0))
  );

  update public.movie_night_sessions
  set tiebreak = v_payload,
      updated_at = v_now
  where id = p_session_id;

  return jsonb_build_object(
    'tiebreak', v_payload,
    'created', true,
    'server_now', v_now
  );
end;
$$;

revoke all on function public.start_movie_night_tiebreak(uuid, jsonb) from public;
grant execute on function public.start_movie_night_tiebreak(uuid, jsonb) to authenticated;
