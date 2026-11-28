import { App as CapApp } from '@capacitor/app'
import { Capacitor } from '@capacitor/core'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { emptyDraft, emptyFlightDraft, flightToDraft, tripToDraft, type FlightDraft, type TripDraft } from './db/repo'
import type { Mode } from './db/types'
import { startAutoSync, useSyncState } from './lib/autosync'
import { todayIso } from './lib/text'
import { useDataset } from './lib/useData'
import { Segmented } from './components/ui'
import { isConfigured, TEXT_SIZE_PX, useSettings } from './store/settings'
import { FlightForm } from './views/FlightForm'
import { FlightsView, type FlightsPage } from './views/FlightsView'
import { PeopleView } from './views/PeopleView'
import { SettingsView } from './views/SettingsView'
import { StatsView } from './views/StatsView'
import { TripForm } from './views/TripForm'
import { TripList } from './views/TripList'
import { VehiclesView } from './views/VehiclesView'

type Tab = 'trips' | 'flights' | 'vehicles' | 'people' | 'settings'
/** Settings opens from the gear in the top bar. */
const TABS: Tab[] = ['trips', 'flights', 'vehicles', 'people']
type TripsPage = 'list' | 'stats'

function SyncDot() {
  const running = useSyncState((s) => s.running)
  const { github, lastSync } = useSettings()
  if (!isConfigured(github)) return null
  const color = running ? 'bg-amber-400 animate-pulse' : !lastSync ? 'bg-slate-400' : lastSync.ok ? 'bg-teal-300' : 'bg-red-400'
  return <span className={`inline-block h-2.5 w-2.5 rounded-full ${color}`} title={lastSync?.message} />
}

