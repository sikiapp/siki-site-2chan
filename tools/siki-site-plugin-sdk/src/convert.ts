// Pure conversion from plugin results to the dat / subject.txt lines Siki parses.
// Siki and the SDK test helpers share this module. See docs/Site_Plugin_V1_Plan.md §6.

import { POST_ANCHOR_RE } from './anchor'
import { ArchivePage, ArchiveRange, Post, SiteRef, ThreadPage, ThreadRow } from './types'

export type Converted = { text: string, warnings: string[] }

/** Board keys become folder names, so keep them compact and path-safe. */
export function isSafeKey(key: unknown): key is string {
  return typeof key === 'string' && /^[A-Za-z0-9_.-]{1,128}$/.test(key) && key !== '.' && key !== '..'
}

/**
 * Post ids (seq) are never file names; they may carry opaque site tokens such as base64
 * (+, /, =) in addition to safe key characters, up to 128 characters.
 */
export function isSafePostId(key: unknown): key is string {
  return typeof key === 'string' && /^[A-Za-z0-9_.+/=-]{1,128}$/.test(key) && key !== '.' && !key.includes('..')
}

/**
 * Thread keys become file names; percent-encoded URL slugs (such as non-ASCII names) and
 * URI-safe filename characters are allowed up to 200 characters.
 */
export function isSafeThreadKey(key: unknown): key is string {
  return typeof key === 'string' && key.length >= 1 && key.length <= 200 &&
    /^(?:[A-Za-z0-9_.!~'()-]|%[0-9A-Fa-f]{2})+$/.test(key) && key !== '.' && key !== '..'
}

/** True when the host, without port, is one of the domains or a subdomain of one. */
export function hostMatchesDomains(host: string, domains: string[]): boolean {
  const name = String(host || '').toLowerCase().replace(/:\d+$/, '')
  return domains.some(d => name === d || name.endsWith('.' + d))
}

/** Returns a reason when a plugin's SiteRef cannot be used, else undefined. */
export function checkRef(ref: SiteRef | null | undefined, domains: string[]): string | undefined {
  if (!ref) return 'no reference'
  if (ref.type !== 'board' && ref.type !== 'thread') return `unknown type ${JSON.stringify((ref as any).type)}`
  if (typeof ref.host !== 'string' || !hostMatchesDomains(ref.host, domains)) return `host ${JSON.stringify(ref.host)} is outside the plugin domains`
  if (!isSafeKey(ref.board)) return `invalid board ${JSON.stringify(ref.board)}`
  if (ref.type === 'thread') {
    if (!isSafeThreadKey(ref.threadkey)) return `invalid threadkey ${JSON.stringify(ref.threadkey)}`
    if (ref.res !== undefined && !(Number.isInteger(ref.res) && ref.res >= 1)) return `invalid res ${JSON.stringify(ref.res)}`
    if (ref.postId !== undefined && !isSafePostId(ref.postId)) return `invalid postId ${JSON.stringify(ref.postId)}`
  }
}

/** Drops line breaks and the dat field delimiter from an HTML field. */
export function escapeField(value: unknown): string {
  return String(value ?? '').replace(/\r?\n|\r/g, '').replace(/<>/g, '&lt;&gt;')
}

/** Turns plain text into a field; Siki turns &lt; and &gt; back when it reads titles. */
function escapeText(value: unknown): string {
  return String(value ?? '').replace(/\r?\n|\r/g, ' ').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

const finiteOrEmpty = (n: unknown) => typeof n === 'number' && Number.isFinite(n) ? n : ''

/**
 * Columns of a subject line, in order; the adapter's dsv_board_header matches it.
 * Siki copies the last four as they are and shows the names as text.
 */
export const SUBJECT_COLUMNS = ['threadkey', 'title_resnum', 'pubdate', 'speed', 'lastres_unix', 'location', 'publisher', 'boardname', 'thumb']

/** Plain text that Siki shows as text: no line breaks and no field delimiter. */
function plainField(value: unknown): string {
  return typeof value === 'string' ? value.replace(/[\r\n]+/g, ' ').replace(/<>/g, '< >').trim() : ''
}

/** An absolute http(s) URL in its normalized form, else undefined. */
function httpUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return
  try {
    const url = new URL(value)
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.href
  } catch { }
}

export function toSubjectText(rows: ThreadRow[]): Converted {
  const warnings: string[] = []
  const lines: string[] = []
  if (!Array.isArray(rows)) return { text: '', warnings: ['getThreadList did not return an array'] }
  rows.forEach((row, i) => {
    if (!isSafeThreadKey(row?.threadkey)) return warnings.push(`row ${i}: invalid threadkey ${JSON.stringify(row?.threadkey)}`)
    if (typeof row.title !== 'string' || !row.title.trim()) return warnings.push(`row ${i}: empty title`)
    const resCount = Number.isInteger(row.resCount) && row.resCount >= 0 ? row.resCount : 0
    const updated = typeof row.updatedAt === 'number' && Number.isFinite(row.updatedAt) ? Math.floor(row.updatedAt / 1000) : ''
    const url = httpUrl(row.url)
    if (row.url !== undefined && !url) warnings.push(`row ${i}: url is not an http(s) URL`)
    const thumbnail = httpUrl(row.thumbnail)
    if (row.thumbnail !== undefined && !thumbnail) warnings.push(`row ${i}: thumbnail is not an http(s) URL`)
    const fields: (string | number)[] = [
      row.threadkey, `${escapeText(row.title.trim())} (${resCount})`, finiteOrEmpty(row.createdAt), finiteOrEmpty(row.speed), updated,
      url ?? '', plainField(row.author), plainField(row.boardName), thumbnail ?? '',
    ]
    // Rows without the optional columns keep the five-column form.
    while (fields.length > 5 && fields[fields.length - 1] === '') fields.pop()
    lines.push(fields.join('<>'))
  })
  return { text: lines.join('\n'), warnings }
}

const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土']
const pad = (n: number) => String(n).padStart(2, '0')

/** Local time as yyyy/MM/dd(曜) HH:mm:ss, the form Siki's date parser reads. */
export function formatDateText(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())}(${WEEKDAYS[d.getDay()]}) ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

/**
 * Columns of a dat line, in order; the adapter's dsv_thread_header matches it. The
 * columns after title are optional; Siki ignores an empty timestamp column.
 */
export const THREAD_COLUMNS = ['num', 'namew', 'mail', 'dateid', 'body', 'title', 'timestamp', 'seq', 'good', 'bad', 'host', 'sub', 'del']

/** host, sub and del: written only when one of them is set. */
const THREAD_TAIL_COLUMNS = 3

/**
 * The marker the adapter's anchor_seq reads: postAnchor marks become this, so ThreadBase
 * records the reply (anchor_an) as it does for built-in sites' anchors.
 */
export const POST_ANCHOR_CLASS = 'class="res-anc" data-ref="siki"'

function anchorsOf(body: string, num: number): string {
  return body.replace(POST_ANCHOR_RE, (_all, n: string, html: string) => {
    const target = parseInt(n, 10)
    const text = html.replace(/<[^>]*>/g, '')
    return target >= 1 && target < num ? `<anchor ${POST_ANCHOR_CLASS} data-anc="${target - 1}">${text}</anchor>` : text
  })
}

/** True when a post's host names a machine (a host name or an IP address), so the thread shows posters' hosts. */
export function isShownHost(host: unknown): boolean {
  return typeof host === 'string' && /[.:]/.test(host)
}

const voteCount = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) && n >= 0 ? Math.floor(n) : undefined)

