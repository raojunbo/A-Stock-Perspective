import type {
  LimitDownPoolItem,
  LimitUpPoolItem,
  TradingDay,
} from "./types";

function dayMs(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).getTime();
}

function formatIso(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** 可复现的伪随机 */
function createRng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const REASONS = [
  "医药",
  "电力",
  "存储芯片",
  "乳业",
  "AI应用",
  "机器人",
  "固态电池",
  "大消费",
  "低空经济",
  "光伏",
  "地产链",
  "军工",
  "航运",
  "化工",
  "短剧",
];

const NAME_PARTS_A = [
  "华",
  "国",
  "中",
  "东",
  "新",
  "联",
  "盛",
  "恒",
  "宁",
  "海",
  "深",
  "长",
  "金",
  "银",
];
const NAME_PARTS_B = [
  "泰",
  "达",
  "创",
  "源",
  "能",
  "科",
  "信",
  "邦",
  "川",
  "洋",
  "辰",
  "运",
  "正",
  "达",
];

const CONTINUE_TEXT = (n: number) => {
  if (n <= 0) return "断板";
  if (n === 1) return "首板";
  if (n === 2) return "2连板";
  if (n === 3) return "3连板";
  return `${n}连板`;
};

type ActiveStock = {
  thscode: string;
  name: string;
  reason: string;
  streak: number;
  isGem: boolean;
};

function randomTime(rng: () => number): string {
  const mins =
    9 * 60 + 25 + Math.floor(rng() * (15 * 60 + 0 - (9 * 60 + 25)));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function makeThscode(rng: () => number, gem: boolean): string {
  if (gem) {
    const prefix = rng() > 0.5 ? "300" : "688";
    const num = String(Math.floor(rng() * 900) + 100).padStart(3, "0");
    const suffix = prefix === "300" ? "SZ" : "SH";
    return `${prefix}${num}.${suffix}`;
  }
  const prefixes = ["600", "601", "603", "605", "000", "001", "002"];
  const p = prefixes[Math.floor(rng() * prefixes.length)];
  const num = String(Math.floor(rng() * 900) + 100).padStart(3, "0");
  const suffix = p.startsWith("6") ? "SH" : "SZ";
  return `${p}${num}.${suffix}`;
}

function makeName(rng: () => number): string {
  const a = NAME_PARTS_A[Math.floor(rng() * NAME_PARTS_A.length)];
  const b = NAME_PARTS_B[Math.floor(rng() * NAME_PARTS_B.length)];
  const c = NAME_PARTS_B[Math.floor(rng() * NAME_PARTS_B.length)];
  return a + b + c;
}

export function generateTradingDays(
  startIso: string,
  endIso: string
): TradingDay[] {
  const [sy, sm, sd] = startIso.split("-").map(Number);
  const [ey, em, ed] = endIso.split("-").map(Number);
  const cur = new Date(sy, sm - 1, sd);
  const end = new Date(ey, em - 1, ed);
  const days: TradingDay[] = [];
  while (cur <= end) {
    const dow = cur.getDay();
    if (dow !== 0 && dow !== 6) {
      const iso = formatIso(cur);
      days.push({ date: iso, dateMs: dayMs(iso) });
    }
    cur.setDate(cur.getDate() + 1);
  }
  return days;
}

export type GeneratedMock = {
  days: TradingDay[];
  limitUpByDay: Record<string, LimitUpPoolItem[]>;
  limitDownByDay: Record<string, LimitDownPoolItem[]>;
  extraQuotesByDay: Record<
    string,
    { thscode: string; name: string; price_change_ratio_pct: number }[]
  >;
};

/** 约两个月随机涨停池（字段形态同扶摇 limit-up-pool） */
export function generateTwoMonthMock(seed = 20260601): GeneratedMock {
  const rng = createRng(seed);
  const days = generateTradingDays("2026-06-01", "2026-08-31");
  const limitUpByDay: Record<string, LimitUpPoolItem[]> = {};
  const limitDownByDay: Record<string, LimitDownPoolItem[]> = {};
  const extraQuotesByDay: Record<
    string,
    { thscode: string; name: string; price_change_ratio_pct: number }[]
  > = {};

  let carry: ActiveStock[] = [];

  for (const day of days) {
    const limitUp: LimitUpPoolItem[] = [];
    const limitDown: LimitDownPoolItem[] = [];
    const extra: { thscode: string; name: string; price_change_ratio_pct: number }[] = [];

    const hotReasons = [...REASONS]
      .sort(() => rng() - 0.5)
      .slice(0, 4 + Math.floor(rng() * 5));

    const nextCarry: ActiveStock[] = [];

    // 昨日涨停续板 / 断板
    for (const stock of carry) {
      if (rng() < 0.62) {
        const streak = stock.streak + 1;
        const pct = stock.isGem ? 19.5 + rng() * 2.5 : 9.85 + rng() * 0.4;
        limitUp.push({
          thscode: stock.thscode,
          ticker: stock.thscode.slice(0, 6),
          name: stock.name,
          is_st: false,
          is_new: false,
          last_price: 10 + rng() * 90,
          price_change_ratio_pct: pct,
          limit_up_time: randomTime(rng),
          limit_up_reason: stock.reason,
          continue_day_text: CONTINUE_TEXT(streak),
          continue_day_cnt: streak,
          seal_money: 5_000_000 + rng() * 300_000_000,
          max_seal_money: 8_000_000 + rng() * 400_000_000,
          open_times: rng() > 0.7 ? Math.floor(rng() * 4) : 0,
        });
        nextCarry.push({ ...stock, streak });
      } else {
        const pct = -(2 + rng() * 8);
        extra.push({
          thscode: stock.thscode,
          name: stock.name,
          price_change_ratio_pct: Math.round(pct * 100) / 100,
        });
        if (pct <= -9.85 && !stock.isGem) {
          limitDown.push({
            thscode: stock.thscode,
            name: stock.name,
            price_change_ratio_pct: pct,
          });
        }
      }
    }

    const targetCount = 18 + Math.floor(rng() * 28);
    while (limitUp.filter((x) => x.limit_up_time !== "—").length < targetCount) {
      const reason = hotReasons[Math.floor(rng() * hotReasons.length)];
      const isGem = rng() < 0.22;
      const thscode = makeThscode(rng, isGem);
      const name = makeName(rng);
      const pct = isGem ? 19.5 + rng() * 2.5 : 9.85 + rng() * 0.35;
      limitUp.push({
        thscode,
        ticker: thscode.slice(0, 6),
        name,
        is_st: rng() < 0.04,
        is_new: rng() < 0.02,
        last_price: 5 + rng() * 120,
        price_change_ratio_pct: pct,
        limit_up_time: randomTime(rng),
        limit_up_reason: reason,
        continue_day_text: "首板",
        continue_day_cnt: 1,
        seal_money: 3_000_000 + rng() * 250_000_000,
        max_seal_money: 5_000_000 + rng() * 350_000_000,
        open_times: rng() > 0.65 ? Math.floor(rng() * 3) : 0,
      });
      nextCarry.push({ thscode, name, reason, streak: 1, isGem });
    }

    // 少量非涨停涨跌（配色）
    for (let i = 0; i < 2 + Math.floor(rng() * 3); i++) {
      const isGem = rng() < 0.2;
      const thscode = makeThscode(rng, isGem);
      const roll = rng();
      let pct: number;
      if (roll < 0.08) pct = isGem ? -20 : -10.02;
      else if (roll < 0.45) pct = (rng() - 0.55) * 8;
      else pct = (rng() - 0.2) * 7;
      extra.push({
        thscode,
        name: makeName(rng),
        price_change_ratio_pct: Math.round(pct * 100) / 100,
      });
    }

    carry = nextCarry.slice(0, 80);

    limitUpByDay[day.date] = limitUp;
    limitDownByDay[day.date] = limitDown;
    extraQuotesByDay[day.date] = extra;
  }

  return { days, limitUpByDay, limitDownByDay, extraQuotesByDay };
}

export const TWO_MONTH_MOCK = generateTwoMonthMock();