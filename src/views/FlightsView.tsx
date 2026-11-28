import { useTranslation } from 'react-i18next'
import { Segmented } from '../components/ui'
import type { Dataset, Flight } from '../db/types'
import { FlightList } from './FlightList'
import { FlightStats } from './FlightStats'

export type FlightsPage = 'list' | 'stats'

/** Flights have their own list and statistics, separate from trips. */
export function FlightsView({
  ds,
  page,
  onPage,
  onOpen,
  onNew,
}: {
  ds: Dataset
  page: FlightsPage
  onPage: (p: FlightsPage) => void
  onOpen: (f: Flight) => void
  onNew: () => void
}) {
  const { t } = useTranslation()
  return (
    <div className="space-y-4">
      <Segmented
        value={page}
        onChange={onPage}
        options={[
          { value: 'list' as const, label: t('flight.list') },
          { value: 'stats' as const, label: t('flight.stats') },
        ]}
      />
      {page === 'list' ? <FlightList ds={ds} onOpen={onOpen} /> : <FlightStats ds={ds} onOpen={onOpen} />}
      {page === 'list' && (
        <div className="fixed bottom-20 right-4 z-30 pb-[env(safe-area-inset-bottom)] sm:right-[max(1rem,calc(50%-20rem))]">
          <button
            aria-label={t('app.newFlightTitle')}
            className="h-14 w-14 rounded-full bg-teal-700 text-3xl text-white shadow-lg active:bg-teal-800"
            onClick={onNew}
          >
            +
          </button>
        </div>
      )}
    </div>
  )
}
