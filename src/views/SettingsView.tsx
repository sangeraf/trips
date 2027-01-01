import { CategoriesView } from './CategoriesView'
import { FieldsView } from './FieldsView'
import { useBackStep } from '../lib/back'
import { useMemo, useRef, useState } from 'react'
import { Autocomplete } from '../components/Autocomplete'
import { useTranslation } from 'react-i18next'
import { Input } from '../components/Input'
import { btnCls, btnGhostCls, Card, Field, inputCls, Section, Segmented } from '../components/ui'
import { mergeIntoLocal } from '../db/repo'
import type { Dataset } from '../db/types'
import { useCountries, useFormat } from '../i18n'
import { syncNow, useSyncState } from '../lib/autosync'
import { exportCsv, exportFlightsCsv, exportJson, parseBackup, saveFile } from '../lib/backup'
import { repoInfo } from '../lib/github'
import { cityOptions } from '../lib/suggest'
import { todayIso } from '../lib/text'
import { APK_URL, externalTarget } from '../lib/update'
import { isConfigured, TEXT_SIZE_PX, useSettings, type BranchView, type Lang, type TextSize, type TrafficSide } from '../store/settings'

export function SettingsView({ ds }: { ds: Dataset }) {
  const { t } = useTranslation()
  const f = useFormat()
  const s = useSettings()
  const running = useSyncState((x) => x.running)
  const [check, setCheck] = useState<{ ok: boolean; text: string } | null>(null)
  const [showToken, setShowToken] = useState(false)
  const [importMsg, setImportMsg] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)
  const [catsOpen, setCatsOpen] = useState(false)
  useBackStep(catsOpen, () => setCatsOpen(false))
  const [fieldsOpen, setFieldsOpen] = useState(false)
  useBackStep(fieldsOpen, () => setFieldsOpen(false))
  const cities = useMemo(() => cityOptions(ds.trips, 'transit'), [ds.trips])
  const countries = useCountries()

  const test = async () => {
    setCheck(null)
    try {
      const info = await repoInfo(s.github)
      if (!info.private) setCheck({ ok: false, text: t('settings.repoPublic') })
      else if (!info.canWrite) setCheck({ ok: false, text: t('settings.noWrite') })
      else setCheck({ ok: true, text: t('settings.connectionOk') })
    } catch (e) {
      setCheck({ ok: false, text: e instanceof Error ? e.message : String(e) })
    }
  }

  const onImport = async (file: File) => {
    try {
      const merged = await mergeIntoLocal(parseBackup(await file.text()))
      setImportMsg(t('settings.imported', { count: merged.trips.filter((x) => !x.deleted).length }))
      if (s.autoSync) void syncNow()
    } catch (e) {
      setImportMsg(e instanceof Error ? e.message : String(e))
    }
  }

  if (catsOpen) return <CategoriesView ds={ds} onBack={() => setCatsOpen(false)} />
  if (fieldsOpen) return <FieldsView ds={ds} onBack={() => setFieldsOpen(false)} />
  return (
    <div className="space-y-6">
      <Section title={t('categories.title')}>
        <button type="button" className={`${btnGhostCls} w-full`} onClick={() => setCatsOpen(true)}>
          {t('categories.title')} →
        </button>
        <button type="button" className={`${btnGhostCls} w-full`} onClick={() => setFieldsOpen(true)}>
          {t('fields.title')} →
        </button>
      </Section>
      <Section title={t('settings.language')}>
        <Segmented<Lang>
          value={s.lang}
          onChange={s.setLang}
          options={[
            { value: 'hu', label: 'Magyar' },
            { value: 'en', label: 'English' },
          ]}
        />
      </Section>

      <Section title={t('settings.textSize')}>
        <Segmented<TextSize>
          value={s.textSize}
          onChange={s.setTextSize}
          options={(Object.keys(TEXT_SIZE_PX) as TextSize[]).map((v) => ({ value: v, label: t(`settings.textSizes.${v}`) }))}
        />
      </Section>

      <Section title={t('settings.trafficSide')}>
        <Segmented<TrafficSide>
          value={s.trafficSide}
          onChange={s.setTrafficSide}
          options={[
            { value: 'right', label: t('settings.trafficSides.right') },
            { value: 'left', label: t('settings.trafficSides.left') },
          ]}
        />
        <p className="text-xs text-slate-500 dark:text-slate-400">{t('settings.trafficSideHint')}</p>
      </Section>

      <Section title={t('settings.branchView')}>
        <Segmented<BranchView>
          value={s.branchView}
          onChange={s.setBranchView}
          options={[
            { value: 'stack', label: t('settings.branchViews.stack') },
            { value: 'swipe', label: t('settings.branchViews.swipe') },
          ]}
        />
        <p className="text-xs text-slate-500 dark:text-slate-400">{t('settings.branchViewHint')}</p>
      </Section>

      <Section title={t('settings.defaultCity')}>
        <Autocomplete value={s.defaultCity} onChange={(v) => s.setDefaultCity(v.trim() ? v : '')} options={cities} autoCapitalize="sentences" />
        <p className="text-xs text-slate-500 dark:text-slate-400">{t('settings.defaultCityHint')}</p>
      </Section>

      <Section title={t('settings.defaultCountry')}>
        <select className={inputCls} value={s.defaultCountry} onChange={(e) => s.setDefaultCountry(e.target.value)}>
          {countries.map((c) => (
            <option key={c.code} value={c.code}>
              {c.name}
            </option>
          ))}
        </select>
        <p className="text-xs text-slate-500 dark:text-slate-400">{t('settings.defaultCountryHint')}</p>
      </Section>

      <Section title={t('settings.sync')}>
        <Card className="space-y-3">
          <p className="text-sm text-slate-600 dark:text-slate-300">{t('settings.syncHelp')}</p>
          <div className="grid grid-cols-2 gap-2">
            <Field label={t('settings.owner')}>
              <Input autoCapitalize="none" value={s.github.owner} onChange={(v) => s.setGithub({ owner: v.trim() })} />
            </Field>
            <Field label={t('settings.repo')}>
              <Input autoCapitalize="none" placeholder="trips-data" value={s.github.repo} onChange={(v) => s.setGithub({ repo: v.trim() })} />
            </Field>
          </div>
          <Field label={t('settings.token')}>
            <div className="flex gap-2">
              <Input
                wrapCls="min-w-0 flex-1"
                type={showToken ? 'text' : 'password'}
                autoCapitalize="none"
                autoComplete="off"
                placeholder="github_pat_…"
                value={s.github.token}
                onChange={(v) => s.setGithub({ token: v.trim() })}
              />
              <button type="button" className={btnGhostCls} onClick={() => setShowToken(!showToken)}>
                {t(showToken ? 'settings.hide' : 'settings.show')}
              </button>
            </div>
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label={t('settings.branch')}>
              <Input autoCapitalize="none" placeholder={t('settings.defaultBranch')} value={s.github.branch} onChange={(v) => s.setGithub({ branch: v.trim() })} />
            </Field>
            <Field label={t('settings.deviceName')}>
              <Input value={s.deviceName} placeholder={t('settings.deviceNameHint')} onChange={s.setDeviceName} />
            </Field>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={s.autoSync} onChange={(e) => s.setAutoSync(e.target.checked)} />
            {t('settings.autoSync')}
          </label>
          <div className="flex flex-wrap gap-2">
            <button className={btnGhostCls} disabled={!isConfigured(s.github)} onClick={test}>
              {t('settings.test')}
            </button>
            <button className={btnCls} disabled={!isConfigured(s.github) || running} onClick={() => void syncNow()}>
              {running ? t('settings.syncing') : t('settings.syncNow')}
            </button>
          </div>
          {check && <p className={`text-sm ${check.ok ? 'text-teal-700' : 'text-red-600'}`}>{check.text}</p>}
          {s.lastSync && (
            <p className={`text-sm ${s.lastSync.ok ? 'text-slate-500' : 'text-red-600'}`}>
              {t('settings.lastSync')}: {f.dateTime(s.lastSync.at)} · {s.lastSync.ok ? t('settings.ok') : t('settings.failed')} ·{' '}
              {s.lastSync.message}
            </p>
          )}
        </Card>
      </Section>

      <Section title={t('settings.backup')}>
        <div className="flex flex-wrap gap-2">
          <button className={btnGhostCls} onClick={() => saveFile(`trips-${todayIso()}.json`, exportJson(ds), 'application/json')}>
            {t('settings.exportJson')}
          </button>
          <button className={btnGhostCls} onClick={() => saveFile(`trips-${todayIso()}.csv`, exportCsv(ds), 'text/csv')}>
            {t('settings.exportCsv')}
          </button>
          <button className={btnGhostCls} onClick={() => saveFile(`flights-${todayIso()}.csv`, exportFlightsCsv(ds), 'text/csv')}>
            {t('settings.exportFlightsCsv')}
          </button>
          <button className={btnGhostCls} onClick={() => fileRef.current?.click()}>
            {t('settings.importJson')}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) void onImport(file)
              e.target.value = ''
            }}
          />
        </div>
        {importMsg && <p className="text-sm text-slate-500">{importMsg}</p>}
      </Section>
      <div className="flex justify-center">
        <a href={APK_URL} target={externalTarget()} rel="noopener noreferrer" className={btnGhostCls}>
          {t('settings.apk')}
        </a>
      </div>
      <p className="text-center text-sm text-slate-500">
        {t('settings.version')} {__VERSION__}
        <span className="block text-xs text-slate-400">
          {t('settings.build')} {__BUILD__}
        </span>
      </p>
    </div>
  )
}
