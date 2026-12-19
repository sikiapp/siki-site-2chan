// Siki site plugin for ふたば☆ちゃんねる (2chan.net).
//
//   https://<server>.2chan.net/<board>/[futaba.htm]             → board <server>_<board>
//   https://<server>.2chan.net/<board>/res/<n>.htm[#sd<No>]     → thread <n> [post No.]
//
// Keys and numbering follow the built-in interpreter, so its logs (site 2chan.net, board
// <server>_<board>, thread <n>) continue: the thread's first post sits at position 1 and
// shows as 0 (siki.thread.numberFrom: 0), each reply sits after it by the site's reply
// number (rsc), and every post carries its No. as postId (#sd<No> URLs).
//
// Reading: the catalog (futaba.php?mode=cat, with the cxyl cookie the built-in sent so the
// site lists every thread), the first post from the thread's page (res/<n>.htm, Shift_JIS),
// and the replies from futaba.php?mode=json&res=<n> (UTF-8), which also gives the そうだね
// counts, when the thread expires and whether it is full. The first post is kept in the
// store so an update need not read the page again.
// Quotes: a quoted line (>text) that repeats a line of an earlier post, No.<n> of an earlier
// post and >file.jpg of an earlier post's file link to that post (postAnchor); >>n means
// nothing on futaba (siki.thread.numberAnchors: false).
// Writing: futaba.php?guid=on in Shift_JIS multipart with the built-in interpreter's
// fields; そうだね is sd.php; deleting a post and asking for deletion (del.php) are actions.

import type {
  ActionInput, ActionResult, BoardInfo, BoardMenuCategory, BoardMenuEntry, BoardRef, FetchResult, MultipartPart, Post,
  PostContext, PostDraft, PostFile, PostResult, SiteContext, SitePlugin, SiteRef, ThreadDraft, ThreadFetchOptions,
  ThreadPage, ThreadRef, ThreadRow, VoteResult,
} from '@romtenma/siki-site-plugin-sdk'
import { postAnchor } from '@romtenma/siki-site-plugin-sdk/anchor'

export const DOMAIN = '2chan.net'
const ENCODING = 'cp932'
/** The catalog layout the built-in asked for: 20 columns of 1000 rows, so every thread is listed. */
export const CATALOG_COOKIE = 'cxyl=20x1000x50x0x0'
/** The largest upload the site's form declares (MAX_FILE_SIZE). */
export const MAX_FILE_SIZE = 8192000
/** Threads on the b boards (二次元裏) stop at 1000 replies, as the built-in had it. */
const B_THREAD_LIMIT = 1000
const DEFAULT_NONAME = 'としあき'

const SERVER_RE = /^[a-z0-9]{1,16}$/
const BOARD_RE = /^[A-Za-z0-9]{1,24}$/
/** First-level paths that are not boards. */
const NOT_BOARDS = new Set(['bin', 'script', 'src', 'thumb', 'cat', 'res', 'css', 'js', 'img', 'image', 'images'])
const KEY_RE = /^\d{1,12}$/
const POST_NO_RE = /^\d{1,12}$/

// ---------------------------------------------------------------- references

export type BoardKey = { server: string, board: string }

/** `may_b` → may.2chan.net, b. */
export function splitBoard(key: string): BoardKey | undefined {
  const m = /^([a-z0-9]+)_([A-Za-z0-9]+)$/.exec(key)
  if (!m || !SERVER_RE.test(m[1]) || !BOARD_RE.test(m[2]) || NOT_BOARDS.has(m[2].toLowerCase())) return undefined
  return { server: m[1], board: m[2] }
}

const hostOf = (k: BoardKey) => `${k.server}.${DOMAIN}`
const originOf = (k: BoardKey) => `https://${hostOf(k)}`
export const BBSMENU_URL = `https://www.${DOMAIN}/bbsmenu.html`
export const boardUrl = (k: BoardKey) => `${originOf(k)}/${k.board}/`
export const threadPageUrl = (k: BoardKey, key: string) => `${originOf(k)}/${k.board}/res/${key}.htm`
export const threadJsonUrl = (k: BoardKey, key: string) => `${originOf(k)}/${k.board}/futaba.php?mode=json&res=${key}`
export const catalogUrl = (k: BoardKey) => `${originOf(k)}/${k.board}/futaba.php?mode=cat`
export const postUrl = (k: BoardKey) => `${originOf(k)}/${k.board}/futaba.php?guid=on`

