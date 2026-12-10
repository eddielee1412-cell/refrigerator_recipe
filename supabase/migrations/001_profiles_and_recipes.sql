create table public.profiles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  nickname text not null check (char_length(nickname) between 1 and 20),
  default_servings int not null default 2 check (default_servings between 1 and 6),
  excluded text[] not null default '{}'
    check (cardinality(excluded) <= 20 and char_length(array_to_string(excluded, '')) <= 400),
  preferred_difficulty text check (preferred_difficulty in ('easy', 'medium')),
  preferred_max_minutes int check (preferred_max_minutes in (15, 30)),
  created_at timestamptz not null default now(),
  unique (user_id, nickname),
  unique (id, user_id)
);

create table public.saved_recipes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid(),
  profile_id uuid not null,
  signature text not null check (char_length(signature) <= 1200),
  recipe jsonb not null check (jsonb_typeof(recipe) = 'object' and octet_length(recipe::text) <= 30000),
  source_ingredients text[] not null default '{}'
    check (cardinality(source_ingredients) <= 50 and char_length(array_to_string(source_ingredients, '')) <= 1000),
  memo text not null default '' check (char_length(memo) <= 500),
  created_at timestamptz not null default now(),
  -- 다른 사용자의 프로필에는 저장할 수 없다.
  foreign key (profile_id, user_id) references public.profiles (id, user_id) on delete cascade,
  unique (profile_id, signature)
);

create index saved_recipes_profile_idx on public.saved_recipes (profile_id, user_id);

-- 개수 제한: 사용자당 프로필 5개, 프로필당 레시피 100개
create function public.check_profile_limit() returns trigger
language plpgsql set search_path = '' as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(new.user_id::text));
  if (select count(*) from public.profiles where user_id = new.user_id) >= 5 then
    raise exception 'profile_limit';
  end if;
  return new;
end $$;

create function public.check_recipe_limit() returns trigger
language plpgsql set search_path = '' as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(new.profile_id::text));
  if (select count(*) from public.saved_recipes where profile_id = new.profile_id) >= 100 then
    raise exception 'recipe_limit';
  end if;
  return new;
end $$;

create trigger profiles_limit before insert on public.profiles
  for each row execute function public.check_profile_limit();
create trigger saved_recipes_limit before insert on public.saved_recipes
  for each row execute function public.check_recipe_limit();

alter table public.profiles enable row level security;
alter table public.saved_recipes enable row level security;

-- 익명 로그인 사용자도 authenticated 역할이며, 본인 행만 다룰 수 있다.
create policy "own profiles" on public.profiles for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own recipes" on public.saved_recipes for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

revoke all on public.profiles, public.saved_recipes from anon;
grant select, insert, update, delete on public.profiles, public.saved_recipes to authenticated;
