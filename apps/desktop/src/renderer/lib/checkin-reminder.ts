import type { CreditsStatus } from '@zznote/shared';
export function shanghaiDay(now: number): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}
export function needsCheckIn(
  signedIn: boolean,
  status: CreditsStatus | null,
  now: number,
  dismissedDay = '',
): boolean {
  if (dismissedDay === shanghaiDay(now)) return false;
  return !signedIn || !status?.checkedIn || status.date !== shanghaiDay(now);
}