function datLine(post: Post, title: string | undefined, warnings: string[]): string {
  const postedAt = typeof post.postedAt === 'number' && Number.isFinite(post.postedAt) ? post.postedAt : undefined
  const date = post.dateText ?? (postedAt !== undefined ? formatDateText(postedAt) : '')
  const dateid = post.id && !post.deleted ? `${date} ID:${post.id}`.trim() : date
  const fields: (string | number)[] = [
    post.num, escapeField(post.name), escapeField(post.mail), escapeField(dateid), escapeField(anchorsOf(String(post.body ?? ''), post.num)),
    post.num === 1 ? escapeText(title ?? '') : '',
  ]
  let postId: string | undefined
  if (post.postId !== undefined) {
    if (isSafePostId(post.postId)) postId = post.postId
    else warnings.push(`post ${post.num}: invalid postId ${JSON.stringify(post.postId)}`)
  }
  const up = voteCount(post.votes?.up), down = voteCount(post.votes?.down)
  const votes = up !== undefined || down !== undefined
  if (postedAt !== undefined || postId !== undefined || votes) fields.push(postedAt ?? '')
  if (postId !== undefined || votes) fields.push(postId ?? '')
  if (votes) fields.push(up ?? '', down ?? '')
  const host = typeof post.host === 'string' ? escapeText(post.host).trim() : ''
  const subject = typeof post.subject === 'string' ? escapeText(post.subject).trim() : ''
  const tail = [host, subject, post.isolated === true ? 'del' : '']
  while (tail.length && !tail[tail.length - 1]) tail.pop()
  if (tail.length) {
    while (fields.length < THREAD_COLUMNS.length - THREAD_TAIL_COLUMNS) fields.push('')
    fields.push(...tail)
  }
  return fields.join('<>')
}

