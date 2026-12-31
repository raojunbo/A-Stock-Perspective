-- ============================================================================
-- A股超短大局观 · 板块库与我的跟踪
-- 系统事实层：board_registry / board_stocks / stock_daily_prices（全局共享，永不清理）
-- 用户跟踪层：user_tracked_boards / user_tracked_board_stocks / 标注三表（按用户隔离）
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 系统事实层（保留，写入仅由服务端 service role 执行；登录用户只读）
-- ----------------------------------------------------------------------------

create table if not exists public.board_registry (
  board_key text primary key,          -- `${name}@${startDate}`
  name text not null,                  -- 涨停原因分词
  start_date text not null,            -- 实例创建日期 YYYY-MM-DD
  end_date text,                       -- 结束跟踪日期；null = 跟踪中
  grouped_dates text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (name, start_date)
);

create index if not exists idx_board_registry_name on public.board_registry (name);

alter table public.board_registry enable row level security;

drop policy if exists "board_registry_select_authenticated" on public.board_registry;
create policy "board_registry_select_authenticated" on public.board_registry
  for select to authenticated using (true);

grant select on public.board_registry to authenticated;
grant all on public.board_registry to service_role;

-- 板块跟踪股票池（成员表）：入池后永久保留，只增不删；全局共享只读
create table if not exists public.board_stocks (
  board_key text not null references public.board_registry(board_key) on delete cascade,
  thscode text not null,
  name text not null,
  ticker text not null default '',
  joined_date text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (board_key, thscode)
);

create index if not exists idx_board_stocks_thscode on public.board_stocks (thscode);
create index if not exists idx_board_stocks_joined on public.board_stocks (joined_date);

alter table public.board_stocks enable row level security;

drop policy if exists "board_stocks_select_authenticated" on public.board_stocks;
create policy "board_stocks_select_authenticated" on public.board_stocks
  for select to authenticated using (true);

grant select on public.board_stocks to authenticated;
grant all on public.board_stocks to service_role;

-- 跟踪股票每日价格：按股票去重（不按板块重复），字段对齐同花顺行情接口，全局共享只读
create table if not exists public.stock_daily_prices (
  thscode text not null,
  trade_date text not null,
  date_ms bigint,
  ticker text not null default '',
  open_price numeric not null default 0,
  high_price numeric not null default 0,
  low_price numeric not null default 0,
  close_price numeric not null,
  prev_price numeric not null default 0,
  price_change numeric not null default 0,
  price_change_ratio_pct numeric not null default 0,
  volume numeric not null default 0,
  turnover numeric not null default 0,
  adjust text not null default 'forward',
  -- 涨停日派生字段：盘后作业落库时写入（连板数/形态/涨停时间/开板次数/封单额），非涨停日为 null
  continue_day_cnt integer,
  limit_up_style text,
  limit_up_time text,
  open_times integer,
  seal_money numeric,
  max_seal_money numeric,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (thscode, trade_date)
);

-- 已建库的增量迁移：补齐涨停日派生字段
alter table public.stock_daily_prices add column if not exists continue_day_cnt integer;
alter table public.stock_daily_prices add column if not exists limit_up_style text;
alter table public.stock_daily_prices add column if not exists limit_up_time text;
alter table public.stock_daily_prices add column if not exists open_times integer;
alter table public.stock_daily_prices add column if not exists seal_money numeric;
alter table public.stock_daily_prices add column if not exists max_seal_money numeric;

create index if not exists idx_stock_daily_prices_date on public.stock_daily_prices (trade_date);

alter table public.stock_daily_prices enable row level security;

drop policy if exists "stock_daily_prices_select_authenticated" on public.stock_daily_prices;
create policy "stock_daily_prices_select_authenticated" on public.stock_daily_prices
  for select to authenticated using (true);

grant select on public.stock_daily_prices to authenticated;
grant all on public.stock_daily_prices to service_role;

-- ----------------------------------------------------------------------------
-- 旧用户层清理：本次改版不迁移旧配置，旧表与旧函数全部删除
-- ----------------------------------------------------------------------------

