import { Capacitor } from '@capacitor/core'

/** The release page with the newest APK. */
export const APK_URL = 'https://github.com/sangeraf/trips/releases/tag/latest'
/** Written by every build; GitHub Pages serves the one of the newest published APK. */
const VERSION_URL = 'https://sangeraf.github.io/trips/version.json'

export type Published = { version: string; run: number }

/** The published version when its build is newer than `ownRun`; local builds (run 0) never ask. */
export function newerThan(p: unknown, ownRun: number): string | null {
  if (!ownRun || typeof p !== 'object' || p === null) return null
  const { version, run } = p as Partial<Published>
  return typeof run === 'number' && run > ownRun && typeof version === 'string' ? version : null
}

/** On the phone app: the version of a newer APK, if there is one. */
export async function checkApkUpdate(): Promise<string | null> {
  if (!Capacitor.isNativePlatform()) return null
  try {
    const res = await fetch(VERSION_URL, { cache: 'no-store' })
    return res.ok ? newerThan(await res.json(), __RUN__) : null
  } catch {
    return null
  }
}

/** Links open in the phone's browser; on the web in a new tab. */
export const externalTarget = () => (Capacitor.isNativePlatform() ? undefined : '_blank')
