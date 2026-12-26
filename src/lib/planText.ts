/** 30 -> "30 days", 365 -> "1 year". */
export function span(days: number): string {
  if (days % 365 !== 0) return days === 1 ? '1 day' : `${days} days`;
  return days === 365 ? '1 year' : `${days / 365} years`;
}
