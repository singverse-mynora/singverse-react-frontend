import { Check as CheckIcon, ChevronDown, Cloud, Eye, EyeOff, FolderOpen, HardDrive, PackageOpen, ScanSearch, WandSparkles } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Switch } from '@/components/ui/switch'
import { authRequest } from '@/lib/auth'
import { useAdminNavigationBlocker } from '../../navigation-blocker'
import { uploadPackage } from '../background-tasks/package-uploads'
import { validateSharePackage } from '../background-tasks/share-imports'
import { FilenameParserView, FilenameProfilesView } from '../filename-parser'
import { readPreferredFilenameProfile } from '../filename-parser/profile-preference'
import type { ParserWorkspace } from '../filename-parser/types'
import type { WorkbenchHandle } from '../filename-parser/workbench-dialog'
import { media } from './api'
import { LocalFolderPicker } from './local-folder-picker'
import type { MediaSource, SourceType } from './types'
import { displayWebDavLocation } from './webdav-location'
import { TextInput, WorkbenchForm } from '@/components/workbench/fields'
import './source-editor.css'

interface Draft {
  type: SourceType
  name: string
  location: string
  username: string
  password: string
  clearPassword: boolean
  scanEnabled: boolean
  scanCron: string
  importMode: boolean
  previewImport: boolean
  file?: File
  useForLxDownloads: boolean
  autoExtractEmbedded: boolean
  parserProfileId: string
}

export interface SourceEditorOptions { type: SourceType; item?: MediaSource; forImport?: boolean; forDownloads?: boolean; recognition?: boolean; opener?: HTMLButtonElement }
export interface ConfirmCopy { title: string; text: string; accept: string; cancel?: string }
export type Confirm = (options: ConfirmCopy) => Promise<boolean>

const field = 'sv-field w-full disabled:opacity-65'
const steps = ['连接媒体来源', '扫描与识别', '确认添加']

function initialDraft({ item, type, forImport, forDownloads }: SourceEditorOptions, defaultProfile: string): Draft {
  return {
    type, name: item?.name ?? '', location: item?.location ?? '', username: item?.username ?? '', password: '', clearPassword: false,
    scanEnabled: item?.scanEnabled ?? false, scanCron: item?.scanCron ?? '0 3 * * *', parserProfileId: item?.parserProfileId ?? defaultProfile,
    useForLxDownloads: item?.useForLxDownloads ?? !!forDownloads, importMode: !!forImport, previewImport: false, autoExtractEmbedded: false,
  }
}
function nameFor(draft: Draft) {
  return draft.name.trim() || (draft.type === 'LOCAL' ? draft.location.split(/[\\/]/).filter(Boolean).pop() || '本地歌曲' : 'WebDAV 歌曲').slice(0, 100)
}
function summaryLocation(draft: Draft) {
  if (draft.type === 'LOCAL') return draft.location
  try {
    const url = new URL(draft.location)
    url.username = ''; url.password = ''; url.search = ''; url.hash = ''
    return displayWebDavLocation(url.toString())
  } catch { return '请返回检查 WebDAV 目录地址' }
}

function Field({ label, optional, htmlFor, children }: { label: string; optional?: string; htmlFor?: string; children: ReactNode }) {
  return <label htmlFor={htmlFor} className="sv-source-field">
    <span className="sv-source-field-label">
      <span>{label}</span>
      {optional && <span className="sv-source-field-optional">{optional}</span>}
    </span>
    {children}
  </label>
}

function Check({ checked, disabled, onChange, children }: { checked: boolean; disabled?: boolean; onChange: (checked: boolean) => void; children: ReactNode }) {
  return <label className="flex min-h-8 cursor-pointer items-center gap-2.5 text-[13px] text-foreground"><input type="checkbox" className="size-4 shrink-0" checked={checked} disabled={disabled}
    onChange={event => onChange(event.currentTarget.checked)} /><span>{children}</span></label>
}

