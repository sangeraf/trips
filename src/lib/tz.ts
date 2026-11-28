const formatters = new Map<string, Intl.DateTimeFormat>()

function formatter(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
    formatters.set(tz, f)
  }
  return f
}

export function isValidTz(tz: string): boolean {
  try {
    formatter(tz)
    return true
  } catch {
    return false
  }
}

/** Wall clock of an instant in a time zone. */
export function wallClock(ms: number, tz: string): { date: string; time: string } {
  const p = Object.fromEntries(formatter(tz).formatToParts(new Date(ms)).map((x) => [x.type, x.value]))
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` }
}

/** UTC offset in minutes of a time zone at an instant, e.g. 60 for Budapest in winter. Uses the historical rules of that date. */
export function tzOffsetMin(ms: number, tz: string): number {
  const p = Object.fromEntries(formatter(tz).formatToParts(new Date(ms)).map((x) => [x.type, Number(x.value)]))
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
  return Math.round((asUtc - Math.floor(ms / 1000) * 1000) / 60000)
}

export const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

/**
 * Every instant at which a time zone's clock shows `date time`.
 * One for a normal time, none in the gap of a spring-forward change, two in the repeated hour of a fall-back change (earlier first).
 */
export function localToUtc(date: string, time: string, tz: string): number[] {
  const [y, mo, d] = date.split('-').map(Number)
  const [h, mi] = time.split(':').map(Number)
  const guess = Date.UTC(y, mo - 1, d, h, mi)
  if (Number.isNaN(guess)) return []
  const offsets = new Set([tzOffsetMin(guess - 36e6, tz), tzOffsetMin(guess, tz), tzOffsetMin(guess + 36e6, tz)])
  const found = [...offsets]
    .map((o) => guess - o * 60000)
    .filter((ms) => tzOffsetMin(ms, tz) * 60000 === guess - ms)
  return [...new Set(found)].sort((a, b) => a - b)
}

/** "UTC+1", "UTC−5", "UTC+5:30". */
export function formatOffset(min: number): string {
  const sign = min < 0 ? '−' : '+'
  const a = Math.abs(min)
  return `UTC${sign}${Math.floor(a / 60)}${a % 60 ? `:${String(a % 60).padStart(2, '0')}` : ''}`
}