-- 先删表（cascade 会带走触发器与依赖函数），再清理旧函数
drop table if exists public.user_board_merges cascade;
drop table if exists public.user_custom_board_stocks cascade;
drop table if exists public.user_custom_boards cascade;
drop table if exists public.board_user_favorites cascade;
drop table if exists public.board_user_marks cascade;
drop table if exists public.board_user_cycle_stages cascade;
drop table if exists public.board_user_stock_order cascade;
drop table if exists public.user_mainline_board cascade;
drop table if exists public.board_auto_marks cascade;
drop function if exists public.sync_all_custom_board_member_stocks();
drop function if exists public.promote_merge_to_custom_board(text, uuid, text);
drop function if exists public.save_custom_board(uuid, text, text[], jsonb);
drop function if exists public.rebuild_custom_board_stocks();

-- ----------------------------------------------------------------------------
-- 用户跟踪层
-- ----------------------------------------------------------------------------

create table if not exists public.user_tracked_boards (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  source_board_key text not null,         -- 绑定的板块实例 board_registry.board_key
  source_name text not null,              -- 实例名快照，用于展示和搜索
  source_start_date date not null,        -- 启动日快照，板块展示用
  source_grouped_date date not null,      -- 首次成组日快照，板块展示用
  source_end_date date,                   -- 系统原板块结束日快照；null = 原板块仍在进行
  name text not null,                     -- 展示名，默认等于 source_name
  status text not null default 'active' check (status in ('active', 'ended')),
  ended_at timestamptz,                   -- 结束跟踪时间；status='active' 时为 null
  pinned_at timestamptz,                  -- 置顶时间；null 表示未置顶
  is_mainline boolean not null default false, -- 是否用户指定的情绪周期主线
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, source_board_key),
  check ((status = 'ended') = (ended_at is not null))
);

alter table public.user_tracked_boards
  add column if not exists end_reason text check (end_reason in ('manual', 'inactive_10d')),
  add column if not exists resumed_at timestamptz;

create index if not exists idx_user_tracked_boards_list
  on public.user_tracked_boards (user_id, status, pinned_at desc, created_at desc);

create index if not exists idx_user_tracked_boards_source
  on public.user_tracked_boards (source_board_key, status);

create unique index if not exists idx_user_tracked_boards_mainline
  on public.user_tracked_boards (user_id)
  where is_mainline;

create table if not exists public.user_tracked_board_stocks (
  tracked_board_id uuid not null references public.user_tracked_boards(id) on delete cascade,
  thscode text not null,
  name text not null,
  ticker text not null default '',
  joined_date date not null,
  source text not null check (source in ('auto', 'manual')),
  status text not null default 'active' check (status in ('active', 'removed')),
  removed_at timestamptz,                 -- status='removed' 时记录移除时间
  history_start_date date,                -- 手动添加时：需要回补历史行情的起始日
  history_backfilled_at timestamptz,      -- 手动添加时：历史行情已补齐时间；null 表示待补
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (tracked_board_id, thscode),
  check ((status = 'removed') = (removed_at is not null))
);

create index if not exists idx_user_tracked_board_stocks_active
  on public.user_tracked_board_stocks (tracked_board_id)
  where status = 'active';

create table if not exists public.user_tracked_board_marks (
  tracked_board_id uuid not null references public.user_tracked_boards(id) on delete cascade,
  thscode text not null,
  mark text not null check (mark in ('总龙头','板块龙','卡位龙1','卡位龙2','卡位龙3')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (tracked_board_id, thscode)
);

create table if not exists public.user_tracked_board_stages (
  tracked_board_id uuid not null references public.user_tracked_boards(id) on delete cascade,
  trade_date date not null,
  stage text not null check (stage in ('启动','发酵','高潮','分歧','退潮','冰点')),
  updated_at timestamptz not null default now(),
  primary key (tracked_board_id, trade_date)
);

create table if not exists public.user_tracked_board_stock_order (
  tracked_board_id uuid not null references public.user_tracked_boards(id) on delete cascade,
  thscode text not null,
  sort_index int not null,
  updated_at timestamptz not null default now(),
  primary key (tracked_board_id, thscode)
);

-- 左侧板块自定义顺序（按用户维度；board_key 可为跟踪板块 id 或合并分组虚拟 key）
create table if not exists public.user_tracked_board_order (
  user_id uuid not null references auth.users(id) on delete cascade,
  board_key text not null,
  sort_index int not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, board_key)
);

-- RLS：user_tracked_boards 只提供 select/insert/update（不提供 delete，保证跟踪板块不可删除）
alter table public.user_tracked_boards enable row level security;

drop policy if exists "user_tracked_boards_select_own" on public.user_tracked_boards;
create policy "user_tracked_boards_select_own" on public.user_tracked_boards
  for select using (auth.uid() = user_id);
