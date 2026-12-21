import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { GhConfig } from '../lib/github'

export type Lang = 'hu' | 'en'
export type TextSize = 'sm' | 'md' | 'lg' | 'xl'
export type TrafficSide = 'right' | 'left'
export type BranchView = 'stack' | 'swipe'
export const TEXT_SIZE_PX: Record<TextSize, number> = { sm: 14, md: 16, lg: 18, xl: 20 }

export interface SyncStatus {
  at: number
  ok: boolean
  message: string
}

interface SettingsState {
  lang: Lang
  textSize: TextSize
  /** Line graphs put the downward direction on this side's opposite: right-hand traffic shows ▼ on the left. */
  trafficSide: TrafficSide
  /** How a line's branches show when they don't fit side by side. */
  branchView: BranchView
  /** Prefilled as the city of new city and taxi trips; the trip list leaves it out. */
  defaultCity: string
  github: GhConfig
  autoSync: boolean
  deviceName: string
  lastSync: SyncStatus | null
  setLang: (lang: Lang) => void
  setTextSize: (v: TextSize) => void
  setTrafficSide: (v: TrafficSide) => void
  setBranchView: (v: BranchView) => void
  setDefaultCity: (v: string) => void
  setGithub: (g: Partial<GhConfig>) => void
  setAutoSync: (v: boolean) => void
  setDeviceName: (v: string) => void
  setLastSync: (s: SyncStatus) => void
}

export const useSettings = create<SettingsState>()(
  persist(
    (set) => ({
      lang: 'hu',
      textSize: 'md',
      trafficSide: 'right',
      branchView: 'stack',
      defaultCity: '',
      github: { owner: '', repo: '', branch: '', token: '' },
      autoSync: true,
      deviceName: '',
      lastSync: null,
      setLang: (lang) => set({ lang }),
      setTextSize: (textSize) => set({ textSize }),
      setTrafficSide: (trafficSide) => set({ trafficSide }),
      setBranchView: (branchView) => set({ branchView }),
      setDefaultCity: (defaultCity) => set({ defaultCity }),
      setGithub: (g) => set((s) => ({ github: { ...s.github, ...g } })),
      setAutoSync: (autoSync) => set({ autoSync }),
      setDeviceName: (deviceName) => set({ deviceName }),
      setLastSync: (lastSync) => set({ lastSync }),
    }),
    { name: 'trips-settings' },
  ),
)

export const isConfigured = (g: GhConfig) => !!(g.owner && g.repo && g.token)