function boardOf(ref: SiteRef): BoardKey {
  const k = splitBoard(ref.board)
  if (!k) throw new Error(`not a futaba board: ${ref.board}`)
  return k
}

function threadOf(ref: ThreadRef): BoardKey & { key: string } {
  if (!KEY_RE.test(ref.threadkey)) throw new Error(`not a futaba thread: ${ref.threadkey}`)
  return { ...boardOf(ref), key: ref.threadkey }
}

function resolveUrl(url: URL): SiteRef | null {
  const host = url.hostname.toLowerCase()
  const m = /^([a-z0-9]+)\.2chan\.net$/.exec(host)
  if (!m || !SERVER_RE.test(m[1])) return null
  const server = m[1]
  const parts = url.pathname.split('/').filter(Boolean)
  if (!parts.length || !BOARD_RE.test(parts[0]) || NOT_BOARDS.has(parts[0].toLowerCase())) return null
  const board = `${server}_${parts[0]}`
  const refHost = `${server}.${DOMAIN}`
  if (parts.length === 3 && parts[1] === 'res') {
    const t = /^(\d{1,12})\.html?$/.exec(parts[2])
    if (!t) return null
    const ref: ThreadRef = { type: 'thread', host: refHost, board, threadkey: t[1] }
    const hash = url.hash.replace(/^#/, '')
    const no = /^(?:sd|delcheck)(\d{1,12})$/.exec(hash)
    // #<n> is the position Siki itself writes (the first post is 0).
    const pos = /^(\d{1,6})$/.exec(hash)
    if (no) ref.postId = no[1]
    else if (pos) ref.res = parseInt(pos[1], 10) + 1
    return ref
  }
  if (parts.length === 1 || (parts.length === 2 && /^(?:futaba\.(?:html?|php)|\d+\.html?|[\w-]*enter\.html?)$/.test(parts[1]))) {
    return { type: 'board', host: refHost, board }
  }
  return null
}

function buildUrl(ref: SiteRef): string {
  const k = boardOf(ref)
  if (ref.type === 'board') return boardUrl(k)
  const base = threadPageUrl(k, ref.threadkey)
  if (ref.postId && POST_NO_RE.test(ref.postId)) return `${base}#sd${ref.postId}`
  if (ref.res) return `${base}#${ref.res - 1}`
  return base
}

// ---------------------------------------------------------------- text

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

/** Plain text of an HTML fragment. */
export function decodeText(html: string): string {
  return html.replace(/<[^>]*>/g, '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all
    }
    return ENTITIES[e.toLowerCase()] ?? all
  })
}

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()

/** A line of a body as quotes repeat it: its text without tags, entities left as they are. */
const lineKey = (line: string) => line.replace(/<[^>]*>/g, '').trim()

/** Uploader file names (あぷ、あぷ小、nijibox) become their URLs, as the built-in did. */
const UPLOADERS: Record<string, string> = {
  fu: 'https://dec.2chan.net/up2/src/',
  f: 'https://dec.2chan.net/up/src/',
  su: 'http://www.nijibox5.com/futabafiles/tubu/src/',
  sa: 'http://www.nijibox6.com/futabafiles/001/src/',
  sp: 'http://www.nijibox2.com/futabafiles/003/src/',
  sz: 'http://www.nijibox5.com/futabafiles/big/src/',
  ss: 'http://www.nijibox5.com/futabafiles/kobin/src/',
}
const UPLOADER_RE = /(?<!\/)(?:(fu)(\d{5,})|(su|sp|ss|sa|sz|f)(\d{5,7}))(\.(?:a?png|webm|mov|mp4|m4a|webp|jpe?g|gif|zip|html?|bmp|wmv|rar|txt))/g

export function linkUploads(html: string, onFile?: (name: string) => void): string {
  return html.replace(UPLOADER_RE, (_all, fu, fuDigits, other, otherDigits, ext) => {
    const kind: string = fu || other
    const name = `${kind}${fuDigits || otherDigits}${ext}`
    onFile?.(name)
    return UPLOADERS[kind] + name
  })
}