drop policy if exists "user_tracked_boards_insert_own" on public.user_tracked_boards;
create policy "user_tracked_boards_insert_own" on public.user_tracked_boards
  for insert with check (auth.uid() = user_id);
drop policy if exists "user_tracked_boards_update_own" on public.user_tracked_boards;
create policy "user_tracked_boards_update_own" on public.user_tracked_boards
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

grant select, insert, update on public.user_tracked_boards to authenticated;
grant all on public.user_tracked_boards to service_role;

-- 跟踪股票：通过父表归属限制 select/insert/update（同样不提供 delete）
alter table public.user_tracked_board_stocks enable row level security;

drop policy if exists "user_tracked_board_stocks_select_own" on public.user_tracked_board_stocks;
create policy "user_tracked_board_stocks_select_own" on public.user_tracked_board_stocks
  for select using (
    exists (
      select 1 from public.user_tracked_boards b
      where b.id = tracked_board_id and b.user_id = auth.uid()
    )
  );
drop policy if exists "user_tracked_board_stocks_insert_own" on public.user_tracked_board_stocks;
create policy "user_tracked_board_stocks_insert_own" on public.user_tracked_board_stocks
  for insert with check (
    exists (
      select 1 from public.user_tracked_boards b
      where b.id = tracked_board_id and b.user_id = auth.uid()
    )
  );
drop policy if exists "user_tracked_board_stocks_update_own" on public.user_tracked_board_stocks;
create policy "user_tracked_board_stocks_update_own" on public.user_tracked_board_stocks
  for update using (
    exists (
      select 1 from public.user_tracked_boards b
      where b.id = tracked_board_id and b.user_id = auth.uid()
    )
  ) with check (
    exists (
      select 1 from public.user_tracked_boards b
      where b.id = tracked_board_id and b.user_id = auth.uid()
    )
  );

grant select, insert, update on public.user_tracked_board_stocks to authenticated;
grant all on public.user_tracked_board_stocks to service_role;

-- 用户标注三表：通过父表归属限制 select/insert/update/delete（允许清空标记、阶段、排序）
alter table public.user_tracked_board_marks enable row level security;

drop policy if exists "user_tracked_board_marks_select_own" on public.user_tracked_board_marks;
create policy "user_tracked_board_marks_select_own" on public.user_tracked_board_marks
  for select using (
    exists (
      select 1 from public.user_tracked_boards b
      where b.id = tracked_board_id and b.user_id = auth.uid()
    )
  );
drop policy if exists "user_tracked_board_marks_insert_own" on public.user_tracked_board_marks;
create policy "user_tracked_board_marks_insert_own" on public.user_tracked_board_marks
  for insert with check (
    exists (
      select 1 from public.user_tracked_boards b
      where b.id = tracked_board_id and b.user_id = auth.uid()
    )
  );
drop policy if exists "user_tracked_board_marks_update_own" on public.user_tracked_board_marks;
create policy "user_tracked_board_marks_update_own" on public.user_tracked_board_marks
  for update using (
    exists (
      select 1 from public.user_tracked_boards b
      where b.id = tracked_board_id and b.user_id = auth.uid()
    )
  ) with check (
    exists (
      select 1 from public.user_tracked_boards b
      where b.id = tracked_board_id and b.user_id = auth.uid()
    )
  );
drop policy if exists "user_tracked_board_marks_delete_own" on public.user_tracked_board_marks;
create policy "user_tracked_board_marks_delete_own" on public.user_tracked_board_marks
  for delete using (
    exists (
      select 1 from public.user_tracked_boards b
      where b.id = tracked_board_id and b.user_id = auth.uid()
    )
  );

grant select, insert, update, delete on public.user_tracked_board_marks to authenticated;
grant all on public.user_tracked_board_marks to service_role;

alter table public.user_tracked_board_stages enable row level security;

drop policy if exists "user_tracked_board_stages_select_own" on public.user_tracked_board_stages;
create policy "user_tracked_board_stages_select_own" on public.user_tracked_board_stages
  for select using (
    exists (
      select 1 from public.user_tracked_boards b
      where b.id = tracked_board_id and b.user_id = auth.uid()
    )
  );
drop policy if exists "user_tracked_board_stages_insert_own" on public.user_tracked_board_stages;
create policy "user_tracked_board_stages_insert_own" on public.user_tracked_board_stages
  for insert with check (
    exists (
      select 1 from public.user_tracked_boards b
      where b.id = tracked_board_id and b.user_id = auth.uid()
    )
  );
