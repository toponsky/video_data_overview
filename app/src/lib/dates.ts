/** 统一的日期解析：任何非法值都返回 null，绝不抛错 */
export function toDate(v?: string | null): Date | null {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** ISO 字符串 → YYYY-MM-DD；非法返回 null */
export function dayKey(v?: string | null): string | null {
  const d = toDate(v);
  return d ? d.toISOString().slice(0, 10) : null;
}

export const isValidDate = (v?: string | null) => toDate(v) !== null;