const MEDIA_QUOTE_RE = /&gt;(\d+\.(?:jpe?g|mp\d|m4a|png|wav|webp|webm|gif))/g
const POST_NO_TEXT_RE = /(?<!&gt;&gt;)No\.(\d{1,12})/g
const JUMP_LINK_RE = /<a href="(?:\/bin\/jump\.php\?)?(https?:[^"]*)"[^<>]*>[^<>]*<\/a>/g
const MARK_SPLIT_RE = /(<siki-res num="\d+">[\s\S]*?<\/siki-res>)/

/** Applies `fn` to the parts of `html` outside postAnchor marks. */
function outsideMarks(html: string, fn: (s: string) => string): string {
  return html.split(MARK_SPLIT_RE).map((part, i) => i % 2 ? part : fn(part)).join('')
}

/** What earlier posts of a thread offer to quotes: their lines, No. and files. */
export class QuoteIndex {
  lines = new Map<string, number>()
  posts = new Map<string, number>()
  files = new Map<string, number>()

  /** Records a post's lines (first post wins), its No. and its files. */
  add(num: number, lines: string[], no: string | undefined, files: string[]) {
    for (const line of lines) {
      const key = lineKey(line)
      if (key && !this.lines.has(key)) this.lines.set(key, num)
    }
    if (no && !this.posts.has(no)) this.posts.set(no, num)
    for (const f of files) if (!this.files.has(f)) this.files.set(f, num)
  }
}

/**
 * A post body as Siki shows it (the built-in's datify): quote lines in <q>, quotes of
 * earlier posts marked as anchors, uploader names and the attached file as URLs.
 * Records the post in `index` for the posts after it.
 */
export function shapeBody(com: string, num: number, no: string | undefined, fileUrl: string | undefined, fileNames: string[], index: QuoteIndex): string {
  let body = com.replace(/&#0*39;/g, "'").replace(/&#0*44;/g, ',').replace(/&#0*126;/g, '~')
  body = body.replace(/<font color="([^"]*)">(\d+ \(\d+\))<\/font>/g, '<span style="color:$1">$2</span>')
  body = body.replace(/<font[^>]*>(.*?)<\/font>/gi, '<q>$1</q>')
  const lines = body.split(/\s*<br\s*\/?>\s*/i)
  const files = [...fileNames]
  const shaped = lines.map(line => {
    let b = line
    const quote = /<q>&gt;\s*(.*?)\s*<\/q>/.exec(b)
    if (quote) {
      const target = index.lines.get(lineKey(quote[1]))
      // The site's own quote color shows the ">" (q::before); an unknown quote stays text.
      b = target ? `<q>${postAnchor(target, quote[1])}</q>` : b.replace(/<q>(.*?)<\/q>/, '$1')
    }
    return outsideMarks(b, part => {
      let s = linkUploads(part, name => files.push(name))
      s = s.replace(POST_NO_TEXT_RE, (all, n: string) => {
        const target = index.posts.get(n)
        return target ? postAnchor(target, `No.${n}`) : all
      })
      s = s.replace(MEDIA_QUOTE_RE, (all, name: string) => {
        const target = index.files.get(name)
        return target ? postAnchor(target, name) : all
      })
      return s.replace(JUMP_LINK_RE, '$1')
    })
  })
  index.add(num, lines, no, files)
  let html = shaped.join('<br>')
  if (fileUrl) html = html ? `${html}<br>${fileUrl}` : fileUrl
  return html
}

// ---------------------------------------------------------------- reading

async function get(ctx: SiteContext, url: string, encoding: string, headers?: Record<string, string>): Promise<FetchResult> {
  const res = await ctx.fetch(url, { encoding, ...(headers ? { headers } : {}) })
  if (res.status === 404) throw ctx.errors.notFound(`${url}: 404`)
  if (res.status !== 200) throw new Error(`HTTP ${res.status}: ${url}`)
  return res
}