export default function App() {
  const { t } = useTranslation()
  const ds = useDataset()
  const [tab, setTab] = useState<Tab>('trips')
  const [draft, setDraft] = useState<TripDraft | null>(null)
  const [flightDraft, setFlightDraft] = useState<FlightDraft | null>(null)
  const [flightsPage, setFlightsPage] = useState<FlightsPage>('list')
  const [tripsPage, setTripsPage] = useState<TripsPage>('list')
  const [chooser, setChooser] = useState(false)
  const [formKey, setFormKey] = useState(0)
  const textSize = useSettings((s) => s.textSize)
  useEffect(() => {
    document.documentElement.style.fontSize = `${TEXT_SIZE_PX[textSize]}px`
  }, [textSize])
  const state = useRef({ tab, draft, chooser, flightDraft, tripsPage, flightsPage })
  useEffect(() => {
    state.current = { tab, draft, chooser, flightDraft, tripsPage, flightsPage }
  }, [tab, draft, chooser, flightDraft, tripsPage, flightsPage])

  useEffect(() => startAutoSync(), [])

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return
    const sub = CapApp.addListener('backButton', () => {
      const s = state.current
      if (s.draft) setDraft(null)
      else if (s.flightDraft) setFlightDraft(null)
      else if (s.tab === 'trips' && s.tripsPage === 'stats') setTripsPage('list')
      else if (s.tab === 'flights' && s.flightsPage === 'stats') setFlightsPage('list')
      else if (s.chooser) setChooser(false)
      else if (s.tab !== 'trips') setTab('trips')
      else void CapApp.exitApp()
    })
    return () => void sub.then((h) => h.remove())
  }, [])

  const openNew = (mode: Mode) => {
    setChooser(false)
    setFormKey((k) => k + 1)
    setDraft(emptyDraft(mode))
    window.scrollTo(0, 0)
  }

  const openFlight = (d: FlightDraft) => {
    setFormKey((k) => k + 1)
    setFlightDraft(d)
    window.scrollTo(0, 0)
  }
  const editing = !!draft || !!flightDraft
  const title = draft
    ? t(draft.id ? 'app.editTrip' : 'app.newTrip')
    : flightDraft
      ? t(flightDraft.id ? 'app.editFlight' : 'app.newFlightTitle')
      : t(`nav.${tab}`)

  return (
    <div className="mx-auto min-h-screen max-w-2xl">
      <header className="sticky top-0 z-20 flex items-center justify-between bg-teal-700 px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))] text-white shadow">
        <span className="text-lg font-semibold">{title}</span>
        <div className="flex items-center gap-3">
          <SyncDot />
          {!editing && (
            <button
              aria-label={t('nav.settings')}
              title={t('nav.settings')}
              className={`-m-2 rounded-full p-2 ${tab === 'settings' ? 'bg-white/20' : 'active:bg-white/20'}`}
              onClick={() => {
                setTab('settings')
                setChooser(false)
              }}
            >
              <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="3" />
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
              </svg>
            </button>
          )}
        </div>
      </header>

      <main className="p-4 pb-28">
        {!ds ? null : draft ? (
          <TripForm
            key={formKey}
            initial={draft}
            ds={ds}
            onClose={() => setDraft(null)}
            onCopy={(d) => {
              setFormKey((k) => k + 1)
              setDraft({ ...d, id: undefined, createdAt: undefined, date: todayIso() })
              window.scrollTo(0, 0)
            }}
          />
        ) : flightDraft ? (
          <FlightForm
            key={formKey}
            initial={flightDraft}
            ds={ds}
            onClose={() => setFlightDraft(null)}
            onCopy={(d) => openFlight({ ...d, id: undefined, createdAt: undefined, date: todayIso() })}
          />
        ) : tab === 'flights' ? (
          <FlightsView
            ds={ds}
            page={flightsPage}
            onPage={setFlightsPage}
            onOpen={(f) => openFlight(flightToDraft(f, ds))}
            onNew={() => openFlight(emptyFlightDraft())}
          />
        ) : tab === 'trips' ? (
          <div className="space-y-4">
            <Segmented
              value={tripsPage}
              onChange={setTripsPage}
              options={[
                { value: 'list' as const, label: t('nav.trips') },
                { value: 'stats' as const, label: t('nav.stats') },
              ]}
            />
            {tripsPage === 'list' ? (
              <TripList
                ds={ds}
                onOpen={(tr) => {
                  setFormKey((k) => k + 1)
                  setDraft(tripToDraft(tr, ds))
                  window.scrollTo(0, 0)
                }}
              />
            ) : (
              <StatsView ds={ds} />
            )}
          </div>
        ) : tab === 'vehicles' ? (
          <VehiclesView ds={ds} />
        ) : tab === 'people' ? (
          <PeopleView ds={ds} />
        ) : (
          <SettingsView ds={ds} />
        )}
      </main>

      {!editing && tab === 'trips' && tripsPage === 'list' && (
        <div className="fixed bottom-20 right-4 z-30 flex flex-col items-end gap-2 pb-[env(safe-area-inset-bottom)] sm:right-[max(1rem,calc(50%-20rem))]">
          {chooser && (
            <>
              <button className="rounded-full bg-white px-4 py-2 font-medium text-teal-800 shadow-lg dark:bg-slate-700 dark:text-white" onClick={() => openNew('city')}>
                {t('app.newCity')}
              </button>
              <button className="rounded-full bg-white px-4 py-2 font-medium text-teal-800 shadow-lg dark:bg-slate-700 dark:text-white" onClick={() => openNew('car')}>
                {t('app.newCar')}
              </button>
              <button className="rounded-full bg-white px-4 py-2 font-medium text-teal-800 shadow-lg dark:bg-slate-700 dark:text-white" onClick={() => openNew('long')}>
                {t('app.newLong')}
              </button>
            </>
          )}
          <button
            aria-label={t('app.newTrip')}
            className={`h-14 w-14 rounded-full bg-teal-700 text-3xl text-white shadow-lg transition-transform active:bg-teal-800 ${chooser ? 'rotate-45' : ''}`}
            onClick={() => setChooser(!chooser)}
          >
            +
          </button>
        </div>
      )}

      {!editing && (
        <nav className="fixed inset-x-0 bottom-0 z-20 border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] dark:border-slate-700 dark:bg-slate-800">
          <div className="mx-auto flex max-w-2xl">
            {TABS.map((x) => (
              <button
                key={x}
                onClick={() => {
                  setTab(x)
                  setChooser(false)
                }}
                className={`min-w-0 flex-1 px-0.5 py-3 text-xs font-medium leading-tight [hyphens:auto] ${tab === x ? 'text-teal-700 dark:text-teal-400' : 'text-slate-500'}`}
              >
                {t(`nav.${x}`)}
              </button>
            ))}
          </div>
        </nav>
      )}
    </div>
  )
}
