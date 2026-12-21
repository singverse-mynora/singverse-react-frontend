import { Bookmark, ChevronDown, Trash2 } from 'lucide-react'
import { MobileCellLabel, WorkbenchTable } from '@/components/admin/workbench-table'
import { SongCover } from '@/components/song-cover'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { NumberedPages } from '@/components/admin/numbered-pages'
import type { CacheEntry, CachePin } from './api'
import { bytes, completeness, date, deletionBlocked, format, lifecycles, pageSize, reasons, score, shortDate, shortFormat } from './display'

export const muted = 'text-sm text-muted-foreground wrap-anywhere'
export const flex = 'flex flex-wrap items-center gap-2'
export const input = 'sv-field'

const shortReasons: Record<string, string> = {
  PLAYING: '正在播放',
  DOWNLOADING: '正在下载',
  PINNED: '已固定',
  RECENT_PLAY: '24h 播放保护',
  PREFETCH: '正在预取',
  DELETING: '正在删除',
  BUILDING: '正在接收',
}

export function CachePageNav({ label, total, page, disabled, setPage }: { label: string; total: number; page: number; disabled: boolean; setPage: (page: number) => void }) {
  const pages = Math.ceil(total / pageSize)
  return pages > 1 && <nav className={flex + ' justify-end'} aria-label={label}>
    <Button type="button" size="sm" variant="outline" disabled={disabled || page === 0} onClick={() => setPage(page - 1)}>上一页</Button>
    <NumberedPages page={page + 1} pages={pages} loading={disabled} onPage={value => setPage(value - 1)} />
    <Button type="button" size="sm" variant="outline" disabled={disabled || page + 1 >= pages} onClick={() => setPage(page + 1)}>下一页</Button>
  </nav>
}

function CacheDetails({ entry, title }: { entry: CacheEntry; title: string }) {
  return (
    <div id={`cache-detail-${entry.id}`} role="region" aria-label={title + '的缓存详情'} className="sv-cache-detail-drawer">
      <dl className="grid gap-3 sm:grid-cols-3">
        <div><dt>缓存规格</dt><dd>{format(entry)}</dd></div>
        <div><dt>使用记录</dt><dd>命中 {entry.hits} 次<br />最近访问 {date(entry.lastAccessAt)}<br />生成于 {date(entry.createdAt)}</dd></div>
        <div><dt>播放与评分</dt><dd>{entry.lifecycle && (lifecycles[entry.lifecycle] || entry.lifecycle) + ' / '}近 7 天有效 {entry.playCount7d ?? 0} 次{entry.lifecycle && ' / 综合 ' + score(entry.score)}<br />
          {entry.H !== undefined && <>H {score(entry.H)} / R {score(entry.R)} / F {score(entry.F)} / 保留优先级 {score(entry.priority)}<br /></>}实际播放于 {date(entry.lastPlayedAt)}</dd></div>
      </dl>
    </div>
  )
}