async function getBoardInfo(ref: BoardRef, ctx: SiteContext): Promise<BoardInfo> {
  const k = boardOf(ref)
  const info: BoardInfo = { noname: DEFAULT_NONAME }
  if (k.board === 'b') info.threadLimit = B_THREAD_LIMIT
  const res = await ctx.fetch(`${boardUrl(k)}futaba.htm`, { encoding: ENCODING })
  if (res.status !== 200) return info
  const title = /<title>([^<>]+?)(?:(?:＠|@)ふたば)?<\/title>/.exec(res.text)
  if (title) {
    const t = oneLine(decodeText(title[1]))
    // The b boards share a title; the server tells them apart, as the board menu names them.
    if (t) info.title = t === '二次元裏' ? `${t}(${k.server})` : t
  }
  const noname = /<span class="cnm">(名無し|としあき)\s*<\/span>/.exec(res.text)
  if (noname) info.noname = noname[1]
  return info
}

/** The catalog's rows: <td><a href='res/<n>.htm'><img src='/b/cat/<time>s.jpg'></a><br><small>title</small><br><font>count</font></td>. */
export function parseCatalog(html: string, k: BoardKey): ThreadRow[] {
  const rows: ThreadRow[] = []
  const seen = new Set<string>()
  for (const cell of html.split(/<td\b/i).slice(1)) {
    const key = /<a href=['"]?res\/(\d{1,12})\.html?['"]?/.exec(cell)?.[1]
    const small = /<small>([^<]*)<\/small>/.exec(cell)
    const count = /<font[^>]*>(\d+)<\/font>/.exec(cell)
    if (!key || !count || seen.has(key)) continue
    seen.add(key)
    // Long titles end in a URL the catalog cuts; keep what comes before it, as the built-in did.
    // The site's default layout (without the cookie) shows no titles on some boards.
    const title = small ? oneLine(decodeText(small[1])).replace(/(^.{8}.*?)https?:\/\/.*/, '$1') || '本文無し' : `No.${key}`
    const row: ThreadRow = { threadkey: key, title, resCount: (parseInt(count[1], 10) || 0) + 1 }
    const img = /<img[^>]*?src=['"]([^'"]+)['"]/.exec(cell)?.[1]
    if (img) {
      const time = /(\d{10,13})s?\.\w+$/.exec(img)?.[1]
      if (time) row.createdAt = time.length === 13 ? parseInt(time, 10) : parseInt(time, 10) * 1000
      const path = img.replace('/cat/', '/thumb/')
      row.thumbnail = /^https?:\/\//.test(path) ? path : `${originOf(k)}${path.startsWith('/') ? '' : '/'}${path}`
    }
    rows.push(row)
  }
  return rows
}

async function getThreadList(ref: BoardRef, ctx: SiteContext): Promise<ThreadRow[]> {
  const k = boardOf(ref)
  // Lower case: Siki merges a cookie header of that name with the session's cookies.
  const res = await get(ctx, catalogUrl(k), ENCODING, { cookie: CATALOG_COOKIE })
  return parseCatalog(res.text, k)
}

/** The site's date `26/12/16(水)21:00:22` in milliseconds. */
function siteDate(text: string, ctx: SiteContext): number | undefined {
  const m = /(\d{2})\/(\d{2})\/(\d{2})\([^)]*\)(\d{2}):(\d{2}):(\d{2})/.exec(text)
  if (!m) return undefined
  return ctx.date.parse(`20${m[1]}/${m[2]}/${m[3]} ${m[4]}:${m[5]}:${m[6]}`, 'yyyy/MM/dd HH:mm:ss')
}

/** ID:x is the poster ID; IP:x the address the site shows (IP表示 threads and boards). */
function idAndHost(...texts: (string | undefined)[]): { id?: string, host?: string } {
  const out: { id?: string, host?: string } = {}
  for (const t of texts) {
    if (!t) continue
    const id = /(?:^|\s)ID:(\S+)/.exec(t)?.[1]
    const ip = /(?:^|\s)IP:(\S+)/.exec(t)?.[1]
    if (id && !out.id) out.id = id
    if (ip && !out.host) out.host = ip
  }
  return out
}

/** The first post as the thread's page shows it, with what quotes of it need. */
export type FirstPost = { post: Post, title: string, com: string, fileUrl?: string, fileNames: string[] }

