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
  mark text not null check (mark in ('总龙头','板块龙','卡位龙1','卡位龙2','卡位龙3','无')),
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
  mark text not null check (mark in ('总龙头','板块龙','卡位龙1','卡位龙2','卡位龙3','无')),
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

-- 用户自定义板块（永久合并产物）：独立实体，与系统板块共存
-- 成员用 board_key 数组逻辑关联 board_registry，不建外键；authenticated 不可删除
create table if not exists public.user_custom_boards (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  board_key text not null,              -- custom:<id> 或迁移过来的 custom:<旧 group_key>
  name text not null,
  member_board_keys text[] not null,    -- 成员系统板块 board_key 数组
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, board_key),
  check (cardinality(member_board_keys) >= 2)
);

create index if not exists idx_user_custom_boards_user
  on public.user_custom_boards (user_id);

alter table public.user_custom_boards enable row level security;

drop policy if exists "user_custom_boards_select_own" on public.user_custom_boards;
create policy "user_custom_boards_select_own" on public.user_custom_boards
  for select using (auth.uid() = user_id);
drop policy if exists "user_custom_boards_insert_own" on public.user_custom_boards;
create policy "user_custom_boards_insert_own" on public.user_custom_boards
  for insert with check (auth.uid() = user_id);
drop policy if exists "user_custom_boards_update_own" on public.user_custom_boards;
create policy "user_custom_boards_update_own" on public.user_custom_boards
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
-- 注意：不建 delete 策略、不授予 delete，保证自定义板块不可解除

grant select, insert, update on public.user_custom_boards to authenticated;
grant all on public.user_custom_boards to service_role;

