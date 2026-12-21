import { ArrowUpRight } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useBlocker, useLocation, useNavigate } from 'react-router'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { AdminPage, DataPanel } from '@/components/admin'
import { Button } from '@/components/ui/button'
import { PageHeader } from '@/components/ui/page-header'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Switch } from '@/components/ui/switch'
import { ApiError } from '@/lib/auth'
import { metadataDefaults, musicPlatformSettings, providerNames, type MetadataSettings, type MusicProvider } from './api'
import { providerIcons } from './icons'
import { TextInput, WorkbenchForm } from '@/components/workbench/fields'
import './music-platforms.css'

const platforms = Object.keys(providerNames) as MusicProvider[]
type Draft = Omit<MetadataSettings, 'minIntervalSeconds' | 'maxIntervalSeconds'> & {
  thresholdPercent?: string
  minIntervalSeconds: string
  maxIntervalSeconds: string
}
type Confirmation = 'RUNNING' | 'UNKNOWN'
const errorClass = 'text-xs text-destructive'
const returnFallback = '/library/songs/metadata'

function safeReturnPath(values: string[]) {
  const [value] = values
  if (values.length !== 1 || !value?.startsWith('/') || value.startsWith('//') || /[\\\u0000-\u001f\u007f]/.test(value)) return undefined
  const target = new URL(value, window.location.origin)
  if (target.origin !== window.location.origin || !/^\/(library|system\/tasks)(\/|$)/.test(target.pathname)) return undefined
  return target.pathname + target.search + target.hash
}

function toDraft(config: MetadataSettings): Draft {
  return {
    enabled: config.enabled, providers: [...config.providers], autoApply: config.autoApply,
    threshold: config.threshold,
    minIntervalSeconds: String(config.minIntervalSeconds ?? metadataDefaults.minIntervalSeconds),
    maxIntervalSeconds: String(config.maxIntervalSeconds ?? metadataDefaults.maxIntervalSeconds),
  }
}
function readNumber(value: string) {
  return value.trim() ? Number(value) : NaN
}
function displayPercent(threshold: number) {
  return String(Number(`${threshold}e2`))
}
function toSettings(draft: Draft) {
  const { threshold, thresholdPercent, minIntervalSeconds, maxIntervalSeconds, ...settings } = draft
  return {
    ...settings,
    threshold: thresholdPercent === undefined ? threshold : Number(`${readNumber(thresholdPercent)}e-2`),
    minIntervalSeconds: readNumber(minIntervalSeconds),
    maxIntervalSeconds: readNumber(maxIntervalSeconds),
  }
}
function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback
}