export function parseFirstPost(html: string, k: BoardKey, key: string, ctx: SiteContext): FirstPost | undefined {
  const start = html.indexOf('<div class="thre"')
  if (start < 0) return undefined
  const end = html.indexOf('</blockquote>', start)
  if (end < 0) return undefined
  const block = html.slice(start, end + '</blockquote>'.length)
  const span = (cls: string) => new RegExp(`<span class="${cls}">([\\s\\S]*?)<\\/span>`).exec(block)?.[1] ?? ''
  const nameHtml = span('cnm')
  const cnw = span('cnw')
  const mail = /href="mailto:([^"]*)"/.exec(nameHtml)?.[1] ?? /href="mailto:([^"]*)"/.exec(cnw)?.[1] ?? ''
  const name = oneLine(nameHtml.replace(/<[^>]*>/g, ''))
  const subject = oneLine(decodeText(span('csb')))
  const com = (/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/.exec(block)?.[1] ?? '').replace(/\r?\n/g, '')
  const src = new RegExp(`href=["']((?:(?:https?:)?//[^/"']+)?/${k.board}/src/([^"'/]+))["']`).exec(block)
  const fileUrl = !src ? undefined : src[1].startsWith('//') ? `https:${src[1]}` : src[1].startsWith('/') ? `${originOf(k)}${src[1]}` : src[1]
  const fileNames: string[] = []
  if (src) {
    fileNames.push(src[2])
    const thumb = /src=['"][^'"]*\/thumb\/([^'"/]+)['"]/.exec(block)?.[1]
    if (thumb) fileNames.push(thumb)
  }
  const info = cnw.replace(/<[^>]*>/g, ' ')
  const { id, host } = idAndHost(info)
  const post: Post = { num: 1, name, body: '', postId: key }
  if (mail) post.mail = decodeText(mail)
  if (subject) post.subject = subject
  const postedAt = siteDate(info, ctx)
  if (postedAt !== undefined) post.postedAt = postedAt
  if (id) post.id = id
  if (host) post.host = host
  // Lines join with a space (the built-in interpreter ran them together).
  let title = oneLine(decodeText(com.replace(/<br\s*\/?>/gi, ' ')))
  if (!title || title === '本文無し') title = subject || oneLine(decodeText(/<title>([^<]*)<\/title>/.exec(html)?.[1] ?? '')) || title
  return { post, title, com, fileUrl, fileNames }
}

type FutabaReply = {
  now?: string, name?: string, email?: string, sub?: string, com?: string, ext?: string, tim?: string,
  fsize?: number, del?: string, host?: string, id?: string, rsc?: number, src?: string, thumb?: string,
}
type FutabaThread = { res?: Record<string, FutabaReply> | FutabaReply[], sd?: Record<string, string>, dielong?: string, maxres?: string }

const EPOCH_RE = /1970/

/** The first post, kept per thread so an update can quote it and refresh its そうだね. */
const firstKey = (k: BoardKey, key: string) => `first:${k.server}_${k.board}:${key}`
const FIRST_INDEX = 'first-index'
/** Kept firsts: futaba threads live hours to days. */
const FIRST_KEEP_MS = 7 * 24 * 3600 * 1000
const FIRST_KEEP_MAX = 500

async function keepFirst(ctx: SiteContext, k: BoardKey, key: string, first: FirstPost) {
  const now = Date.now()
  const name = firstKey(k, key)
  const index = ((await ctx.store.get<[string, number][]>(FIRST_INDEX)) ?? []).filter(([n]) => n !== name)
  index.push([name, now])
  const keep = index.filter(([, at]) => now - at < FIRST_KEEP_MS).slice(-FIRST_KEEP_MAX)
  for (const [n] of index) if (!keep.some(([m]) => m === n)) await ctx.store.delete(n)
  await ctx.store.set(name, first)
  await ctx.store.set(FIRST_INDEX, keep)
}

async function readFirst(ctx: SiteContext, k: BoardKey, key: string, fresh: boolean): Promise<FirstPost | undefined> {
  if (!fresh) {
    const kept = await ctx.store.get<FirstPost>(firstKey(k, key))
    if (kept?.post?.num === 1) return kept
  }
  const res = await ctx.fetch(threadPageUrl(k, key), { encoding: ENCODING })
  if (res.status !== 200) return undefined
  const first = parseFirstPost(res.text, k, key, ctx)
  if (first) await keepFirst(ctx, k, key, first)
  return first
}

function replyPost(no: string, r: FutabaReply, num: number, k: BoardKey, sd: Record<string, string>, index: QuoteIndex, ctx: SiteContext): Post {
  const fileNames: string[] = []
  let fileUrl: string | undefined
  if (r.fsize && r.tim && r.ext) {
    fileUrl = r.src ? `${originOf(k)}${r.src}` : `${originOf(k)}/${k.board}/src/${r.tim}${r.ext}`
    fileNames.push(`${r.tim}${r.ext}`)
    const thumb = r.thumb?.split('/').pop()
    if (thumb) fileNames.push(thumb)
  }
  const post: Post = { num, name: r.name ?? '', body: shapeBody(r.com ?? '', num, no, fileUrl, fileNames, index), postId: no }
  if (r.email) post.mail = r.email
  if (r.sub) post.subject = r.sub
  const tim = r.tim && /^\d{13}$/.test(r.tim) ? parseInt(r.tim, 10) : undefined
  const postedAt = tim ?? siteDate(r.now ?? '', ctx)
  if (postedAt !== undefined) post.postedAt = postedAt
  else if (r.now) post.dateText = decodeText(r.now)
  const { id, host } = idAndHost(r.id, r.now)
  if (id) post.id = id
  const shownHost = r.host || host
  if (shownHost) post.host = shownHost
  if (r.del === 'del') post.isolated = true
  const votes = parseInt(sd[no] ?? '', 10)
  if (Number.isFinite(votes)) post.votes = { up: votes }
  return post
}

/** Replies in the site's order, numbered after the first post by their reply number. */
function repliesOf(data: FutabaThread): [string, FutabaReply, number][] {
  const res = data.res
  const entries: [string, FutabaReply][] = Array.isArray(res) ? [] : Object.entries(res ?? {})
  return entries.map(([no, r], i) => [no, r, Number.isInteger(r.rsc) && (r.rsc as number) >= 1 ? (r.rsc as number) + 1 : i + 2])
}

async function getThread(ref: ThreadRef, opts: ThreadFetchOptions, ctx: SiteContext): Promise<ThreadPage> {
  const t = threadOf(ref)
  const res = await ctx.fetch(threadJsonUrl(t, t.key), { encoding: 'utf8' })
  let data: FutabaThread | undefined
  if (res.status === 200) {
    try { data = JSON.parse(res.text) } catch { /* below */ }
  }
  // A thread the site no longer has expires in 1970. A thread without replies has no res
  // either, but a real expiry.
  const dead = !data || typeof data !== 'object' || !data.dielong || EPOCH_RE.test(data.dielong)
  if (dead) {
    if (res.status !== 200 && res.status !== 404) throw new Error(`HTTP ${res.status}: ${threadJsonUrl(t, t.key)}`)
    throw opts.knownCount > 0 ? ctx.errors.gone('スレッドは落ちました') : ctx.errors.notFound('スレッドがありません')
  }
  const thread = data as FutabaThread
  const first = await readFirst(ctx, t, t.key, opts.knownCount === 0 || opts.retry)
  if (!first && opts.knownCount === 0) throw new Error(`スレッドのページを読めませんでした: ${threadPageUrl(t, t.key)}`)
  const sd = thread.sd && typeof thread.sd === 'object' ? thread.sd : {}
  const index = new QuoteIndex()
  const posts: Post[] = []
  if (first) {
    const post: Post = { ...first.post, body: shapeBody(first.com, 1, t.key, first.fileUrl, first.fileNames, index) }
    const votes = parseInt(sd[t.key] ?? '', 10)
    if (Number.isFinite(votes)) post.votes = { up: votes }
    posts.push(post)
  }
  for (const [no, r, num] of repliesOf(thread)) posts.push(replyPost(no, r, num, t, sd, index, ctx))
  const page: ThreadPage = { posts }
  if (first) page.title = first.title
  // A full thread takes no more replies (上限1000レスに達しました).
  if (thread.maxres) page.archived = true
  const expires = thread.dielong && !EPOCH_RE.test(thread.dielong) ? Date.parse(thread.dielong) : NaN
  if (Number.isFinite(expires) && expires > 0) page.expiresAt = expires
  return page
}

// ---------------------------------------------------------------- writing

const base64 = (data: Uint8Array) => Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString('base64')

/** The fields the built-in sent, in its order (Shift_JIS; the request layer adds the boundary). */
export function postParts(t: BoardKey & { key?: string }, draft: PostDraft, subject: string): MultipartPart[] {
  const reply = !!t.key
  const parts: MultipartPart[] = []
  const add = (name: string, value: string) => parts.push({ name, value })
  add('mode', 'regist')
  add('baseform', draft.drawing ? base64(draft.drawing.data) : '')
  add('scsz', '1366x768x24')
  if (reply) add('resto', t.key as string)
  else add('chrenc', '文字')
  add('name', draft.name)
  add('email', draft.mail)
  add('sub', subject)
  add('com', draft.message)
  add('pwd', draft.deletePassword ?? '')
  add('js', 'on')
  if (reply) add('key', t.key as string)
  const file: PostFile | undefined = draft.files?.[0]
  if (file) {
    parts.push({ name: 'upfile', file })
    add('MAX_FILE_SIZE', String(MAX_FILE_SIZE))
  }
  if (reply) add('responsemode', 'ajax')
  return parts
}

/** The site's answer to a post (the built-in's error_capture). */
export function postResult(text: string, k: BoardKey): PostResult {
  let posted = false
  let error: string | undefined
  let postId: string | undefined
  let thread: string | undefined
  for (const line of text.split(/\r?\n/)) {
    if (line === 'ok' || /<title>書きこみました。<\/title>/.test(line)) posted = true
    if (/^\{"status":"ok"/.test(line)) {
      posted = true
      try {
        const j = JSON.parse(line)
        const no = String(j.thisno ?? '')
        if (POST_NO_RE.test(no)) postId = no
      } catch { /* posted all the same */ }
    }
    const red = /<div align=center><font color=red size=5><b>(.*?)(?:<br>)+<a.*?>リロード<\/a>/.exec(line)
    if (red && !error) error = decodeText(red[1])
    if (/<body>.*?スレッド<font.*?>(.*?)<\/font>に切り替えます/.test(line)) posted = true
    const restricted = /<body>(書き込み規制中です)<\/body>/.exec(line)
    if (restricted && !error) error = restricted[1]
    const created = /URL=res\/(\d{1,12})\.htm/.exec(line)
    if (created) thread = created[1]
  }
  if (posted) {
    const result: PostResult = { status: 'posted' }
    if (postId) result.postId = postId
    if (thread) result.thread = { type: 'thread', host: hostOf(k), board: `${k.server}_${k.board}`, threadkey: thread }
    return result
  }
  if (!error) {
    // The ajax mode answers an error as one line of text.
    const line = text.split(/\r?\n/).map(l => oneLine(decodeText(l))).find(Boolean)
    error = line || '書き込めませんでした'
  }
  return { status: 'error', message: error }
}

async function send(ctx: PostContext, t: BoardKey & { key?: string }, draft: PostDraft, subject: string): Promise<PostResult> {
  const referer = t.key ? threadPageUrl(t, t.key) : boardUrl(t)
  const res = await ctx.send(postUrl(t), {
    method: 'POST',
    headers: { referer, 'upgrade-insecure-requests': '1', accept: '*/*' },
    body: postParts(t, draft, subject),
    encoding: ENCODING,
  })
  if (res.status >= 400) return { status: 'error', message: `HTTP ${res.status}` }
  const result = postResult(res.text, t)
  if (result.status === 'error') ctx.log.warn(`post refused: ${result.message}`)
  return result
}

async function reply(ref: ThreadRef, draft: PostDraft, ctx: PostContext): Promise<PostResult> {
  return send(ctx, threadOf(ref), draft, '')
}

async function createThread(ref: BoardRef, draft: ThreadDraft, ctx: PostContext): Promise<PostResult> {
  return send(ctx, boardOf(ref), draft, draft.subject)
}

function postNoOf(ref: ThreadRef): string {
  if (!ref.postId || !POST_NO_RE.test(ref.postId)) throw new Error('レスの番号（No.）が分かりません')
  return ref.postId
}

async function vote(ref: ThreadRef, _kind: 'up' | 'down', ctx: PostContext): Promise<VoteResult> {
  const t = threadOf(ref)
  const no = postNoOf(ref)
  const res = await ctx.send(`${originOf(t)}/sd.php?${t.board}.${no}`, { method: 'GET' })
  const count = res.text.trim()
  if (res.status !== 200 || !/^\d+$/.test(count)) throw new Error(oneLine(decodeText(count)) || `HTTP ${res.status}`)
  return { count: parseInt(count, 10) }
}

async function runAction(action: string, ref: ThreadRef, ctx: PostContext, input: ActionInput = {}): Promise<ActionResult> {
  const t = threadOf(ref)
  const no = postNoOf(ref)
  let res: FetchResult
  if (action === 'delete' || action === 'delete-image') {
    res = await ctx.send(postUrl(t), {
      method: 'POST',
      headers: { referer: threadPageUrl(t, t.key) },
      body: { [no]: 'delete', responsemode: 'ajax', mode: 'usrdel', pwd: input.deletePassword ?? '', onlyimgdel: action === 'delete-image' ? 'on' : '' },
      encoding: ENCODING,
    })
  } else if (action === 'del') {
    res = await ctx.send(`${originOf(t)}/del.php`, {
      method: 'POST',
      headers: { referer: threadPageUrl(t, t.key) },
      body: { mode: 'post', b: t.board, d: no, reason: '110', responsemode: 'ajax' },
      encoding: ENCODING,
    })
  } else {
    throw new Error(`unknown action ${action}`)
  }
  if (res.status >= 400) throw new Error(`HTTP ${res.status}`)
  const text = oneLine(decodeText(res.text))
  // The site answers ok when it is done; anything else is its reason, shown as it is.
  if (text === 'ok') return { message: action === 'del' ? '削除依頼をしました' : action === 'delete' ? 'レスを削除しました' : '画像を削除しました', reload: action !== 'del' }
  return { message: text || '応答がありませんでした' }
}

/**
 * Parses 2chan.net's bbsmenu.html into BBSMenu categories.
 * Disambiguates 二次元裏 boards by server name (e.g. 二次元裏(may)) and adds 二次元裏(img) next to may.
 */
export function parseBoardMenu(html: string): BoardMenuCategory[] {
  const categories: BoardMenuCategory[] = []
  const seen = new Set<string>()
  let currentCategory = 'ふたば☆ちゃんねる'
  let currentBoards: BoardMenuEntry[] = []
  const flush = () => {
    if (currentBoards.length) {
      categories.push({ category: currentCategory, boards: currentBoards })
      currentBoards = []
    }
  }
  const tokenRe = /<b\b[^>]*>([\s\S]*?)<\/b>|<a\b[^>]*\bhref\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s<>]+))[^>]*>([\s\S]*?)<\/a>/gi
  for (const m of html.matchAll(tokenRe)) {
    if (m[1] !== undefined) {
      const cat = oneLine(decodeText(m[1]))
      if (cat && !/^ふたば/.test(cat)) {
        flush()
        currentCategory = cat
      }
      continue
    }
    const rawHref = (m[2] ?? m[3] ?? m[4] ?? '').trim()
    const rawTitle = oneLine(decodeText(m[5] ?? ''))
    if (!rawHref || !rawTitle) continue
    let parsedUrl: URL
    try {
      parsedUrl = new URL(rawHref.startsWith('//') ? `https:${rawHref}` : rawHref, BBSMENU_URL)
    } catch {
      continue
    }
    const ref = resolveUrl(parsedUrl)
    if (!ref || ref.type !== 'board') continue
    const k = splitBoard(ref.board)
    if (!k) continue
    let title = rawTitle
    if (title === '二次元裏') {
      if (k.server === 'may' && !seen.has('img_b')) {
        seen.add('img_b')
        currentBoards.push({ title: '二次元裏(img)', url: boardUrl({ server: 'img', board: 'b' }) })
      }
      title = `二次元裏(${k.server})`
    }
    if (seen.has(ref.board)) continue
    seen.add(ref.board)
    currentBoards.push({ title, url: boardUrl(k) })
  }
  flush()
  return categories
}

async function getBoards(ctx: SiteContext): Promise<BoardMenuCategory[]> {
  const res = await get(ctx, BBSMENU_URL, ENCODING)
  return parseBoardMenu(res.text)
}

const plugin: SitePlugin = {
  resolveUrl,
  buildUrl,
  getBoards,
  getBoardInfo,
  getThreadList,
  getThread,
  post: { reply, createThread, vote, runAction },
}

export default plugin