drop policy if exists "user_tracked_board_stages_update_own" on public.user_tracked_board_stages;
create policy "user_tracked_board_stages_update_own" on public.user_tracked_board_stages
  for update using (
    exists (
      select 1 from public.user_tracked_boards b
      where b.id = tracked_board_id and b.user_id = auth.uid()
    )
  ) with check (
    exists (
      select 1 from public.user_tracked_boards b
      where b.id = tracked_board_id and b.user_id = auth.uid()
    )
  );
drop policy if exists "user_tracked_board_stages_delete_own" on public.user_tracked_board_stages;
create policy "user_tracked_board_stages_delete_own" on public.user_tracked_board_stages
  for delete using (
    exists (
      select 1 from public.user_tracked_boards b
      where b.id = tracked_board_id and b.user_id = auth.uid()
    )
  );

grant select, insert, update, delete on public.user_tracked_board_stages to authenticated;
grant all on public.user_tracked_board_stages to service_role;

alter table public.user_tracked_board_stock_order enable row level security;

drop policy if exists "user_tracked_board_stock_order_select_own" on public.user_tracked_board_stock_order;
create policy "user_tracked_board_stock_order_select_own" on public.user_tracked_board_stock_order
  for select using (
    exists (
      select 1 from public.user_tracked_boards b
      where b.id = tracked_board_id and b.user_id = auth.uid()
    )
  );
drop policy if exists "user_tracked_board_stock_order_insert_own" on public.user_tracked_board_stock_order;
create policy "user_tracked_board_stock_order_insert_own" on public.user_tracked_board_stock_order
  for insert with check (
    exists (
      select 1 from public.user_tracked_boards b
      where b.id = tracked_board_id and b.user_id = auth.uid()
    )
  );
drop policy if exists "user_tracked_board_stock_order_update_own" on public.user_tracked_board_stock_order;
create policy "user_tracked_board_stock_order_update_own" on public.user_tracked_board_stock_order
  for update using (
    exists (
      select 1 from public.user_tracked_boards b
      where b.id = tracked_board_id and b.user_id = auth.uid()
    )
  ) with check (
    exists (
      select 1 from public.user_tracked_boards b
      where b.id = tracked_board_id and b.user_id = auth.uid()
    )
  );
drop policy if exists "user_tracked_board_stock_order_delete_own" on public.user_tracked_board_stock_order;
create policy "user_tracked_board_stock_order_delete_own" on public.user_tracked_board_stock_order
  for delete using (
    exists (
      select 1 from public.user_tracked_boards b
      where b.id = tracked_board_id and b.user_id = auth.uid()
    )
  );

grant select, insert, update, delete on public.user_tracked_board_stock_order to authenticated;
grant all on public.user_tracked_board_stock_order to service_role;

alter table public.user_tracked_board_order enable row level security;

drop policy if exists "user_tracked_board_order_select_own" on public.user_tracked_board_order;
create policy "user_tracked_board_order_select_own" on public.user_tracked_board_order
  for select using (auth.uid() = user_id);
drop policy if exists "user_tracked_board_order_insert_own" on public.user_tracked_board_order;
create policy "user_tracked_board_order_insert_own" on public.user_tracked_board_order
  for insert with check (auth.uid() = user_id);
drop policy if exists "user_tracked_board_order_update_own" on public.user_tracked_board_order;
create policy "user_tracked_board_order_update_own" on public.user_tracked_board_order
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "user_tracked_board_order_delete_own" on public.user_tracked_board_order;
create policy "user_tracked_board_order_delete_own" on public.user_tracked_board_order
  for delete using (auth.uid() = user_id);

grant select, insert, update, delete on public.user_tracked_board_order to authenticated;
grant all on public.user_tracked_board_order to service_role;

-- ----------------------------------------------------------------------------
-- 用户操作 RPC（security invoker，依赖 RLS；只授权 authenticated）
-- ----------------------------------------------------------------------------

-- 跟踪一个系统板块实例：创建跟踪板块并复制当前成员；已存在则返回原记录（不自动恢复 ended）
create or replace function public.track_board(
  p_source_board_key text,
  p_name text default null
)
returns public.user_tracked_boards
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_source_name text;
  v_start_date date;
  v_grouped_date date;
  v_end_date date;
  v_board public.user_tracked_boards;
