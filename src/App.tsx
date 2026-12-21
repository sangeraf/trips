import { App as CapApp } from '@capacitor/app'
import { Capacitor } from '@capacitor/core'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { emptyDraft, emptyFlightDraft, flightToDraft, tripToDraft, type FlightDraft, type TripDraft } from './db/repo'
import type { Mode } from './db/types'
import { startAutoSync, useSyncState } from './lib/autosync'
import { goBack, pushBack, useBackStep } from './lib/back'
import { todayIso } from './lib/text'
import { APK_URL, checkApkUpdate, externalTarget } from './lib/update'
import { btnCls, btnGhostCls } from './components/ui'
import { useDataset } from './lib/useData'
import { useViewMemory } from './lib/useViewMemory'
import { isConfigured, TEXT_SIZE_PX, useSettings } from './store/settings'
import { FlightForm } from './views/FlightForm'
import { FlightList } from './views/FlightList'
import { FlightStats } from './views/FlightStats'
import { LinesView } from './views/LinesView'
import { PeopleView } from './views/PeopleView'
import { PlacesView } from './views/PlacesView'
import { SettingsView } from './views/SettingsView'
import { StatsView } from './views/StatsView'
import { TripForm } from './views/TripForm'
import { TripList } from './views/TripList'
import { VehiclesView } from './views/VehiclesView'

type Tab = 'trips' | 'cars' | 'flights' | 'vehicles' | 'people' | 'places' | 'settings'
/** My places and settings open from the top bar. */
const TABS: Tab[] = ['trips', 'cars', 'flights', 'vehicles', 'people']
type Page = 'list' | 'stats'
type TripsPage = 'list' | 'lines' | 'stats'
type View = `trips:${TripsPage}` | `cars:${Page}` | `flights:${Page}` | 'vehicles' | 'people' | 'places' | 'settings'
/** Car trips have their own tab and statistics, like flights. */
const TRIP_MODES: Mode[] = ['city', 'long']
const CAR_MODES: Mode[] = ['car']