-- 自定义板块自己的跟踪股票池（真实数据）：source = member（成员并集自动维护）| manual（手动额外添加）
create table if not exists public.user_custom_board_stocks (
  custom_board_id uuid not null references public.user_custom_boards(id) on delete cascade,
  thscode text not null,
  name text not null,
  ticker text not null default '',
  joined_date text not null,
  source text not null default 'member' check (source in ('member', 'manual')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (custom_board_id, thscode)
);

create index if not exists idx_user_custom_board_stocks_board
  on public.user_custom_board_stocks (custom_board_id);

alter table public.user_custom_board_stocks enable row level security;

drop policy if exists "user_custom_board_stocks_select_own" on public.user_custom_board_stocks;
create policy "user_custom_board_stocks_select_own" on public.user_custom_board_stocks
  for select using (
    exists (
      select 1 from public.user_custom_boards b
      where b.id = custom_board_id and b.user_id = auth.uid()
    )
  );
drop policy if exists "user_custom_board_stocks_insert_own" on public.user_custom_board_stocks;
create policy "user_custom_board_stocks_insert_own" on public.user_custom_board_stocks
  for insert with check (
    exists (
      select 1 from public.user_custom_boards b
      where b.id = custom_board_id and b.user_id = auth.uid()
    )
  );
drop policy if exists "user_custom_board_stocks_update_own" on public.user_custom_board_stocks;
create policy "user_custom_board_stocks_update_own" on public.user_custom_board_stocks
  for update using (
    exists (
      select 1 from public.user_custom_boards b
      where b.id = custom_board_id and b.user_id = auth.uid()
    )
  ) with check (
    exists (
      select 1 from public.user_custom_boards b
      where b.id = custom_board_id and b.user_id = auth.uid()
    )
  );
drop policy if exists "user_custom_board_stocks_delete_own" on public.user_custom_board_stocks;
create policy "user_custom_board_stocks_delete_own" on public.user_custom_board_stocks
  for delete using (
    exists (
      select 1 from public.user_custom_boards b
      where b.id = custom_board_id and b.user_id = auth.uid()
    )
  );

grant select, insert, update, delete on public.user_custom_board_stocks to authenticated;
grant all on public.user_custom_board_stocks to service_role;

-- 成员变化时重建成员股票：只删 source='member'，保留 manual 行
create or replace function public.rebuild_custom_board_stocks()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.user_custom_board_stocks
  where custom_board_id = new.id and source = 'member';

  insert into public.user_custom_board_stocks
    (custom_board_id, thscode, name, ticker, joined_date, source)
  select new.id, s.thscode, s.name, s.ticker, s.joined_date, 'member'
  from (
    select distinct on (bs.thscode) bs.thscode, bs.name, bs.ticker, bs.joined_date
    from public.board_stocks bs
    where bs.board_key = any(new.member_board_keys)
    order by bs.thscode asc, bs.joined_date asc
  ) s
  where not exists (
    select 1 from public.user_custom_board_stocks m
    where m.custom_board_id = new.id and m.thscode = s.thscode
  );
  return new;
end;
$$;

drop trigger if exists trg_rebuild_custom_board_stocks on public.user_custom_boards;
create trigger trg_rebuild_custom_board_stocks
  after insert or update of member_board_keys on public.user_custom_boards
  for each row execute function public.rebuild_custom_board_stocks();

-- 盘后任务每日全量重建所有自定义板块的成员股票（保留 manual 行）
create or replace function public.sync_all_custom_board_member_stocks()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.user_custom_board_stocks where source = 'member';
  insert into public.user_custom_board_stocks
    (custom_board_id, thscode, name, ticker, joined_date, source, updated_at)
  select b.id, s.thscode, s.name, s.ticker, s.joined_date, 'member', now()
  from public.user_custom_boards b
  cross join lateral (
    select distinct on (bs.thscode) bs.thscode, bs.name, bs.ticker, bs.joined_date
    from public.board_stocks bs
    where bs.board_key = any(b.member_board_keys)
    order by bs.thscode asc, bs.joined_date asc
  ) s
  where not exists (
    select 1 from public.user_custom_board_stocks m
    where m.custom_board_id = b.id and m.thscode = s.thscode and m.source = 'manual'
  )
  on conflict (custom_board_id, thscode) do nothing;
end;
$$;

revoke all on function public.sync_all_custom_board_member_stocks() from public;
grant execute on function public.sync_all_custom_board_member_stocks() to service_role;

-- 原子升级：临时合并 → 自定义板块（插入定义 + 触发器建股票池 + 删除临时合并行）
create or replace function public.promote_merge_to_custom_board(
  p_group_key text,
  p_id uuid,
  p_name text
)
returns public.user_custom_boards
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_members text[];
  v_fallback text;
  v_name text;
  v_board public.user_custom_boards;
begin
  if v_uid is null then raise exception 'unauthorized'; end if;
  select array_agg(distinct k order by k) into v_members
  from public.user_board_merges m, unnest(m.board_keys) k
  where m.user_id = v_uid and m.group_key = p_group_key;
  if v_members is null or array_length(v_members, 1) < 2 then
    raise exception '合并组不存在或成员不足 2 个';
  end if;
  select r.name into v_fallback
  from public.board_registry r
  where r.board_key = any(v_members)
  order by r.start_date asc
  limit 1;
  v_name := coalesce(nullif(btrim(p_name), ''), v_fallback, v_members[1]);
  insert into public.user_custom_boards
    (id, user_id, board_key, name, member_board_keys)
  values (p_id, v_uid, 'custom:' || p_id::text, v_name, v_members)
  returning * into v_board;
  delete from public.user_board_merges
  where user_id = v_uid and group_key = p_group_key;
  return v_board;
end;
$$;

revoke all on function public.promote_merge_to_custom_board(text, uuid, text) from public;
grant execute on function public.promote_merge_to_custom_board(text, uuid, text) to authenticated;

-- 保存自定义板块：名称 + 成员 + 手动股票集合（单事务）
create or replace function public.save_custom_board(
  p_id uuid,
  p_name text,
  p_member_board_keys text[],
  p_manual_stocks jsonb default '[]'::jsonb
)
returns public.user_custom_boards
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_members text[];
  v_fallback text;
  v_name text;
  v_board public.user_custom_boards;
begin
  if v_uid is null then raise exception 'unauthorized'; end if;
  if not exists (
    select 1 from public.user_custom_boards b
    where b.id = p_id and b.user_id = v_uid
  ) then
    raise exception '自定义板块不存在';
  end if;
  select array_agg(distinct k order by k) into v_members
  from unnest(p_member_board_keys) k
  where exists (select 1 from public.board_registry r where r.board_key = k);
  if coalesce(array_length(v_members, 1), 0) < 2 then
    raise exception '至少需要 2 个成员板块';
  end if;
  select r.name into v_fallback
  from public.board_registry r
  where r.board_key = any(v_members)
  order by r.start_date asc
  limit 1;
  v_name := coalesce(nullif(btrim(p_name), ''), v_fallback, v_members[1]);

  -- 先替换手动股票，再更新成员触发成员股票重建（保留 manual 行）
  delete from public.user_custom_board_stocks
  where custom_board_id = p_id and source = 'manual';
  insert into public.user_custom_board_stocks
    (custom_board_id, thscode, name, ticker, joined_date, source, updated_at)
  select p_id,
         item.thscode,
         coalesce(nullif(item.name, ''), item.thscode),
         coalesce(nullif(item.ticker, ''), split_part(item.thscode, '.', 1)),
         coalesce(
           nullif(item.joined_date, ''),
           nullif(item."joinedDate", ''),
           current_date::text
         ),
         'manual',
         now()
  from jsonb_to_recordset(coalesce(p_manual_stocks, '[]'::jsonb)) as item(
    thscode text,
    name text,
    ticker text,
    "joinedDate" text,
    joined_date text
  )
  where coalesce(item.thscode, '') <> ''
  on conflict (custom_board_id, thscode) do nothing;

  update public.user_custom_boards
  set name = v_name,
      member_board_keys = v_members,
      updated_at = now()
  where id = p_id and user_id = v_uid
  returning * into v_board;
  return v_board;
end;
$$;

revoke all on function public.save_custom_board(uuid, text, text[], jsonb) from public;
grant execute on function public.save_custom_board(uuid, text, text[], jsonb) to authenticated;

-- 恢复临时合并自身的删除策略（永久行已迁移到 user_custom_boards）
drop policy if exists "user_board_merges_delete_own" on public.user_board_merges;
create policy "user_board_merges_delete_own" on public.user_board_merges
  for delete using (auth.uid() = user_id);

-- 旧永久合并数据迁移：user_board_merges.is_permanent=true → user_custom_boards
-- 触发器自动按成员 board_stocks 回填 source='member' 股票池；随后清理旧列
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'user_board_merges'
      and column_name = 'is_permanent'
  ) then
    insert into public.user_custom_boards
      (user_id, board_key, name, member_board_keys, created_at, updated_at)
    select m.user_id,
           'custom:' || m.group_key,
           m.name,
           array(select distinct unnest(m.board_keys)),
           m.created_at,
           m.updated_at
    from public.user_board_merges m
    where m.is_permanent = true
      and m.board_keys is not null
      and cardinality(m.board_keys) >= 2
    on conflict (user_id, board_key) do nothing;

    delete from public.user_board_merges where is_permanent = true;
    alter table public.user_board_merges drop column if exists is_permanent;
  end if;
