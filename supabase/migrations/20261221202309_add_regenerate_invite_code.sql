create or replace function public.regenerate_invite_code(p_profile_id uuid)
returns text
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_code text;
  v_attempt integer := 0;
  v_updated uuid;
begin
  if v_user_id is null then
    raise exception 'Authentication required';
  end if;

  if not private.is_profile_owner(p_profile_id) then
    raise exception 'Only the space host can regenerate the invite code';
  end if;

  loop
    v_attempt := v_attempt + 1;
    v_code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));

    begin
      update public.profiles
      set invite_code = v_code
      where id = p_profile_id
        and type = 'shared'
      returning id into v_updated;

      exit;
    exception when unique_violation then
      if v_attempt >= 5 then
        raise exception 'Could not generate a unique invite code, please retry';
      end if;
    end;
  end loop;

  if v_updated is null then
    raise exception 'Shared space not found';
  end if;

  return v_code;
end;
$$;
