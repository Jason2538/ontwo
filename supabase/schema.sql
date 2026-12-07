-- ============================================================================
-- DUEL ARENA (듀얼 아레나) — 1단계 Supabase 초기 설정 SQL
-- Supabase 대시보드 > SQL Editor > New query 에 그대로 붙여넣고 Run 하세요.
-- ============================================================================

-- 1. 방(rooms) 테이블 생성
-- 실시간 이동/채팅/준비는 Supabase Realtime Broadcast & Presence로 처리하고,
-- DB 테이블은 방 코드 검증, 2인 인원 제한, 10분 미사용 방 정리에만 최소한으로 사용합니다.
create table if not exists public.rooms (
  code text primary key check (char_length(code) = 5),
  host_id text not null,
  host_name text not null check (char_length(host_name) between 1 and 20),
  guest_id text,
  guest_name text check (guest_name is null or char_length(guest_name) between 1 and 20),
  status text not null default 'waiting' check (status in ('waiting', 'playing', 'finished', 'closed')),
  game_id text not null default 'omok',
  mode text not null default 'single' check (mode in ('single', 'bo3', 'bo5', 'allrounder')),
  max_players int not null default 2 check (max_players = 2),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 조회 성능을 위한 인덱스
create index if not exists idx_rooms_status_updated
  on public.rooms (status, updated_at desc);

-- 2. updated_at 자동 갱신 트리거
create or replace function public.touch_rooms_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_rooms_updated_at on public.rooms;
create trigger trg_rooms_updated_at
  before update on public.rooms
  for each row
  execute function public.touch_rooms_updated_at();

-- 3. 10분 동안 상대가 들어오지 않은 방 자동 정리 함수
-- 방 생성/입장 시 클라이언트에서 가볍게 호출하여 별도 유료 크론 없이도 방을 깔끔하게 유지합니다.
create or replace function public.cleanup_stale_rooms()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  deleted_count integer;
begin
  delete from public.rooms
  where
    (status = 'waiting' and guest_id is null and updated_at < now() - interval '10 minutes')
    or (status in ('closed', 'finished') and updated_at < now() - interval '30 minutes')
    or (updated_at < now() - interval '3 hours');

  get diagnostics deleted_count = row_count;
  return deleted_count;
end;
$$;

grant execute on function public.cleanup_stale_rooms() to anon, authenticated;

-- 4. RLS(Row Level Security) 활성화 및 정책 설정
alter table public.rooms enable row level security;

-- 기존 정책이 있으면 덮어쓰기 위해 삭제
drop policy if exists "rooms_select_active" on public.rooms;
drop policy if exists "rooms_insert_anon" on public.rooms;
drop policy if exists "rooms_update_active" on public.rooms;

-- 조회: 최근 3시간 내 활성 방만 코드로 조회 가능
create policy "rooms_select_active"
  on public.rooms
  for select
  to anon, authenticated
  using (updated_at > now() - interval '3 hours');

-- 생성: 5자리 코드, 정원 2명, 초기 상태 waiting으로만 방 생성 허용
create policy "rooms_insert_anon"
  on public.rooms
  for insert
  to anon, authenticated
  with check (
    char_length(code) = 5
    and max_players = 2
    and status = 'waiting'
    and guest_id is null
  );

-- 수정: 활성 방(waiting/playing)의 게스트 입장, 설정 변경, 종료 처리 허용
create policy "rooms_update_active"
  on public.rooms
  for update
  to anon, authenticated
  using (status in ('waiting', 'playing'))
  with check (max_players = 2);

-- 5. 테이블 변경 Realtime 활성화 (필요 시 Postgres Changes 대비)
-- 참고: Broadcast와 Presence는 별도 테이블 등록 없이도 Supabase Realtime에서 기본 동작합니다.
do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'rooms'
  ) then
    alter publication supabase_realtime add table public.rooms;
  end if;
end $$;