end;
$$;

-- 辨识度标记类型调整：总龙头 / 板块龙 / 卡位龙1 / 卡位龙2 / 卡位龙3；'无' 为用户手动取消标签的占位值
-- 旧值折算：龙头 → 板块龙，卡位 → 卡位龙1，其他 → 删除
update public.board_auto_marks set mark = '板块龙' where mark = '龙头';
update public.board_auto_marks set mark = '卡位龙1' where mark = '卡位';
delete from public.board_auto_marks where mark = '其他';
update public.board_user_marks set mark = '板块龙' where mark = '龙头';
update public.board_user_marks set mark = '卡位龙1' where mark = '卡位';
delete from public.board_user_marks where mark = '其他';

alter table public.board_auto_marks drop constraint if exists board_auto_marks_mark_check;
alter table public.board_auto_marks
  add constraint board_auto_marks_mark_check
  check (mark in ('总龙头','板块龙','卡位龙1','卡位龙2','卡位龙3','无'));
alter table public.board_user_marks drop constraint if exists board_user_marks_mark_check;
alter table public.board_user_marks
  add constraint board_user_marks_mark_check
  check (mark in ('总龙头','板块龙','卡位龙1','卡位龙2','卡位龙3','无'));

-- 用户级板块内股票自定义排序：只影响本人视图（左栏股票行顺序与右侧数据行对齐）
-- 不建到 board_registry 的外键：合并/自定义板块使用虚拟 key（merge: / custom:）
create table if not exists public.board_user_stock_order (
  user_id uuid not null references auth.users(id) on delete cascade,
  board_key text not null,
  thscode text not null,
  sort_index int not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, board_key, thscode)
);