begin
  if v_uid is null then raise exception 'unauthorized'; end if;

  select r.name,
         coalesce(nullif(r.start_date, '')::date, current_date),
         coalesce(
           nullif((r.grouped_dates)[1], '')::date,
           nullif(r.start_date, '')::date,
           current_date
         ),
         nullif(r.end_date, '')::date
    into v_source_name, v_start_date, v_grouped_date, v_end_date
  from public.board_registry r
  where r.board_key = p_source_board_key;

  if not found then
    raise exception '系统板块不存在：%', p_source_board_key;
  end if;

  insert into public.user_tracked_boards
    (user_id, source_board_key, source_name, source_start_date, source_grouped_date, source_end_date, name)
  values
    (v_uid, p_source_board_key, v_source_name, v_start_date, v_grouped_date, v_end_date,
     coalesce(nullif(btrim(p_name), ''), v_source_name))
  on conflict (user_id, source_board_key) do nothing
  returning * into v_board;

  if v_board.id is null then
    select * into v_board
    from public.user_tracked_boards
    where user_id = v_uid and source_board_key = p_source_board_key;
  end if;

  if v_board.id is null then
    raise exception '创建跟踪板块失败';
  end if;

  -- 新建成功或原记录仍在跟踪中：复制该实例当前全部成员（已结束记录不复制、不恢复）
  if v_board.status = 'active' then
    insert into public.user_tracked_board_stocks
      (tracked_board_id, thscode, name, ticker, joined_date, source, status)
    select v_board.id,
           bs.thscode,
           bs.name,
           coalesce(bs.ticker, ''),
           coalesce(nullif(bs.joined_date, '')::date, v_board.source_start_date),
           'auto',
           'active'
    from public.board_stocks bs
    where bs.board_key = p_source_board_key
    on conflict (tracked_board_id, thscode) do nothing;
  end if;

  return v_board;
end;
$$;

revoke all on function public.track_board(text, text) from public;
grant execute on function public.track_board(text, text) to authenticated;

-- 恢复跟踪：ended → active，并补复制系统当前成员（不重新激活 removed 行）
create or replace function public.restore_tracked_board(p_board_id uuid)
returns public.user_tracked_boards
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_board public.user_tracked_boards;
begin
  if v_uid is null then raise exception 'unauthorized'; end if;

  update public.user_tracked_boards
  set status = 'active',
      ended_at = null,
      end_reason = null,
      resumed_at = now(),
      updated_at = now()
  where id = p_board_id and user_id = v_uid
  returning * into v_board;

  if v_board.id is null then
    raise exception '跟踪板块不存在';
  end if;

  insert into public.user_tracked_board_stocks
    (tracked_board_id, thscode, name, ticker, joined_date, source, status)
  select v_board.id,
         bs.thscode,
         bs.name,
         coalesce(bs.ticker, ''),
         coalesce(nullif(bs.joined_date, '')::date, v_board.source_start_date),
         'auto',
         'active'
  from public.board_stocks bs
  where bs.board_key = v_board.source_board_key
  on conflict (tracked_board_id, thscode) do nothing;

  return v_board;
end;
$$;

revoke all on function public.restore_tracked_board(uuid) from public;
grant execute on function public.restore_tracked_board(uuid) to authenticated;

-- 手动添加股票：不存在则插入 manual/active；已移除则改为 manual/active 并重置历史回补；已在跟踪报错
create or replace function public.add_tracked_board_stock(
  p_board_id uuid,
  p_thscode text,
  p_name text,
  p_ticker text
)
returns public.user_tracked_board_stocks
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_board public.user_tracked_boards;
  v_stock public.user_tracked_board_stocks;
  v_code text := btrim(coalesce(p_thscode, ''));
  v_name text;
  v_ticker text;
