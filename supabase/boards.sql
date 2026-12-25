-- 板块库：全局共享，与个人账号无关；写入仅由服务端 service role 执行（cron/重建），登录用户只读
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

-- 系统自动标记：全局共享，用户只读；写入仅由服务端 service role 执行
create table if not exists public.board_auto_marks (
  board_key text not null references public.board_registry(board_key) on delete cascade,
  thscode text not null,
  mark text not null check (mark in ('总龙头','龙头','卡位','其他')),
  rule text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (board_key, thscode)
);

alter table public.board_auto_marks enable row level security;

drop policy if exists "board_auto_marks_select_authenticated" on public.board_auto_marks;
create policy "board_auto_marks_select_authenticated" on public.board_auto_marks
  for select to authenticated using (true);

grant select on public.board_auto_marks to authenticated;
grant all on public.board_auto_marks to service_role;

-- 用户手动标记/覆盖：按用户隔离，board_key 为板块实例唯一键
create table if not exists public.board_user_marks (
  user_id uuid not null references auth.users(id) on delete cascade,
  board_key text not null references public.board_registry(board_key) on delete cascade,
  thscode text not null,
  mark text not null check (mark in ('总龙头','龙头','卡位','其他')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, board_key, thscode)
);

alter table public.board_user_marks enable row level security;

drop policy if exists "board_user_marks_select_own" on public.board_user_marks;
create policy "board_user_marks_select_own" on public.board_user_marks
  for select using (auth.uid() = user_id);
drop policy if exists "board_user_marks_insert_own" on public.board_user_marks;
create policy "board_user_marks_insert_own" on public.board_user_marks
  for insert with check (auth.uid() = user_id);
drop policy if exists "board_user_marks_update_own" on public.board_user_marks;
create policy "board_user_marks_update_own" on public.board_user_marks
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "board_user_marks_delete_own" on public.board_user_marks;
create policy "board_user_marks_delete_own" on public.board_user_marks
  for delete using (auth.uid() = user_id);

grant select, insert, update, delete on public.board_user_marks to authenticated;
grant all on public.board_user_marks to service_role;

-- 用户级板块合并：只影响本人视图（网格/板块排序/周期演变图），不改动 board_registry / board_stocks
-- 注意：不建到 board_registry 的外键，避免重建板块库时连带清掉用户配置
create table if not exists public.user_board_merges (
  user_id uuid not null references auth.users(id) on delete cascade,
  group_key text not null,             -- 成员板块 key 排序拼接，同一组合唯一
  name text not null,                  -- 用户自定义组名
  board_keys text[] not null,          -- 被合并的板块实例 key
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, group_key)
);

alter table public.user_board_merges enable row level security;

drop policy if exists "user_board_merges_select_own" on public.user_board_merges;
create policy "user_board_merges_select_own" on public.user_board_merges
  for select using (auth.uid() = user_id);
drop policy if exists "user_board_merges_insert_own" on public.user_board_merges;
create policy "user_board_merges_insert_own" on public.user_board_merges
  for insert with check (auth.uid() = user_id);
drop policy if exists "user_board_merges_update_own" on public.user_board_merges;
create policy "user_board_merges_update_own" on public.user_board_merges
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "user_board_merges_delete_own" on public.user_board_merges;
create policy "user_board_merges_delete_own" on public.user_board_merges
  for delete using (auth.uid() = user_id);

grant select, insert, update, delete on public.user_board_merges to authenticated;
grant all on public.user_board_merges to service_role;

-- 合并视图里的辨识度标记以虚拟板块 key（merge:...）落库，去掉 board_key 外键约束
alter table public.board_user_marks
  drop constraint if exists board_user_marks_board_key_fkey;

-- 永久合并：is_permanent = true 时该组升级为独立的自定义板块
-- 语义变化：临时合并（merge:）是替换视图（成员消失），永久合并（custom:）是附加（成员保留）
-- 永久合并不可解除、成员锁定、仅可改名
alter table public.user_board_merges
  add column if not exists is_permanent boolean not null default false;

-- 永久组不可删除（RLS 层拦截），update 策略保留（改名用）
drop policy if exists "user_board_merges_delete_own" on public.user_board_merges;
create policy "user_board_merges_delete_own" on public.user_board_merges
  for delete using (auth.uid() = user_id and is_permanent = false);

-- 用户特别关注的板块：只影响本人列表排序（关注置顶），按用户隔离
-- 注意：不建到 board_registry 的外键，与 board_user_marks 保持一致
create table if not exists public.board_user_favorites (
  user_id uuid not null references auth.users(id) on delete cascade,
  board_key text not null,             -- 被关注的板块实例 key
  created_at timestamptz not null default now(),
  primary key (user_id, board_key)
);

alter table public.board_user_favorites enable row level security;

drop policy if exists "board_user_favorites_select_own" on public.board_user_favorites;
create policy "board_user_favorites_select_own" on public.board_user_favorites
  for select using (auth.uid() = user_id);
drop policy if exists "board_user_favorites_insert_own" on public.board_user_favorites;
create policy "board_user_favorites_insert_own" on public.board_user_favorites
  for insert with check (auth.uid() = user_id);
drop policy if exists "board_user_favorites_update_own" on public.board_user_favorites;
create policy "board_user_favorites_update_own" on public.board_user_favorites
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "board_user_favorites_delete_own" on public.board_user_favorites;
create policy "board_user_favorites_delete_own" on public.board_user_favorites
  for delete using (auth.uid() = user_id);

grant select, insert, update, delete on public.board_user_favorites to authenticated;
grant all on public.board_user_favorites to service_role;