alter table public.board_user_stock_order enable row level security;

drop policy if exists "board_user_stock_order_select_own" on public.board_user_stock_order;
create policy "board_user_stock_order_select_own" on public.board_user_stock_order
  for select using (auth.uid() = user_id);
drop policy if exists "board_user_stock_order_insert_own" on public.board_user_stock_order;
create policy "board_user_stock_order_insert_own" on public.board_user_stock_order
  for insert with check (auth.uid() = user_id);
drop policy if exists "board_user_stock_order_update_own" on public.board_user_stock_order;
create policy "board_user_stock_order_update_own" on public.board_user_stock_order
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "board_user_stock_order_delete_own" on public.board_user_stock_order;
create policy "board_user_stock_order_delete_own" on public.board_user_stock_order
  for delete using (auth.uid() = user_id);

grant select, insert, update, delete on public.board_user_stock_order to authenticated;
grant all on public.board_user_stock_order to service_role;

-- 用户级短线情绪周期主线板块指定：只影响本人顶部情绪周期锚点，按用户隔离
-- 不建到 board_registry 的外键，与 board_user_favorites 保持一致；无记录 = 自动认定（生命周期最长）
create table if not exists public.user_mainline_board (
  user_id uuid primary key references auth.users(id) on delete cascade,
  board_key text not null,
  updated_at timestamptz not null default now()
);

alter table public.user_mainline_board enable row level security;

drop policy if exists "user_mainline_board_select_own" on public.user_mainline_board;
create policy "user_mainline_board_select_own" on public.user_mainline_board
  for select using (auth.uid() = user_id);
drop policy if exists "user_mainline_board_insert_own" on public.user_mainline_board;
create policy "user_mainline_board_insert_own" on public.user_mainline_board
  for insert with check (auth.uid() = user_id);
drop policy if exists "user_mainline_board_update_own" on public.user_mainline_board;
create policy "user_mainline_board_update_own" on public.user_mainline_board
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "user_mainline_board_delete_own" on public.user_mainline_board;
create policy "user_mainline_board_delete_own" on public.user_mainline_board
  for delete using (auth.uid() = user_id);

grant select, insert, update, delete on public.user_mainline_board to authenticated;
grant all on public.user_mainline_board to service_role;

-- 用户手填板块周期阶段：每个用户每个板块每个交易日一条记录（按用户隔离）
-- 不建到 board_registry 的外键（支持合并/自定义虚拟板块 key）；无记录 = 该日未填写
create table if not exists public.board_user_cycle_stages (
  user_id uuid not null references auth.users(id) on delete cascade,
  board_key text not null,
  trade_date text not null,
  stage text not null check (stage in ('启动', '发酵', '高潮', '分歧', '退潮', '冰点')),
  updated_at timestamptz not null default now(),
  primary key (user_id, board_key, trade_date)
);

alter table public.board_user_cycle_stages enable row level security;

drop policy if exists "board_user_cycle_stages_select_own" on public.board_user_cycle_stages;
create policy "board_user_cycle_stages_select_own" on public.board_user_cycle_stages
  for select using (auth.uid() = user_id);
drop policy if exists "board_user_cycle_stages_insert_own" on public.board_user_cycle_stages;
create policy "board_user_cycle_stages_insert_own" on public.board_user_cycle_stages
  for insert with check (auth.uid() = user_id);
drop policy if exists "board_user_cycle_stages_update_own" on public.board_user_cycle_stages;
create policy "board_user_cycle_stages_update_own" on public.board_user_cycle_stages
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "board_user_cycle_stages_delete_own" on public.board_user_cycle_stages;
create policy "board_user_cycle_stages_delete_own" on public.board_user_cycle_stages
  for delete using (auth.uid() = user_id);

grant select, insert, update, delete on public.board_user_cycle_stages to authenticated;
grant all on public.board_user_cycle_stages to service_role;