export function CacheEntries({ entries, expanded, busy, disableDeletion, toggle, pin, remove }: {
  entries: CacheEntry[]; expanded: ReadonlySet<string>; busy: boolean; disableDeletion: boolean;
  toggle: (id: string) => void; pin: (entry: CacheEntry) => void; remove: (entry: CacheEntry) => void
}) {
  const entryTitle = (entry: CacheEntry) => entry.title || '未命名歌曲'
  return <WorkbenchTable label="歌曲缓存副本" className="sv-table--two-column sv-cache-table" stacked dataSource={entries} rowKey="id"
    onRow={entry => ({ 'data-cache-id': entry.id, 'data-song-id': entry.songId })}
    expandable={{
      showExpandColumn: false, forceRender: true, expandedRowKeys: [...expanded],
      expandedRowRender: entry => <CacheDetails entry={entry} title={entryTitle(entry)} />,
    }}
    columns={[
      { key: 'song', title: '歌曲', width: 240, rowScope: 'row', className: 'col-span-2', render: (_, entry) => {
        const title = entryTitle(entry)
        const details = expanded.has(entry.id)
        const subtitle = entry.artist || entry.songId
        return <div className="sv-cache-song-cell">
          <SongCover songId={entry.songId ?? ''} title={title} artist={entry.artist} className="size-9 rounded-[8px]" />
          <button type="button" className="sv-cache-song-trigger" aria-label={'查看' + title + '的缓存详情'}
            aria-describedby={subtitle ? 'cache-artist-' + entry.id : undefined}
            aria-expanded={details} aria-controls={'cache-detail-' + entry.id} onClick={() => toggle(entry.id)}>
            <span className="sv-cache-song-copy">
              <strong className="sv-cache-song-title" title={title}>{title}</strong>
              {subtitle && <span id={'cache-artist-' + entry.id} className="sv-cache-song-artist" title={subtitle}>{subtitle}</span>}
            </span>
            <ChevronDown aria-hidden="true" className={`sv-cache-chevron ${details ? 'rotate-180' : ''}`} />
          </button>
        </div>
      } },
      { key: 'format', title: '缓存版本', width: 136, render: (_, entry) => <>
        <MobileCellLabel>缓存版本</MobileCellLabel>
        <span className="sv-cache-format-primary">{entry.target.mode === 'ORIGINAL' ? '原片' : '兼容缓存'} · {entry.mediaType === 'AUDIO' ? '音频' : '视频'}</span>
        {entry.target.mode !== 'ORIGINAL' && <small className="sv-cache-format-sub">{shortFormat(entry)}</small>}
      </> },
      { key: 'bytes', title: '占用', width: 112, className: 'tabular-nums', render: (_, entry) => {
        const comp = completeness(entry)
        const partial = comp.startsWith('部分')
        return <>
          <MobileCellLabel>占用</MobileCellLabel>
          <span className="sv-cache-size-primary">{bytes(entry.bytes)}</span>
          {partial && <small className="sv-cache-size-sub">{comp.replace('部分已缓存', '已缓存')}</small>}
          {(entry.residueBytes ?? 0) > 0 && <small className="sv-cache-size-sub">残留 {bytes(entry.residueBytes ?? 0)}</small>}
        </>
      } },
      { key: 'protection', title: '保护状态', width: 168, render: (_, entry) => {
        const protections = entry.protectionReasons ?? []
        return <div className="sv-cache-protections">
          {entry.pinned && !protections.includes('PINNED') && <Badge variant="secondary">已固定</Badge>}
          {protections.map(reason => (
            <Badge key={reason} variant={reason === 'PINNED' ? 'secondary' : reason === 'PLAYING' ? 'success' : 'warning'} title={reasons[reason] || reason}>
              {shortReasons[reason] || reasons[reason] || reason}
            </Badge>
          ))}
          {!protections.length && !entry.pinned && <span className="text-xs text-muted-foreground">{entry.state === 'DELETING' ? '正在删除' : entry.leased ? '正在使用' : '可回收'}</span>}
        </div>
      } },
      { key: 'access', title: '最近访问', width: 108, render: (_, entry) => <>
        <MobileCellLabel>最近访问</MobileCellLabel>
        <time className="sv-cache-access" dateTime={entry.lastAccessAt} title={date(entry.lastAccessAt)}>{shortDate(entry.lastAccessAt)}</time>
      </> },
      { key: 'actions', title: '操作', width: 88, align: 'right', className: 'col-span-2', render: (_, entry) => {
        const title = entryTitle(entry)
        const blocked = deletionBlocked(entry)
        return <div className="flex items-center justify-end gap-1">
          {entry.songId && <Button type="button" variant={entry.pinned ? 'secondary' : 'ghost'} size="icon" className="size-8" aria-pressed={!!entry.pinned} aria-label={'固定' + title + '的缓存'} title={entry.pinned ? '取消整首歌的固定' : '固定此歌曲的全部缓存'} disabled={busy || entry.state === 'DELETING'} onClick={() => pin(entry)}><Bookmark className="size-4" aria-hidden="true" /></Button>}
          <Button type="button" variant="ghost" size="icon" className="size-8 text-muted-foreground hover:bg-destructive/10 hover:text-destructive" aria-label={'删除' + title + '的缓存'} title={blocked ? '固定或使用中的缓存暂不能删除' : entry.protectionReasons?.includes('RECENT_PLAY') ? '单份删除需确认覆盖近期保护' : '删除这一份缓存'} disabled={blocked || busy || disableDeletion} onClick={() => remove(entry)}><Trash2 className="size-4" aria-hidden="true" /></Button>
        </div>
      } },
    ]} />
}

export function CachePinList({ pins, busy, toggle }: { pins: CachePin[]; busy: boolean; toggle: (pin: CachePin) => void }) {
  return <ul role="list" className="divide-y divide-[var(--border-subtle)]">{pins.map(pin => (
    <li className="flex flex-wrap items-center gap-3 px-4 py-2.5 transition-colors hover:bg-[var(--card-hover)]" data-pin-song-id={pin.songId} key={pin.songId}>
      <SongCover songId={pin.songId} title={pin.title} artist={pin.artist} className="size-9 rounded-[8px]" />
      <div className="min-w-0 flex-1">
        <strong className="block truncate text-[13.5px] font-semibold">{pin.title || pin.songId}</strong>
        {pin.artist && <p className="truncate text-xs text-muted-foreground">{pin.artist}</p>}
      </div>
      {pin.hasCache === false && <span className="text-xs text-muted-foreground">尚无缓存</span>}
      <Button type="button" variant="outline" size="sm" disabled={busy} aria-label={'取消固定' + (pin.title || pin.songId)} onClick={() => toggle(pin)}>取消固定</Button>
    </li>
  ))}</ul>
}