/**
 * Places posts at (num - 1). When the first post sent is not number 1, the text starts
 * with %%IDX_OFFSET=n%% because Siki discards dat text whose first line has no fields;
 * empty lines in between keep the stored posts.
 */
export function toDatText(page: ThreadPage): Converted {
  const warnings: string[] = []
  if (!page || !Array.isArray(page.posts)) return { text: '', warnings: ['getThread did not return posts'] }
  const byNum = new Map<number, Post>()
  for (const post of page.posts) {
    if (!(Number.isInteger(post?.num) && post.num >= 1)) {
      warnings.push(`invalid post number ${JSON.stringify(post?.num)}`)
      continue
    }
    if (byNum.has(post.num)) warnings.push(`duplicate post number ${post.num}`)
    byNum.set(post.num, post)
  }
  if (!byNum.size) return { text: '', warnings }
  const nums = [...byNum.keys()]
  const first = Math.min(...nums)
  const last = Math.max(...nums)
  const lines: string[] = []
  for (let n = first; n <= last; n++) {
    const post = byNum.get(n)
    lines.push(post ? datLine(post, page.title, warnings) : '')
  }
  const prefix = first > 1 ? `%%IDX_OFFSET=${first - 1}%%` : ''
  return { text: prefix + lines.join('\n'), warnings }
}

/**
 * The number of posts a partial thread has (siki.thread.partial): ThreadPage.total, but
 * never fewer than the highest post number returned. Undefined when neither is known.
 */
export function threadTotal(page: ThreadPage, warnings: string[] = []): number | undefined {
  let highest = 0
  for (const post of Array.isArray(page?.posts) ? page.posts : []) {
    if (Number.isInteger(post?.num) && post.num > highest) highest = post.num
  }
  const total = page?.total
  if (total === undefined) return highest || undefined
  if (!Number.isInteger(total) || total < 0) {
    warnings.push(`invalid total ${JSON.stringify(total)}`)
    return highest || undefined
  }
  if (total < highest) warnings.push(`total ${total} is less than post ${highest}`)
  return Math.max(total, highest) || undefined
}

export type CheckedArchive = {
  page: number
  ranges: ArchiveRange[]
  threads: { threadkey: string, title: string, resCount: number, url?: string }[]
  warnings: string[]
}

const isPageNumber = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 0

/**
 * A getArchive result as Siki uses it: unusable ranges and threads are dropped with a
 * warning, and the page defaults to the one asked for.
 */
export function checkArchivePage(value: ArchivePage, requested: number): CheckedArchive {
  const warnings: string[] = []
  if (!value || typeof value !== 'object') return { page: requested, ranges: [], threads: [], warnings: ['getArchive did not return an object'] }
  let page = requested
  if (value.page !== undefined) {
    if (isPageNumber(value.page)) page = value.page
    else warnings.push(`invalid page ${JSON.stringify(value.page)}`)
  }
  const ranges: ArchiveRange[] = []
  const seen = new Set<number>()
  if (!Array.isArray(value.ranges)) warnings.push('ranges is not an array')
  else value.ranges.forEach((r, i) => {
    const label = typeof r?.label === 'string' ? r.label.replace(/[\r\n]+/g, ' ').trim() : ''
    if (!isPageNumber(r?.page)) return warnings.push(`range ${i}: invalid page ${JSON.stringify(r?.page)}`)
    if (!label || label.length > 100) return warnings.push(`range ${i}: label must be 1 to 100 characters`)
    if (seen.has(r.page)) return warnings.push(`range ${i}: duplicate page ${r.page}`)
    seen.add(r.page)
    ranges.push({ page: r.page, label })
  })
  if (ranges.length && !seen.has(page)) warnings.push(`page ${page} is not one of the ranges`)
  const threads: CheckedArchive['threads'] = []
  if (!Array.isArray(value.threads)) warnings.push('threads is not an array')
  else value.threads.forEach((row, i) => {
    if (!isSafeThreadKey(row?.threadkey)) return warnings.push(`thread ${i}: invalid threadkey ${JSON.stringify(row?.threadkey)}`)
    if (typeof row.title !== 'string' || !row.title.trim()) return warnings.push(`thread ${i}: empty title`)
    const url = httpUrl(row.url)
    if (row.url !== undefined && !url) warnings.push(`thread ${i}: url is not an http(s) URL`)
    threads.push({
      threadkey: row.threadkey,
      title: row.title.replace(/[\r\n]+/g, ' ').trim(),
      resCount: Number.isInteger(row.resCount) && row.resCount >= 0 ? row.resCount : 0,
      ...(url ? { url } : {}),
    })
  })
  return { page, ranges, threads, warnings }
}