export function SourceEditor({ options, sources, profiles, profileLoading, profileError, confirm, onReloadProfiles, onSaved, onClose }: {
  options: SourceEditorOptions
  sources: MediaSource[]
  profiles?: ParserWorkspace
  profileLoading: boolean
  profileError: string
  confirm: Confirm
  onReloadProfiles: () => void
  onSaved: (source: MediaSource, notice: string, importing: boolean) => void
  onClose: () => void
}) {
  const editing = options.item
  const [initial] = useState(() => {
    const preferred = readPreferredFilenameProfile()
    return initialDraft(options, preferred && (!profiles || profiles.profiles.some(profile => profile.id === preferred)) ? preferred : 'default')
  })
  const [draft, setDraft] = useState(initial)
  const [step, setStep] = useState(1)
  const [picker, setPicker] = useState(false)
  const [panel, setPanel] = useState<'source' | 'profiles' | 'rules'>(options.recognition ? 'profiles' : 'source')
  const [profileId, setProfileId] = useState(draft.parserProfileId)
  const [profileNotice, setProfileNotice] = useState('')
  const [workbenchGuard, setWorkbenchGuard] = useState(false)
  const workbench = useRef<WorkbenchHandle>(null)
  const returnButton = useRef<HTMLButtonElement>(null)
  const folderTrigger = useRef<HTMLButtonElement>(null)
  const [advanced, setAdvanced] = useState(false)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [passwordVisible, setPasswordVisible] = useState(false)
  const busy = useRef(false)
  const currentDialog = useRef(true)
  const dialogScroll = useRef<HTMLDivElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const priorStep = useRef(step)
  const baseline = useRef(JSON.stringify(initial))
  const dirty = JSON.stringify(draft) !== baseline.current || !!draft.file
  const importing = !editing && draft.type === 'WEBDAV' && draft.importMode
  const selected = profiles?.profiles.find(item => item.id === draft.parserProfileId)
  const patch = (values: Partial<Draft>) => setDraft(value => ({ ...value, ...values }))

  useEffect(() => {
    currentDialog.current = true
    return () => { currentDialog.current = false }
  }, [])

  useEffect(() => {
    const preferred = initial.parserProfileId
    if (editing || !profiles || preferred === 'default' ||
      profiles.profiles.some(item => item.id === preferred)) return
    baseline.current = JSON.stringify({ ...initial, parserProfileId: 'default' })
    setDraft(value => value.parserProfileId === preferred ? { ...value, parserProfileId: 'default' } : value)
    setProfileId(value => value === preferred ? 'default' : value)
  }, [editing, initial, profiles])

  useEffect(() => {
    if (priorStep.current !== step) {
      heading.current?.focus({ preventScroll: true })
      if (dialogScroll.current) dialogScroll.current.scrollTop = 0
    }
    priorStep.current = step
  }, [step])

  async function canLeave() {
    if (busy.current || (workbench.current && !await workbench.current.canLeave())) return false
    return !dirty || confirm({ title: '未保存来源', text: '来源还有未保存修改，是否放弃？已保存的识别方案和规则会保留。', accept: '放弃修改', cancel: '继续编辑' })
  }
  useAdminNavigationBlocker(dirty || saving || workbenchGuard ? next => next.path === '/library/media' || canLeave() : undefined)

  function enterWorkbench() {
    setProfileNotice('')
    setProfileId(draft.parserProfileId)
    setPanel('profiles')
    requestAnimationFrame(() => returnButton.current?.focus())
  }

  function useProfile(id?: string, receipt = '') {
    if (id) patch({ parserProfileId: id })
    setProfileNotice(receipt)
    setPanel('source')
    onReloadProfiles()
    requestAnimationFrame(() => document.getElementById('source-parser-profile')?.focus())
  }

  async function back(id = profileId) {
    if (workbench.current && !await workbench.current.canLeave()) return
    if (panel === 'rules') {
      setProfileId(id)
      setPanel('profiles')
      requestAnimationFrame(() => returnButton.current?.focus())
    } else useProfile()
  }

  async function close() {
    if (await canLeave()) onClose()
  }

  function validateConnection() {
    let issue = ''
    let focus = draft.type === 'LOCAL' ? 'source-folder' : 'source-location'
    const location = draft.location.trim()
    if (!location) issue = draft.type === 'LOCAL' ? '请选择歌曲文件夹' : '请填写 WebDAV 目录地址'
    else if (draft.type === 'WEBDAV') {
      try {
        const authority = /^https?:\/\/([^/?#]+)/i.exec(location)?.[1]
        const url = new URL(location)
        if (!authority || !url.hostname || location.includes('\\') || url.port === '0') throw new Error('无效地址')
        if (authority.includes('@') || /[?#]/.test(location)) issue = 'WebDAV 地址不能包含凭据、查询或片段。请在独立字段填写用户名和密码。'
        else if (draft.password && !draft.username.trim()) { issue = '设置密码时需要填写用户名'; focus = 'source-username' }
        else if (editing?.passwordConfigured && draft.username.trim() !== editing.username && !draft.password && !draft.clearPassword) {
          issue = '更改账号时，请重新输入密码，或明确清除密码'
          focus = 'source-password'
        }
      } catch { issue = '请填写完整的 http:// 或 https:// WebDAV 目录地址' }
    }
    if (!issue) return true
    setError(issue)
    setStep(1)
    requestAnimationFrame(() => document.getElementById(focus)?.focus())
    return false
  }

  function validateMethod() {
    let issue = ''
    let id = 'source-parser-profile'
    if (importing && !draft.file) { issue = '请先选择全量 ZIP 资料包'; id = 'source-package' }
    else if (profileLoading || profileError || !selected) issue = '请选择有效的解析方案，或重新加载方案列表'
    else if (!importing && draft.scanEnabled && draft.scanCron.trim().split(/\s+/).length !== 5) {
      issue = '请输入五段 cron：分 时 日 月 周'; id = 'source-cron'; setAdvanced(true)
    }
    if (!issue) return true
    setError(issue)
    if (!editing) setStep(2)
    requestAnimationFrame(() => document.getElementById(id)?.focus())
    return false
  }

  function next() {
    setError('')
    if (step === 1 ? validateConnection() : validateMethod()) setStep(step + 1)
  }

  async function save(startScan: boolean) {
    if (busy.current || !validateConnection() || !validateMethod()) return
    busy.current = true
    setSaving(true)
    setError('')
    try {
      const location = draft.location.trim()
      if (draft.type === 'LOCAL' && draft.useForLxDownloads) {
        const current = await authRequest<{ target: { id: string | null; path: string | null } }>('/api/v1/lx-downloads/status')
        if (!currentDialog.current) return
        if (current.target.id && (current.target.id !== editing?.id || current.target.path !== location)) {
          const confirmed = await confirm({
            title: '更改下载保存位置', text: `原保存位置：${current.target.path}。新保存位置：${location}。保存后，新下载会使用新位置。`,
            accept: '更改并保存', cancel: '返回',
          })
          if (!confirmed) return
        }
      }
      const saved = await media.save({
        startScan, name: nameFor(draft), type: draft.type, location, parserProfileId: draft.parserProfileId,
        ...(!editing && draft.type === 'WEBDAV' ? { autoExtractEmbedded: !importing && draft.autoExtractEmbedded } : {}),
        ...(draft.type === 'LOCAL' ? { useForLxDownloads: draft.useForLxDownloads } : {}),
        ...(importing ? { scanEnabled: false } : draft.scanEnabled || editing?.scanEnabled || editing?.scanCron
          ? { scanEnabled: draft.scanEnabled, scanCron: draft.scanCron.trim() } : {}),
        ...(draft.type === 'WEBDAV' ? { username: draft.username,
          password: draft.clearPassword ? '' : draft.password || (editing ? undefined : '') } : {}),
      }, editing?.id)
      if (!currentDialog.current) return
      if (importing && draft.file) void uploadPackage(saved, draft.file, draft.previewImport ? 'preview' : 'auto')
      const notice = importing ? '歌曲来源已保存，正在准备上传资料包' : startScan ? '已保存，后台将自动扫描入库，可以离开页面'
        : editing && editing.parserProfileId !== draft.parserProfileId ? '已保存解析方案，请重新扫描以更新文件名识别结果' : '歌曲来源配置已保存'
      onSaved(saved, notice, importing)
    } catch (cause) {
      if (currentDialog.current) {
        const issue = cause instanceof Error ? cause.message : '保存失败'
        setError(issue)
        if (issue.includes('重新输入密码')) requestAnimationFrame(() => document.getElementById('source-password')?.focus())
      }
    } finally {
      busy.current = false
      if (currentDialog.current) setSaving(false)
    }
  }

  function changeType(type: SourceType) {
    if (type === draft.type || saving || editing) return
    patch({ type, location: '', username: '', password: '', clearPassword: false, useForLxDownloads: false,
      autoExtractEmbedded: false, importMode: false, previewImport: false, file: undefined })
    setPasswordVisible(false)
    setError('')
  }

  function toggleImport(value: boolean) {
    patch({ importMode: value, file: undefined, previewImport: false, ...(value ? { autoExtractEmbedded: false, scanEnabled: false } : {}) })
    setError('')
  }

  const title = panel === 'source' ? editing ? '编辑歌曲来源' : '添加歌曲来源'
    : `${editing?.name || draft.name || '新来源'} · ${panel === 'rules' ? '自定义规则' : '文件名识别'}`
  const SourceTypeIcon = draft.type === 'LOCAL' ? HardDrive : Cloud

  return <>
    <Dialog open onOpenChange={open => { if (!open) void close() }}>
      <DialogContent className={panel === 'source' ? 'sv-source-wizard-dialog' : 'sm:max-w-6xl'}
        scrollBody={{ ref: dialogScroll }}
        header={
          <div className="sv-source-wizard-header">
            <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>
            {panel === 'source' && !editing && (
              <ol className="sv-source-stepper" aria-label="添加来源步骤">
                {steps.map((label, index) => {
                  const number = index + 1
                  const state = number === step ? 'active' : number < step ? 'done' : 'upcoming'
                  return (
                    <li key={label} className="sv-source-step" data-state={state} aria-current={number === step ? 'step' : undefined}>
                      <span className="sv-source-step-index" aria-hidden="true">
                        {state === 'done' ? <CheckIcon /> : number}
                      </span>
                      <span className="sv-source-step-label">{label}</span>
                      {index < steps.length - 1 && <span className="sv-source-step-line" aria-hidden="true" />}
                    </li>
                  )
                })}
              </ol>
            )}
          </div>
        }
        footer={panel === 'source' && (
          <div className="sv-source-footer">
            <div>
              {!editing && step > 1 ? (
                <Button type="button" variant="outline" size="sm" disabled={saving} onClick={() => { setStep(step - 1); setError('') }}>上一步</Button>
              ) : (
                <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={() => { void close() }}>取消</Button>
              )}
            </div>
            <div className="sv-source-footer-end">
              {!editing && step > 1 && <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={() => { void close() }}>取消</Button>}
              {!editing && step < 3 ? (
                <Button type="submit" size="sm" form="source-editor-form" disabled={step === 2 && profileLoading}>下一步</Button>
              ) : (
                <>
                  {!editing && !importing && (
                    <Button type="button" variant="outline" size="sm" disabled={saving || profileLoading || !!profileError || !selected}
                      onClick={() => { void save(false) }}>仅保存</Button>
                  )}
                  <Button type="submit" size="sm" form="source-editor-form" disabled={saving || profileLoading || !!profileError || !selected}>
                    {saving ? '正在保存…' : editing ? '保存修改' : importing ? (draft.previewImport ? '保存并预览资料包' : '保存并导入资料包') : '保存并扫描'}
                  </Button>
                </>
              )}
            </div>
          </div>
        )}
        showCloseButton={!saving} aria-describedby={undefined}
        onPointerDownOutside={event => event.preventDefault()} onEscapeKeyDown={event => { if (saving || picker) event.preventDefault() }}
        onCloseAutoFocus={event => {
          const { opener } = options
          if (!opener?.isConnected) return
          event.preventDefault()
          const target = opener.disabled ? opener.closest<HTMLElement>('[role="dialog"]') : opener
          target?.focus({ preventScroll: true })
        }}>
        <p role="status" className={profileNotice ? 'text-xs text-muted-foreground' : 'sr-only'}>{profileNotice}</p>
        {panel !== 'source' ? <div className="grid min-w-0 gap-4">
          <Button ref={returnButton} type="button" variant="outline" size="sm" className="justify-self-start" onClick={() => { void back() }}>
            {panel === 'rules' ? '← 返回识别方案' : '← 返回来源设置'}
          </Button>
          {panel === 'profiles' ? <FilenameProfilesView embedded profileId={profileId} ref={workbench} onGuard={setWorkbenchGuard}
            onUseProfile={useProfile} onRules={id => { setProfileId(id); setPanel('rules'); requestAnimationFrame(() => returnButton.current?.focus()) }} />
            : <FilenameParserView embedded ref={workbench} onGuard={setWorkbenchGuard} onProfile={id => { void back(id) }} />}
        </div> : <WorkbenchForm id="source-editor-form" className="grid min-w-0 gap-4" onSubmit={event => {
            event.preventDefault()
            if (!editing && step < 3) next()
            else void save(!editing && !importing)
          }}>
            {!editing && <h3 ref={heading} tabIndex={-1} className="sr-only">{steps[step - 1]}</h3>}

            {(editing || step === 1) && <section className="grid gap-4" data-source-step="1">
              {!editing && (
                <div className="sv-source-type-grid" role="group" aria-label="位置类型">
                  <button type="button" className="sv-source-type-card" aria-pressed={draft.type === 'LOCAL'} disabled={saving} onClick={() => changeType('LOCAL')}>
                    <span className="sv-source-type-icon" aria-hidden="true"><HardDrive /></span>
                    <span className="sv-source-type-copy">
                      <strong>本地目录</strong>
                      <small>本机磁盘或 NAS 挂载路径</small>
                    </span>
                  </button>
                  <button type="button" className="sv-source-type-card" aria-pressed={draft.type === 'WEBDAV'} disabled={saving} onClick={() => changeType('WEBDAV')}>
                    <span className="sv-source-type-icon" aria-hidden="true"><Cloud /></span>
                    <span className="sv-source-type-copy">
                      <strong>WebDAV</strong>
                      <small>远程 NAS 或云盘歌曲目录</small>
                    </span>
                  </button>
                </div>
              )}

              {draft.type === 'LOCAL' ? (
                <div className="sv-source-field">
                  <span className="sv-source-field-label"><span>歌曲文件夹</span></span>
                  <div className="sv-source-folder-slot" data-selected={!!draft.location || undefined}>
                    <div className="sv-source-folder-info">
                      <span className="sv-source-folder-badge" aria-hidden="true"><FolderOpen /></span>
                      <div className="sv-source-folder-text">
                        {draft.location ? (
                          <span className="sv-source-folder-path">{draft.location}</span>
                        ) : (
                          <>
                            <span className="sv-source-folder-placeholder">尚未选择文件夹</span>
                            <span className="sv-source-folder-hint">选择后端可读取的音乐或 MV 目录</span>
                          </>
                        )}
                      </div>
                    </div>
                    <Button ref={folderTrigger} id="source-folder" type="button" variant="outline" size="sm" disabled={saving} onClick={() => setPicker(true)}>
                      <FolderOpen className="size-3.5" aria-hidden="true" />{draft.location ? '更换文件夹' : '选择文件夹'}
                    </Button>
                  </div>
                </div>
              ) : (
                <>
                  <Field label="WebDAV 目录地址" htmlFor="source-location">
                    <TextInput id="source-location" className={field} value={draft.location} maxLength={2048} disabled={saving}
                      placeholder="https://nas.example/dav/歌曲目录/" onChange={event => patch({ location: event.currentTarget.value })} />
                  </Field>

                  <div className="sv-source-cred-grid">
                    <Field label="用户名" optional="可选" htmlFor="source-username">
                      <TextInput id="source-username" className={field} value={draft.username} autoComplete="off" maxLength={256} disabled={saving}
                        placeholder="留空匿名访问" onChange={event => patch({ username: event.currentTarget.value })} />
                    </Field>
                    <Field label="密码 / 应用密码" optional={editing?.passwordConfigured ? '留空保留' : '可选'} htmlFor="source-password">
                      <div className="sv-source-password-wrap">
                        <TextInput id="source-password" className={field} value={draft.password} type={passwordVisible ? 'text' : 'password'} autoComplete="new-password" maxLength={1024}
                          placeholder={editing?.passwordConfigured ? '已保存，留空不修改' : '输入访问密码'}
                          disabled={saving || draft.clearPassword} onChange={event => {
                            const value = event.currentTarget.value
                            patch({ password: value })
                            if (!value) setPasswordVisible(false)
                          }} />
                        {draft.password && (
                          <button type="button" className="sv-source-password-toggle" aria-label={passwordVisible ? '隐藏密码' : '显示密码'} aria-controls="source-password"
                            disabled={saving} onClick={() => setPasswordVisible(value => !value)}>
                            {passwordVisible ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
                          </button>
                        )}
                      </div>
                    </Field>
                  </div>

                  {editing?.passwordConfigured && <Check checked={draft.clearPassword} disabled={saving} onChange={checked => {
                    setPasswordVisible(false)
                    patch({ clearPassword: checked, password: '' })
                  }}>清除已保存密码</Check>}
                  {editing && <p className="text-xs text-muted-foreground">修改地址或账号时，需重新填写密码或明确清除。</p>}
                </>
              )}

              <Field label="来源名称" optional="可选">
                <TextInput className={field} value={draft.name} maxLength={100} disabled={saving}
                  placeholder={draft.type === 'LOCAL' ? '留空自动使用文件夹名称' : '留空自动命名为「WebDAV 歌曲」'} onChange={event => patch({ name: event.currentTarget.value })} />
              </Field>
            </section>}

            {(editing || step === 2) && <section className={`grid min-w-0 gap-3 ${editing ? 'border-t border-[var(--border-subtle)] pt-4' : ''}`} data-source-step="2">
              {draft.type === 'LOCAL' && (
                <div className="sv-source-block">
                  <div className="sv-source-block-head">
                    <div className="sv-source-block-copy">
                      <label htmlFor="source-lx-downloads">设为下载保存位置</label>
                      <p>将通过「在线搜歌」下载的新歌曲直接保存到此本地目录。</p>
                    </div>
                    <Switch id="source-lx-downloads" checked={draft.useForLxDownloads} disabled={saving} onChange={event => patch({ useForLxDownloads: event.target.checked })} />
                  </div>
                </div>
              )}

              {!editing && draft.type === 'WEBDAV' && (
                <fieldset className="grid gap-3">
                  <legend className="mb-2 text-[13px] font-medium text-foreground">入库方式</legend>
                  <div className="sv-source-type-grid">
                    <button type="button" className="sv-source-type-card" aria-pressed={!importing} disabled={saving} onClick={() => toggleImport(false)}>
                      <span className="sv-source-type-icon" aria-hidden="true"><ScanSearch /></span>
                      <span className="sv-source-type-copy">
                        <strong>直接扫描</strong>
                        <small>自动遍历目录并按规则识别</small>
                      </span>
                    </button>
                    <button type="button" className="sv-source-type-card" aria-pressed={importing} disabled={saving} onClick={() => toggleImport(true)}>
                      <span className="sv-source-type-icon" aria-hidden="true"><PackageOpen /></span>
                      <span className="sv-source-type-copy">
                        <strong>导入资料包</strong>
                        <small>从已导出的全量 ZIP 快速入库</small>
                      </span>
                    </button>
                  </div>

                  {importing ? (
                    <div className="sv-source-block">
                      <Field label={draft.file ? '更换资料包' : '选择全量 ZIP 资料包'}>
                        <input id="source-package" type="file" aria-label="新歌曲来源资料包"
                          className={field + ' py-1.5 file:mr-3 file:rounded-md file:border-0 file:bg-secondary file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-foreground hover:file:bg-muted'}
                          accept=".zip,application/zip" disabled={saving} onChange={event => {
                            const file = event.currentTarget.files?.[0]
                            event.currentTarget.value = ''
                            if (!file) return
                            try { validateSharePackage(file); patch({ file }); setError('') }
                            catch (cause) { patch({ file: undefined }); setError(cause instanceof Error ? cause.message : '无法读取资料包') }
                          }} />
                      </Field>
                      {draft.file && <p className="text-xs font-medium text-foreground wrap-anywhere">已选：{draft.file.name}</p>}
                      <Check checked={draft.previewImport} disabled={saving} onChange={checked => patch({ previewImport: checked })}>导入前预览并调整目录映射</Check>
                    </div>
                  ) : (
                    <div className="sv-source-block">
                      <div className="sv-source-block-head">
                        <div className="sv-source-block-copy">
                          <label htmlFor="source-auto-embedded">自动读取文件内歌曲信息</label>
                          <p>扫描完成后在后台按需读取音频内嵌标签，未开启时优先依据文件名识别。</p>
                        </div>
                        <Switch id="source-auto-embedded" checked={draft.autoExtractEmbedded} disabled={saving} onChange={event => patch({ autoExtractEmbedded: event.target.checked })} />
                      </div>
                    </div>
                  )}
                </fieldset>
              )}

              <div className="sv-source-block">
                <div className="sv-source-block-copy">
                  <label htmlFor="source-parser-profile">文件名识别方案</label>
                  <p>当音频缺少内嵌标签时，按所选方案从文件名提取歌名、歌手与版本信息。</p>
                </div>
                <div className="flex gap-2">
                  <select id="source-parser-profile" className={field} aria-label="解析方案" value={draft.parserProfileId} disabled={saving || profileLoading || !!profileError}
                    onChange={event => patch({ parserProfileId: event.currentTarget.value })}>
                    {!selected && <option value={draft.parserProfileId}>{profileLoading ? '正在读取…' : '所选方案不可用'}</option>}
                    {profiles?.profiles.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}
                  </select>
                  <Button type="button" variant="outline" size="sm" className="h-9 shrink-0" disabled={saving || profileLoading || !!profileError || !selected}
                    onClick={enterWorkbench}><WandSparkles className="size-3.5" aria-hidden="true" />试验与调整</Button>
                </div>
                {selected && !selected.entries.some(entry => entry.enabled) && <p className="text-xs text-muted-foreground">此方案没有启用规则。需要从文件名补充信息的歌曲将标记为待复核。</p>}
              </div>

              <details open={advanced} className="sv-source-schedule-details" onToggle={event => setAdvanced(event.currentTarget.open)}>
                <summary>
                  <span>定时扫描</span>
                  <span className="sv-source-schedule-summary-meta">
                    <span>{!importing && draft.scanEnabled ? draft.scanCron : '未开启'}</span>
                    <ChevronDown aria-hidden="true" />
                  </span>
                </summary>
                <div className="sv-source-schedule-body">
                  <div className="sv-source-block-head">
                    <div className="sv-source-block-copy">
                      <label htmlFor="source-scan-enabled">启用定时自动扫描</label>
                      <p>{importing ? '导入资料包时暂不开启定时扫描，导入完成后可在编辑来源中开启。' : '按设定的 Cron 周期自动发现目录中新增或变动的歌曲。'}</p>
                    </div>
                    <Switch id="source-scan-enabled" checked={draft.scanEnabled} disabled={saving || importing} onChange={event => patch({ scanEnabled: event.target.checked })} />
                  </div>
                  {draft.scanEnabled && (
                    <div className="grid gap-1.5">
                      <Field label="Cron 表达式" htmlFor="source-cron">
                        <TextInput id="source-cron" className={field} value={draft.scanCron} aria-label="扫描 Cron 表达式"
                          maxLength={120} placeholder="0 3 * * *" disabled={saving} onChange={event => patch({ scanCron: event.currentTarget.value })} />
                      </Field>
                      <p className="text-xs text-muted-foreground">标准五段（分 时 日 月 周，Asia/Shanghai）。例：0 3 * * * 每天 03:00，*/30 * * * * 每半小时。</p>
                    </div>
                  )}
                </div>
              </details>
            </section>}

            {!editing && step === 3 && (
              <div className="sv-source-review-card" data-source-step="3">
                <div className="sv-source-review-hero">
                  <span className="sv-source-type-icon" aria-hidden="true"><SourceTypeIcon /></span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <strong className="truncate text-[14px] font-semibold">{nameFor(draft)}</strong>
                      <Badge variant="outline">{draft.type === 'LOCAL' ? '本地目录' : 'WebDAV'}</Badge>
                    </div>
                    <p className="mt-0.5 truncate font-mono text-xs text-muted-foreground" title={summaryLocation(draft)}>{summaryLocation(draft)}</p>
                  </div>
                </div>
                <dl className="sv-source-review-list">
                  {draft.type === 'WEBDAV' && draft.username && (
                    <div className="sv-source-review-row"><dt>访问账号</dt><dd>{draft.username}</dd></div>
                  )}
                  <div className="sv-source-review-row"><dt>添加方式</dt><dd>{importing ? (draft.previewImport ? '预览并调整目录' : '导入已有资料包') : '直接扫描目录'}{draft.file?.name ? ` · ${draft.file.name}` : ''}</dd></div>
                  <div className="sv-source-review-row"><dt>文件名识别</dt><dd>{selected?.name || '方案不可用'}</dd></div>
                  <div className="sv-source-review-row"><dt>文件内信息</dt><dd>{draft.type === 'LOCAL' ? '先读文件标签，缺歌名或歌手时才解析文件名'
                    : importing ? '从资料包导入，后台自动核对 WebDAV 路径和已知文件大小'
                      : draft.autoExtractEmbedded ? '扫描后在后台按需读取' : '暂不开启，优先使用文件名'}</dd></div>
                  <div className="sv-source-review-row"><dt>定时扫描</dt><dd>{!importing && draft.scanEnabled ? `${draft.scanCron}（Asia/Shanghai）` : '未开启'}</dd></div>
                  {draft.type === 'LOCAL' && draft.useForLxDownloads && (
                    <div className="sv-source-review-row"><dt>下载目录</dt><dd>使用此目录保存新下载歌曲</dd></div>
                  )}
                </dl>
              </div>
            )}

            {profileError && <Alert variant="destructive"><AlertTitle>{profileError}</AlertTitle><AlertDescription>
              <Button type="button" variant="outline" size="sm" disabled={profileLoading || saving} onClick={onReloadProfiles}>重新加载解析方案</Button>
            </AlertDescription></Alert>}
            {error && <Alert variant="destructive"><AlertTitle>{error}</AlertTitle></Alert>}
          </WorkbenchForm>}
      </DialogContent>
    </Dialog>
    {picker && <LocalFolderPicker initialPath={draft.location} sources={sources} download={draft.useForLxDownloads} onClose={() => setPicker(false)} onCloseAutoFocus={event => {
      if (folderTrigger.current?.isConnected) { event.preventDefault(); folderTrigger.current.focus() }
    }}
      onSelect={path => { patch({ location: path }); setPicker(false) }} />}
  </>
}