begin
  if v_uid is null then raise exception 'unauthorized'; end if;
  if v_code = '' then raise exception '股票代码不能为空'; end if;

  select * into v_board
  from public.user_tracked_boards
  where id = p_board_id and user_id = v_uid
  for update;
  if v_board.id is null then raise exception '跟踪板块不存在'; end if;
  if v_board.status <> 'active' then raise exception '已结束跟踪的板块不可调整股票'; end if;

  v_name := coalesce(nullif(btrim(p_name), ''), v_code);
  v_ticker := coalesce(nullif(btrim(p_ticker), ''), split_part(v_code, '.', 1));

  select * into v_stock
  from public.user_tracked_board_stocks
  where tracked_board_id = p_board_id and thscode = v_code
  for update;

  if v_stock.tracked_board_id is not null then
    if v_stock.status = 'active' then
      raise exception '股票已在跟踪中';
    end if;
    update public.user_tracked_board_stocks
    set source = 'manual',
        status = 'active',
        removed_at = null,
        name = v_name,
        ticker = v_ticker,
        joined_date = v_board.source_start_date,
        history_start_date = null,
        history_backfilled_at = null,
        updated_at = now()
    where tracked_board_id = p_board_id and thscode = v_code
    returning * into v_stock;
    return v_stock;
  end if;

  insert into public.user_tracked_board_stocks
    (tracked_board_id, thscode, name, ticker, joined_date, source, status)
  values
    (p_board_id, v_code, v_name, v_ticker, v_board.source_start_date, 'manual', 'active')
  returning * into v_stock;

  return v_stock;
end;
$$;

revoke all on function public.add_tracked_board_stock(uuid, text, text, text) from public;
grant execute on function public.add_tracked_board_stock(uuid, text, text, text) to authenticated;

-- 移除股票：status → removed，保留原来源与名称等信息
create or replace function public.remove_tracked_board_stock(
  p_board_id uuid,
  p_thscode text
)
returns public.user_tracked_board_stocks
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_board public.user_tracked_boards;
  v_stock public.user_tracked_board_stocks;
begin
  if v_uid is null then raise exception 'unauthorized'; end if;

  select * into v_board
  from public.user_tracked_boards
  where id = p_board_id and user_id = v_uid
  for update;
  if v_board.id is null then raise exception '跟踪板块不存在'; end if;
  if v_board.status <> 'active' then raise exception '已结束跟踪的板块不可调整股票'; end if;

  update public.user_tracked_board_stocks
  set status = 'removed',
      removed_at = coalesce(removed_at, now()),
      updated_at = now()
  where tracked_board_id = p_board_id and thscode = p_thscode
  returning * into v_stock;

  if v_stock.tracked_board_id is null then
    raise exception '股票不在跟踪列表中';
  end if;
  return v_stock;
end;
$$;

revoke all on function public.remove_tracked_board_stock(uuid, text) from public;
grant execute on function public.remove_tracked_board_stock(uuid, text) to authenticated;

-- 恢复股票：removed → active，保持原 source 不变
create or replace function public.restore_tracked_board_stock(
  p_board_id uuid,
  p_thscode text
)
returns public.user_tracked_board_stocks
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_board public.user_tracked_boards;
  v_stock public.user_tracked_board_stocks;
begin
  if v_uid is null then raise exception 'unauthorized'; end if;

  select * into v_board
  from public.user_tracked_boards
  where id = p_board_id and user_id = v_uid
  for update;
  if v_board.id is null then raise exception '跟踪板块不存在'; end if;
  if v_board.status <> 'active' then raise exception '已结束跟踪的板块不可调整股票'; end if;

  update public.user_tracked_board_stocks
  set status = 'active',
      removed_at = null,
      updated_at = now()
  where tracked_board_id = p_board_id and thscode = p_thscode
  returning * into v_stock;

  if v_stock.tracked_board_id is null then
    raise exception '股票不在跟踪列表中';
  end if;
  return v_stock;
end;
$$;

revoke all on function public.restore_tracked_board_stock(uuid, text) from public;
grant execute on function public.restore_tracked_board_stock(uuid, text) to authenticated;

-- 结束跟踪：只改状态，不删除任何数据；同时清除主线
create or replace function public.end_tracked_board(p_board_id uuid)
returns public.user_tracked_boards
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_board public.user_tracked_boards;
begin
  if v_uid is null then raise exception 'unauthorized'; end if;

  update public.user_tracked_boards
  set status = 'ended',
      ended_at = coalesce(ended_at, now()),
      end_reason = 'manual',
      is_mainline = false,
      updated_at = now()
  where id = p_board_id and user_id = v_uid
  returning * into v_board;

  if v_board.id is null then
    raise exception '跟踪板块不存在';
  end if;
  return v_board;
end;
$$;

revoke all on function public.end_tracked_board(uuid) from public;
grant execute on function public.end_tracked_board(uuid) to authenticated;

-- 重命名跟踪板块：只改展示名，不改 source 快照
create or replace function public.rename_tracked_board(
  p_board_id uuid,
  p_name text
)
returns public.user_tracked_boards
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_board public.user_tracked_boards;
begin
  if v_uid is null then raise exception 'unauthorized'; end if;

  update public.user_tracked_boards
  set name = coalesce(nullif(btrim(p_name), ''), name),
      updated_at = now()
  where id = p_board_id and user_id = v_uid
  returning * into v_board;

  if v_board.id is null then
    raise exception '跟踪板块不存在';
  end if;
  return v_board;
