/**
 * 股票代码规范化：支持 6 位数字或带交易所后缀。
 * 规则与盘后抓取一致：6/9 → SH，4/8 → BJ，其余 → SZ。
 */
export function normalizeThscodeInput(raw: string): string | null {
  const value = raw.trim().toUpperCase();
  if (!value) return null;
  const withSuffix = value.match(/^(\d{6})\.(SH|SZ|BJ)$/);
  if (withSuffix) return `${withSuffix[1]}.${withSuffix[2]}`;
  if (!/^\d{6}$/.test(value)) return null;
  if (/^(6|9)/.test(value)) return `${value}.SH`;
  if (/^(4|8)/.test(value)) return `${value}.BJ`;
  return `${value}.SZ`;
}