/** Compact page switch that lives in the sticky top bar. */
function HeaderSwitch<P extends string>({ value, onChange, options }: { value: P; onChange: (p: P) => void; options: [P, string][] }) {
  const pad = options.length > 2 ? 'px-2.5' : 'px-3'
  return (
    <div className="flex min-w-0 rounded-full bg-black/20 p-0.5 text-sm font-medium" role="group">
      {options.map(([p, label]) => (
        <button
          key={p}
          type="button"
          aria-pressed={value === p}
          onClick={() => onChange(p)}
          className={`min-w-0 truncate rounded-full ${pad} py-0.5 ${value === p ? 'bg-white text-teal-800' : 'text-white/90 active:bg-white/20'}`}
        >
          {label}
        </button>
      ))}
    </div>
  )
}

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
  const [flightsPage, setFlightsPage] = useState<Page>('list')
  const [tripsPage, setTripsPage] = useState<TripsPage>('list')
  const [carsPage, setCarsPage] = useState<Page>('list')
  const [chooser, setChooser] = useState(false)
  const [formKey, setFormKey] = useState(0)
  const textSize = useSettings((s) => s.textSize)
  useEffect(() => {
    document.documentElement.style.fontSize = `${TEXT_SIZE_PX[textSize]}px`
  }, [textSize])
  const place = useRef({ tab, tripsPage, carsPage, flightsPage })
  useEffect(() => {
    place.current = { tab, tripsPage, carsPage, flightsPage }
  }, [tab, tripsPage, carsPage, flightsPage])
  /** Switches page and remembers the previous one for the back button. */
  const go = (to: Partial<typeof place.current>) => {
    const from = place.current
    const next = { ...from, ...to }
    if (next.tab === from.tab && next.tripsPage === from.tripsPage && next.carsPage === from.carsPage && next.flightsPage === from.flightsPage) return
    const apply = (p: typeof from) => {
      setTab(p.tab)
      setTripsPage(p.tripsPage)
      setCarsPage(p.carsPage)
      setFlightsPage(p.flightsPage)
    }
    apply(next)
    pushBack(() => apply(from))
  }
  useBackStep(!!draft, () => setDraft(null))
  useBackStep(!!flightDraft, () => setFlightDraft(null))
  useBackStep(chooser, () => setChooser(false))

  useEffect(() => startAutoSync(), [])
  const [update, setUpdate] = useState<string | null>(null)
  useEffect(() => void checkApkUpdate().then(setUpdate), [])
  useBackStep(!!update, () => setUpdate(null))

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return
    const sub = CapApp.addListener('backButton', () => {
      if (goBack()) return
      if (place.current.tab !== 'trips' || place.current.tripsPage !== 'list') {
        setTab('trips')
        setTripsPage('list')
      } else void CapApp.exitApp()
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
  const view: View | null = editing
    ? null
    : tab === 'trips'
      ? `trips:${tripsPage}`
      : tab === 'cars'
        ? `cars:${carsPage}`
        : tab === 'flights'
          ? `flights:${flightsPage}`
          : tab
  const views = useViewMemory(view)
  const pane = (v: View, node: () => ReactNode) =>
    ds &&
    views.has(v) && (
      <div key={views.key(v)} hidden={v !== view}>
        {node()}
      </div>
    )
  const openTrip = (tr: Parameters<typeof tripToDraft>[0]) => {
    if (!ds) return
    setFormKey((k) => k + 1)
    setDraft(tripToDraft(tr, ds))
    window.scrollTo(0, 0)
  }

  return (
    <div className="mx-auto min-h-screen max-w-2xl">
      <header className="sticky top-0 z-20 flex items-center justify-between bg-teal-700 px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))] text-white shadow">
        {!editing && tab === 'trips' ? (
          <HeaderSwitch
            value={tripsPage} onChange={(p) => go({ tripsPage: p })} options={[
              ['list', t('nav.trips')],
              ['lines', t('nav.lines')],
              ['stats', t('nav.stats')],
            ]}
          />
        ) : !editing && tab === 'cars' ? (
          <HeaderSwitch
            value={carsPage}
            onChange={(p) => go({ carsPage: p })}
            options={[
              ['list', t('car.list')],
              ['stats', t('nav.stats')],
            ]}
          />
        ) : !editing && tab === 'flights' ? (
          <HeaderSwitch
            value={flightsPage}
            onChange={(p) => go({ flightsPage: p })}
            options={[
              ['list', t('flight.list')],
              ['stats', t('flight.stats')],
            ]}
          />
        ) : (
          <span className="text-lg font-semibold">{title}</span>
        )}
        <div className="flex items-center gap-3">
          <SyncDot />
          {!editing && (
            <button
              aria-label={t('nav.places')}
              title={t('nav.places')}
              className={`-m-2 rounded-full p-2 ${tab === 'places' ? 'bg-white/20' : 'active:bg-white/20'}`}
              onClick={() => {
                go({ tab: 'places' })
                setChooser(false)
              }}
            >
              <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" />
                <circle cx="12" cy="10" r="3" />
              </svg>
            </button>
          )}
          {!editing && (
            <button
              aria-label={t('nav.settings')}
              title={t('nav.settings')}
              className={`-m-2 rounded-full p-2 ${tab === 'settings' ? 'bg-white/20' : 'active:bg-white/20'}`}
              onClick={() => {
                go({ tab: 'settings' })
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
        {ds && draft && (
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
        )}
        {ds && !draft && flightDraft && (
          <FlightForm
            key={formKey}
            initial={flightDraft}
            ds={ds}
            onClose={() => setFlightDraft(null)}
            onCopy={(d) => openFlight({ ...d, id: undefined, createdAt: undefined, date: todayIso() })}
          />
        )}
        {pane('trips:list', () => <TripList ds={ds!} modes={TRIP_MODES} onOpen={openTrip} />)}
        {pane('trips:lines', () => <LinesView ds={ds!} onOpenTrip={openTrip} />)}
        {pane('trips:stats', () => <StatsView ds={ds!} modes={TRIP_MODES} />)}
        {pane('cars:list', () => <TripList ds={ds!} modes={CAR_MODES} onOpen={openTrip} />)}
        {pane('cars:stats', () => <StatsView ds={ds!} modes={CAR_MODES} />)}
        {pane('flights:list', () => <FlightList ds={ds!} onOpen={(f) => openFlight(flightToDraft(f, ds!))} />)}
        {pane('flights:stats', () => <FlightStats ds={ds!} onOpen={(f) => openFlight(flightToDraft(f, ds!))} />)}
        {pane('vehicles', () => <VehiclesView ds={ds!} onOpenTrip={openTrip} onOpenFlight={(f) => openFlight(flightToDraft(f, ds!))} />)}
        {pane('people', () => <PeopleView ds={ds!} />)}
        {pane('places', () => <PlacesView ds={ds!} />)}
        {pane('settings', () => <SettingsView ds={ds!} />)}
      </main>

      {view === 'cars:list' && (
        <div className="fixed bottom-20 right-4 z-30 pb-[env(safe-area-inset-bottom)] sm:right-[max(1rem,calc(50%-20rem))]">
          <button
            aria-label={t('app.newTrip')}
            className="h-14 w-14 rounded-full bg-teal-700 text-3xl text-white shadow-lg active:bg-teal-800"
            onClick={() => openNew('car')}
          >
            +
          </button>
        </div>
      )}

      {view === 'flights:list' && (
        <div className="fixed bottom-20 right-4 z-30 pb-[env(safe-area-inset-bottom)] sm:right-[max(1rem,calc(50%-20rem))]">
          <button
            aria-label={t('app.newFlightTitle')}
            className="h-14 w-14 rounded-full bg-teal-700 text-3xl text-white shadow-lg active:bg-teal-800"
            onClick={() => openFlight(emptyFlightDraft())}
          >
            +
          </button>
        </div>
      )}

      {view === 'trips:list' && (
        <div className="fixed bottom-20 right-4 z-30 flex flex-col items-end gap-2 pb-[env(safe-area-inset-bottom)] sm:right-[max(1rem,calc(50%-20rem))]">
          {chooser && (
            <>
              <button className="rounded-full bg-white px-4 py-2 font-medium text-teal-800 shadow-lg dark:bg-slate-700 dark:text-white" onClick={() => openNew('city')}>
                {t('app.newCity')}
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
                  go({ tab: x })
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

      {update && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-labelledby="update-title">
          <div className="w-full max-w-sm space-y-3 rounded-2xl bg-white p-5 shadow-xl dark:bg-slate-800">
            <h2 id="update-title" className="text-lg font-semibold">
              {t('update.title')}
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-300">{t('update.text', { version: update, current: __VERSION__ })}</p>
            <div className="flex justify-end gap-2">
              <button type="button" className={btnGhostCls} onClick={() => setUpdate(null)}>
                {t('update.later')}
              </button>
              <a href={APK_URL} target={externalTarget()} rel="noopener noreferrer" className={btnCls} onClick={() => setUpdate(null)}>
                {t('update.download')}
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