export function MusicPlatformsView() {
  const { search } = useLocation()
  const navigate = useNavigate()
  const [draft, setDraft] = useState<Draft>()
  const [savedConfig, setSavedConfig] = useState<MetadataSettings>()
  const [baseline, setBaseline] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [confirmation, setConfirmation] = useState<Confirmation>()
  const runningRequest = useRef<AbortController>(null)
  const answerSave = useRef<((confirmed: boolean) => void) | null>(null)
  const saveButton = useRef<HTMLButtonElement>(null)
  const returnButton = useRef<HTMLButtonElement>(null)
  const returnOpener = useRef<HTMLElement | null>(null)
  const restoreSaveFocus = useRef(false)
  const returnPaths = new URLSearchParams(search).getAll('returnTo')
  const returnTo = safeReturnPath(returnPaths) ?? returnFallback
  const settings = draft && toSettings(draft)
  const dirty = !!settings && JSON.stringify(settings) !== baseline
  const threshold = settings?.threshold ?? NaN
  const minIntervalSeconds = settings?.minIntervalSeconds ?? NaN
  const maxIntervalSeconds = settings?.maxIntervalSeconds ?? NaN
  const invalidProviders = !!draft?.enabled && !draft.providers.length
  const invalidThreshold = !Number.isFinite(threshold) || threshold < .8 || threshold > 1
  const invalidInterval = !Number.isInteger(minIntervalSeconds) || !Number.isInteger(maxIntervalSeconds) || minIntervalSeconds < 0 || maxIntervalSeconds > 300 || minIntervalSeconds > maxIntervalSeconds
  const invalid = invalidProviders || invalidThreshold || invalidInterval
  const allEnabled = !!draft?.enabled && draft.providers.length === platforms.length
  const blocker = useBlocker(({ currentLocation, nextLocation }) => (dirty || busy) && currentLocation.pathname !== nextLocation.pathname)

  useEffect(() => {
    if (blocker.state === 'blocked' && busy) {
      setNotice('正在保存设置，请稍候')
      blocker.reset()
    }
  }, [blocker, busy])
  useEffect(() => {
    if (!dirty && !busy) return
    const beforeUnload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', beforeUnload)
    return () => window.removeEventListener('beforeunload', beforeUnload)
  }, [dirty, busy])
  useEffect(() => () => {
    runningRequest.current?.abort()
    answerSave.current?.(false)
    answerSave.current = null
  }, [])
  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError('')
    void musicPlatformSettings.get(controller.signal).then(settings => {
      if (!controller.signal.aborted) applySaved(settings)
    }).catch(error => {
      if (!controller.signal.aborted) setError(errorMessage(error, '音乐平台读取失败，请重试。'))
    }).finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [attempt])

  function applySaved(settings: MetadataSettings) {
    const value = toDraft(settings)
    setSavedConfig(settings)
    setDraft(value)
    setBaseline(JSON.stringify(toSettings(value)))
  }
  function change(patch: Partial<Draft>) {
    setDraft(current => current && ({ ...current, ...patch }))
    setNotice('')
  }
  function resetDraft() {
    if (!savedConfig) return
    setDraft(toDraft(savedConfig))
    setError('')
    setNotice('')
  }
  function finishConfirmation(confirmed: boolean) {
    const resolve = answerSave.current
    if (!resolve) return
    answerSave.current = null
    restoreSaveFocus.current = !confirmed
    setConfirmation(undefined)
    resolve(confirmed)
  }
  function restoreFocus(event: Event, target: HTMLElement | null) {
    if (!target?.isConnected) return
    event.preventDefault()
    target.focus({ preventScroll: true })
  }
  async function save() {
    if (!settings || !dirty || invalid || runningRequest.current || loading) return
    const controller = new AbortController()
    const { signal } = controller
    runningRequest.current = controller
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const status = await musicPlatformSettings.hasRunningBatch(signal).then(running => running ? 'RUNNING' : undefined, () => 'UNKNOWN')
      if (signal.aborted) return
      if (status === 'RUNNING' || status === 'UNKNOWN') {
        const confirmed = await new Promise<boolean>(resolve => {
          answerSave.current = resolve
          setConfirmation(status)
        })
        if (!confirmed || signal.aborted) return
      }
      const saved = await musicPlatformSettings.save(settings, signal).catch(async failure => {
        if (signal.aborted || (failure instanceof ApiError && failure.status < 500)) throw failure
        const persisted = await musicPlatformSettings.get(signal).catch(() => undefined)
        if (!persisted || JSON.stringify(toSettings(toDraft(persisted))) !== JSON.stringify(settings)) throw failure
        return persisted
      })
      if (signal.aborted) return
      applySaved(saved)
      setNotice('音乐平台设置已保存')
    } catch (error) {
      if (!signal.aborted) setError(errorMessage(error, '保存失败，修改已保留，可重试。'))
    } finally {
      runningRequest.current = null
      if (!signal.aborted) {
        setBusy(false)
        setNotice(current => current === '正在保存设置，请稍候' ? '' : current)
      }
    }
  }

  return (
    <AdminPage width="narrow" className="sv-platforms-page">
      <PageHeader
        title="音乐平台刮削源"
        description="选择用于检索歌曲信息、歌词与封面的外部平台，并控制批量匹配的自动写入与请求频率。"
        actions={
          <Button ref={returnButton} type="button" variant="outline" size="sm" disabled={busy} onClick={() => void navigate(returnTo)}>
            {returnPaths.length ? '返回原页面' : '查看歌曲信息'}
            <ArrowUpRight className="size-3.5 text-muted-foreground" aria-hidden="true" />
          </Button>
        }
      />

      {loading && <DataPanel loading loadingVariant="form" loadingCount={5} loadingLabel="正在读取音乐平台设置" />}
      {!draft && error && <Alert variant="destructive"><AlertTitle>{error}</AlertTitle><AlertDescription><Button type="button" variant="outline" size="sm" onClick={() => setAttempt(value => value + 1)}>重新读取</Button></AlertDescription></Alert>}

      {draft && (
        <WorkbenchForm className="grid min-w-0 gap-4" aria-label="音乐平台设置" aria-busy={busy} onSubmit={event => { event.preventDefault(); void save() }}>
          <fieldset className="grid min-w-0 gap-4" disabled={busy || loading}>
            <section className="sv-platforms-card" aria-labelledby="platform-query-title">
              <div className="sv-platforms-card-head">
                <div className="sv-platforms-card-title">
                  <h2 id="platform-query-title">
                    <label htmlFor="platform-query">平台查询</label>
                    <span className="sv-platforms-count">{draft.enabled ? `${draft.providers.length} / ${platforms.length}` : '已停用'}</span>
                  </h2>
                  <p>关闭后将暂停从外部音乐平台检索候选资料，不影响已保存的曲库信息。</p>
                </div>
                <div className="sv-platforms-head-controls">
                  {!allEnabled && (
                    <Button type="button" variant="ghost" size="sm" className="sv-platforms-enable-all"
                      onClick={() => change({ enabled: true, providers: [...platforms] })}>
                      启用全部
                    </Button>
                  )}
                  <Switch id="platform-query" name="enabled" checked={draft.enabled} onChange={event => change({ enabled: event.target.checked })} />
                </div>
              </div>

              <div className="sv-platforms-grid-wrap" data-inactive={!draft.enabled || undefined}>
                <div className="sv-platforms-grid" role="group" aria-label="查询平台" aria-describedby={invalidProviders ? 'platform-provider-error' : undefined}>
                  {platforms.map(provider => (
                    <label className="sv-platform-item" key={provider}>
                      <img src={providerIcons[provider]} width={20} height={20} alt="" className="sv-platform-icon" />
                      <span className="sv-platform-name">{providerNames[provider]}</span>
                      <input className="size-4 shrink-0" type="checkbox" name="providers" value={provider}
                        checked={draft.providers.includes(provider)}
                        onChange={event => change({ providers: event.target.checked ? [...draft.providers, provider] : draft.providers.filter(value => value !== provider) })} />
                    </label>
                  ))}
                </div>
                {invalidProviders && <p id="platform-provider-error" className={errorClass} role="alert">请至少选择一个平台，或关闭平台查询。</p>}
              </div>
            </section>

            <section className="sv-platforms-card" aria-labelledby="platform-batch-title">
              <div className="sv-platforms-card-head">
                <div className="sv-platforms-card-title">
                  <h2 id="platform-batch-title">批量匹配策略</h2>
                  <p>控制批量检索时的自动确认规则与平台请求节流间隔。</p>
                </div>
              </div>

              <div className="sv-platforms-rows">
                <div className="sv-platform-setting-row">
                  <div className="sv-platform-setting-copy">
                    <label htmlFor="platform-auto-apply">自动应用高相似度候选</label>
                    <p>开启后，相似度达到下方阈值的候选结果会自动写入，无需逐首人工核对。</p>
                  </div>
                  <Switch id="platform-auto-apply" name="autoApply" checked={draft.autoApply} onChange={event => change({ autoApply: event.target.checked })} />
                </div>

                <div className="sv-platform-setting-row" data-muted={!draft.autoApply || undefined}>
                  <div className="sv-platform-setting-copy">
                    <label htmlFor="platform-threshold">匹配阈值<span className="sr-only">（百分比）</span></label>
                    <p>仅接受相似度在 80%–100% 之间的候选结果；数值越高越保守。</p>
                  </div>
                  <div className="sv-platform-unit-group">
                    <div className="sv-platform-unit-input" data-invalid={invalidThreshold || undefined}>
                      <TextInput id="platform-threshold" name="threshold" data-variant="borderless" type="number" min={80} max={100} step="any" required inputMode="decimal"
                        aria-invalid={invalidThreshold} aria-describedby={invalidThreshold ? 'platform-threshold-error' : undefined}
                        value={draft.thresholdPercent ?? displayPercent(draft.threshold)}
                        onChange={event => change({ thresholdPercent: event.target.value })} />
                      <span aria-hidden="true">%</span>
                    </div>
                  </div>
                  {invalidThreshold && <p id="platform-threshold-error" className={errorClass + ' w-full'} role="alert">阈值需要在 80%～100% 之间。</p>}
                </div>

                <div className="sv-platform-setting-row" role="group" aria-labelledby="platform-interval-label">
                  <div className="sv-platform-setting-copy">
                    <strong id="platform-interval-label">每首歌后等待</strong>
                    <p>在连续检索时随机暂停指定秒数（0–300 秒），降低外部接口限流风险。</p>
                  </div>
                  <div className="sv-platform-unit-group">
                    <div className="sv-platform-unit-input" data-invalid={invalidInterval || undefined}>
                      <TextInput name="minIntervalSeconds" data-variant="borderless" aria-label="最短请求间隔（秒）" type="number" inputMode="numeric" min={0} max={300} step={1} required
                        aria-invalid={invalidInterval} aria-describedby={invalidInterval ? 'platform-interval-error' : undefined}
                        value={draft.minIntervalSeconds}
                        onChange={event => change({ minIntervalSeconds: event.target.value })} />
                    </div>
                    <span className="sv-platform-range-sep" aria-hidden="true">至</span>
                    <div className="sv-platform-unit-input" data-invalid={invalidInterval || undefined}>
                      <TextInput name="maxIntervalSeconds" data-variant="borderless" aria-label="最长请求间隔（秒）" type="number" inputMode="numeric" min={0} max={300} step={1} required
                        aria-invalid={invalidInterval} aria-describedby={invalidInterval ? 'platform-interval-error' : undefined}
                        value={draft.maxIntervalSeconds}
                        onChange={event => change({ maxIntervalSeconds: event.target.value })} />
                      <span aria-hidden="true">秒</span>
                    </div>
                  </div>
                  {invalidInterval && <p id="platform-interval-error" className={errorClass + ' w-full'} role="alert">请求间隔需要在 0～300 秒之间，最大值不能小于最小值。</p>}
                </div>
              </div>
            </section>
          </fieldset>

          <footer className="sv-platforms-footer">
            {error ? (
              <p className={errorClass} role="alert">{error}</p>
            ) : notice ? (
              <p role="status" className="sv-platforms-footer-status">{notice}</p>
            ) : (
              <span className="sv-platforms-footer-status" data-dirty={dirty || undefined}>
                {dirty ? '有未保存的更改' : '当前配置已生效'}
              </span>
            )}
            <div className="sv-platforms-footer-actions">
              {dirty && <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={resetDraft}>还原修改</Button>}
              <Button ref={saveButton} type="submit" size="sm" disabled={busy || loading || !dirty || invalid}>{busy ? '正在保存…' : '保存设置'}</Button>
            </div>
          </footer>
        </WorkbenchForm>
      )}

      <Dialog open={!!confirmation} onOpenChange={open => { if (!open) finishConfirmation(false) }}>
        <DialogContent onCloseAutoFocus={event => {
          if (restoreSaveFocus.current) restoreFocus(event, saveButton.current)
          restoreSaveFocus.current = false
        }}
          header={<DialogHeader>
            <DialogTitle>{confirmation === 'RUNNING' ? '保存并暂停批次' : '确认保存设置'}</DialogTitle>
            <DialogDescription>{confirmation === 'RUNNING' ? '保存会暂停当前匹配批次。已写入的结果会保留，可在歌曲信息页继续。'
              : '暂时无法读取匹配任务状态。保存会暂停正在运行的匹配批次，可在歌曲信息页继续。'}</DialogDescription>
          </DialogHeader>}
          footer={<>
            <Button type="button" variant="outline" onClick={() => finishConfirmation(false)}>继续编辑</Button>
            <Button type="button" onClick={() => finishConfirmation(true)}>{confirmation === 'RUNNING' ? '保存并暂停' : '保存设置'}</Button>
          </>}>
        </DialogContent>
      </Dialog>

      <Dialog open={blocker.state === 'blocked' && !busy} onOpenChange={open => { if (!open && blocker.state === 'blocked') blocker.reset() }}>
        <DialogContent onOpenAutoFocus={() => {
          const focused = document.activeElement
          returnOpener.current = focused instanceof HTMLElement && focused !== document.body ? focused : returnButton.current
        }} onCloseAutoFocus={event => {
          restoreFocus(event, returnOpener.current)
          returnOpener.current = null
        }}
          header={<DialogHeader><DialogTitle>有未保存的设置</DialogTitle><DialogDescription>离开会放弃尚未保存的音乐平台设置。</DialogDescription></DialogHeader>}
          footer={<>
            <Button type="button" variant="outline" onClick={() => blocker.state === 'blocked' && blocker.reset()}>继续编辑</Button>
            <Button type="button" variant="destructive-outline" onClick={() => {
              returnOpener.current = null
              if (blocker.state === 'blocked') blocker.proceed()
            }}>放弃修改</Button>
          </>}>
        </DialogContent>
      </Dialog>
    </AdminPage>
  )
}