end;
$$;

revoke all on function public.rename_tracked_board(uuid, text) from public;
grant execute on function public.rename_tracked_board(uuid, text) to authenticated;

-- 置顶 / 取消置顶
create or replace function public.pin_tracked_board(
  p_board_id uuid,
  p_pinned boolean
)
returns public.user_tracked_boards
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_board public.user_tracked_boards;
begin
  if v_uid is null then raise exception 'unauthorized'; end if;

  update public.user_tracked_boards
  set pinned_at = case when p_pinned then coalesce(pinned_at, now()) else null end,
      updated_at = now()
  where id = p_board_id and user_id = v_uid
  returning * into v_board;

  if v_board.id is null then
    raise exception '跟踪板块不存在';
  end if;
  return v_board;
end;
$$;

revoke all on function public.pin_tracked_board(uuid, boolean) from public;
grant execute on function public.pin_tracked_board(uuid, boolean) to authenticated;

-- 指定主线：只允许 active 板块；传 null 恢复自动认定
create or replace function public.set_mainline_tracked_board(p_board_id uuid)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'unauthorized'; end if;

  if p_board_id is null then
    update public.user_tracked_boards
    set is_mainline = false, updated_at = now()
    where user_id = v_uid and is_mainline = true;
    return;
  end if;

  if not exists (
    select 1 from public.user_tracked_boards
    where id = p_board_id and user_id = v_uid and status = 'active'
  ) then
    raise exception '只能将未结束跟踪的板块设为主线';
  end if;

  update public.user_tracked_boards
  set is_mainline = false, updated_at = now()
  where user_id = v_uid and is_mainline = true and id <> p_board_id;

  update public.user_tracked_boards
  set is_mainline = true, updated_at = now()
  where id = p_board_id and user_id = v_uid;
end;
$$;

revoke all on function public.set_mainline_tracked_board(uuid) from public;
grant execute on function public.set_mainline_tracked_board(uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- 盘后任务函数（service_role）：同步系统新增成员到用户跟踪股票表 + 同步原板块结束快照
-- ----------------------------------------------------------------------------

create or replace function public.sync_all_tracked_board_stocks()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  -- 只遍历未结束跟踪的板块；按 source_board_key 精确匹配，不匹配同名新实例
  insert into public.user_tracked_board_stocks
    (tracked_board_id, thscode, name, ticker, joined_date, source, status)
  select b.id,
         bs.thscode,
         bs.name,
         coalesce(bs.ticker, ''),
         coalesce(nullif(bs.joined_date, '')::date, b.source_start_date),
         'auto',
         'active'
  from public.user_tracked_boards b
  join public.board_stocks bs on bs.board_key = b.source_board_key
  where b.status = 'active'
  on conflict (tracked_board_id, thscode) do nothing;

  -- 原板块结束日快照同步（含已结束跟踪的板块，用于「原板块已结束」展示）
  update public.user_tracked_boards b
  set source_end_date = nullif(r.end_date, '')::date,
      updated_at = now()
  from public.board_registry r
  where r.board_key = b.source_board_key
    and b.source_end_date is distinct from nullif(r.end_date, '')::date;
end;
$$;

revoke all on function public.sync_all_tracked_board_stocks() from public;
grant execute on function public.sync_all_tracked_board_stocks() to service_role;

-- 自动停止跟踪：连续 10 个交易日无新增自动股票的未结束跟踪板块，标记为自动结束
-- p_cutoff_date = 最新交易日前第 10 个交易日；最后新增日期 <= 截止日即触发
create or replace function public.auto_end_inactive_tracked_boards(p_cutoff_date date)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  with activity as (
    select b.id,
           greatest(
             b.created_at,
             coalesce(b.resumed_at, b.created_at),
             coalesce(
               (
                 select max(s.created_at)
                 from public.user_tracked_board_stocks s
                 where s.tracked_board_id = b.id
                   and s.source = 'auto'
               ),
               b.created_at
             )
           ) as last_added_at
    from public.user_tracked_boards b
    where b.status = 'active'
  )
  update public.user_tracked_boards b
  set status = 'ended',
      ended_at = now(),
      end_reason = 'inactive_10d',
      is_mainline = false,
      updated_at = now()
  from activity a
  where b.id = a.id
    and (a.last_added_at at time zone 'Asia/Shanghai')::date <= p_cutoff_date;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.auto_end_inactive_tracked_boards(date) from public;
grant execute on function public.auto_end_inactive_tracked_boards(date) to service_role;

-- ----------------------------------------------------------------------------
-- 用户能力开通表：一行 = 某用户拥有某项能力。目前只有 cloud_notes（云端复盘笔记），
-- 拥有该行的用户即具备云端编辑能力；未来 VIP 开通时直接为用户插入对应行即可，无需改表。
-- 用户只能读自己的能力行，开通 / 收回由管理员在 SQL 编辑器或 service_role 完成。
-- ----------------------------------------------------------------------------

create table if not exists public.user_capabilities (
  user_id uuid not null references auth.users(id) on delete cascade,
  capability text not null,           -- 能力名，如 'cloud_notes'
  note text not null default '',      -- 开通备注，可选
  granted_at timestamptz not null default now(),
  primary key (user_id, capability)
);

alter table public.user_capabilities enable row level security;

drop policy if exists "user_capabilities_select_own" on public.user_capabilities;
create policy "user_capabilities_select_own" on public.user_capabilities
  for select using (auth.uid() = user_id);

grant select on public.user_capabilities to authenticated;
grant all on public.user_capabilities to service_role;

-- 为指定账号开通云端笔记（把邮箱换成目标账号后执行）：
-- insert into public.user_capabilities (user_id, capability)
-- select id, 'cloud_notes' from auth.users where email = 'you@example.com'
-- on conflict (user_id, capability) do nothing;

-- ----------------------------------------------------------------------------
-- 用户复盘笔记：每个用户每个 Asia/Shanghai 自然日一篇 Markdown 笔记
-- 只有开通 cloud_notes 能力的用户可以写入；普通用户的笔记只保存在浏览器本地
-- ----------------------------------------------------------------------------

create table if not exists public.user_daily_notes (
  user_id uuid not null references auth.users(id) on delete cascade,
  note_date date not null,              -- Asia/Shanghai 自然日 YYYY-MM-DD
  content text not null default '',     -- Markdown 正文（图片以 base64 内嵌）
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, note_date)
);

alter table public.user_daily_notes enable row level security;

drop policy if exists "user_daily_notes_select_own" on public.user_daily_notes;
create policy "user_daily_notes_select_own" on public.user_daily_notes
  for select using (auth.uid() = user_id);
drop policy if exists "user_daily_notes_insert_own" on public.user_daily_notes;
create policy "user_daily_notes_insert_own" on public.user_daily_notes
  for insert with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.user_capabilities c
      where c.user_id = auth.uid() and c.capability = 'cloud_notes'
    )
  );
drop policy if exists "user_daily_notes_update_own" on public.user_daily_notes;
create policy "user_daily_notes_update_own" on public.user_daily_notes
  for update using (
    auth.uid() = user_id
    and exists (
      select 1 from public.user_capabilities c
      where c.user_id = auth.uid() and c.capability = 'cloud_notes'
    )
  ) with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.user_capabilities c
      where c.user_id = auth.uid() and c.capability = 'cloud_notes'
    )
  );
drop policy if exists "user_daily_notes_delete_own" on public.user_daily_notes;
create policy "user_daily_notes_delete_own" on public.user_daily_notes
  for delete using (auth.uid() = user_id);

grant select, insert, update, delete on public.user_daily_notes to authenticated;
grant all on public.user_daily_notes to service_role;

-- ----------------------------------------------------------------------------
-- 全市场每日情绪统计：由盘后任务从涨停池 / 跌停池 / 炸板池汇总写入
-- 涨停家数 = 涨停池条数；连板家数 = 涨停池中 continue_day_cnt >= 2 的条数
-- ----------------------------------------------------------------------------

create table if not exists public.market_daily_stats (
  trade_date text primary key,
  date_ms bigint,
  limit_up_count integer not null default 0,
  limit_down_count integer not null default 0,
  limit_break_count integer not null default 0,
  continued_count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.market_daily_stats enable row level security;
drop policy if exists "market_daily_stats_select_authenticated" on public.market_daily_stats;
create policy "market_daily_stats_select_authenticated" on public.market_daily_stats
  for select to authenticated using (true);
grant select on public.market_daily_stats to authenticated;
grant all on public.market_daily_stats to service_role;
