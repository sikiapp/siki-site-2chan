import { getDomain } from 'tldts'
import { onDomains } from './fetch'
import { SITE_PLUGIN_API_LEVEL, SITE_PLUGIN_API_VERSION, SiteAction, SiteLogin, SitePluginManifest, SitePostDrawing, SitePostFiles, SitePostManifest, SitePostQuote, SiteThreadManifest, SiteThreadWindow, VoteKind } from './types'

export const ID_RE = /^[a-z0-9][a-z0-9_-]{1,39}$/
export const DOMAIN_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/
export const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/

export type ManifestResult = { manifest?: SitePluginManifest, errors: string[] }

const isText = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0

/** At most this many sign-in pages. */
export const MAX_LOGINS = 4
const COOKIE_NAME_RE = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,128}$/


/**
 * Whether a sign-in page may be on `host`: one of the plugin's domains, or the same
 * registrable domain as one of them (account.example.com for bbs.example.com). Private
 * suffixes such as github.io count as public, so one github.io site cannot name another.
 */
export function loginHostAllowed(host: string, domains: string[]): boolean {
  if (onDomains(host, domains)) return true
  const site = getDomain(host, { allowPrivateDomains: true })
  return !!site && domains.some(d => getDomain(d, { allowPrivateDomains: true }) === site)
}

export const VOTE_KINDS: VoteKind[] = ['up', 'down']
const POST_KEYS = ['reply', 'createThread', 'votes', 'files', 'deletePassword', 'actions', 'waitSeconds', 'drawing', 'quote']
/** The file types Siki can tell by their content, for siki.post.files. */
export const POST_FILE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'video/webm', 'video/mp4']
/** Largest siki.post.files.maxBytes. */
export const MAX_POST_FILE_BYTES = 100 * 1024 * 1024
export const ACTION_ID_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/
/** At most this many siki.post.actions. */
export const MAX_ACTIONS = 8

function validateFiles(files: unknown, errors: string[]): SitePostFiles | undefined {
  if (!files || typeof files !== 'object' || Array.isArray(files)) {
    errors.push('siki.post.files must be an object')
    return undefined
  }
  const f = files as Record<string, any>
  for (const k of Object.keys(f)) if (k !== 'types' && k !== 'maxBytes') errors.push(`siki.post.files.${k} is not supported`)
  let ok = true
  if (!Array.isArray(f.types) || !f.types.length || f.types.some((t: unknown) => !POST_FILE_TYPES.includes(t as string)) || new Set(f.types).size !== f.types.length) {
    errors.push(`siki.post.files.types must list some of ${POST_FILE_TYPES.join(', ')}`)
    ok = false
  }
  if (!Number.isInteger(f.maxBytes) || f.maxBytes < 1 || f.maxBytes > MAX_POST_FILE_BYTES) {
    errors.push(`siki.post.files.maxBytes must be an integer from 1 to ${MAX_POST_FILE_BYTES}`)
    ok = false
  }
  return ok ? { types: [...f.types], maxBytes: f.maxBytes } : undefined
}

// Siki fills ${…} in menu text from the post, so a plugin's text must not contain it.
const menuText = (v: unknown, max: number): v is string => isText(v) && v.length <= max && !v.includes('${')

function validateActions(actions: unknown, errors: string[]): SiteAction[] | undefined {
  if (!Array.isArray(actions) || !actions.length || actions.length > MAX_ACTIONS) {
    errors.push(`siki.post.actions must list 1 to ${MAX_ACTIONS} actions`)
    return undefined
  }
  const result: SiteAction[] = []
  const ids = new Set<string>()
  actions.forEach((a: Record<string, any>, i) => {
    const at = `siki.post.actions[${i}]`
    if (!a || typeof a !== 'object' || Array.isArray(a)) return void errors.push(`${at} must be an object`)
    for (const k of Object.keys(a)) if (!['id', 'label', 'confirm', 'deletePassword'].includes(k)) errors.push(`${at}.${k} is not supported`)
    if (typeof a.id !== 'string' || !ACTION_ID_RE.test(a.id)) errors.push(`${at}.id must match ${ACTION_ID_RE.source}`)
    else if (ids.has(a.id)) errors.push(`${at}.id "${a.id}" is listed twice`)
    else ids.add(a.id)
    if (!menuText(a.label, 20)) errors.push(`${at}.label must be 1 to 20 characters without "\${"`)
    if (a.confirm !== undefined && !menuText(a.confirm, 200)) errors.push(`${at}.confirm must be 1 to 200 characters without "\${"`)
    const entry: SiteAction = { id: String(a.id), label: String(a.label ?? '').trim() }
    if (a.confirm !== undefined) entry.confirm = String(a.confirm).trim()
    if (a.deletePassword !== undefined) {
      if (typeof a.deletePassword !== 'boolean') errors.push(`${at}.deletePassword must be true or false`)
      else if (a.deletePassword) entry.deletePassword = true
    }
    result.push(entry)
  })
  return result
}

export const MIN_DRAWING_SIZE = 16
export const MAX_DRAWING_SIZE = 2000

function validateDrawing(drawing: unknown, errors: string[]): SitePostDrawing | undefined {
  if (!drawing || typeof drawing !== 'object' || Array.isArray(drawing)) {
    errors.push('siki.post.drawing must be an object')
    return undefined
  }
  const d = drawing as Record<string, any>
  for (const k of Object.keys(d)) if (k !== 'width' && k !== 'height') errors.push(`siki.post.drawing.${k} is not supported`)
  const size = (v: unknown) => Number.isInteger(v) && (v as number) >= MIN_DRAWING_SIZE && (v as number) <= MAX_DRAWING_SIZE
  if (!size(d.width) || !size(d.height)) {
    errors.push(`siki.post.drawing.width and height must be integers from ${MIN_DRAWING_SIZE} to ${MAX_DRAWING_SIZE}`)
    return undefined
  }
  return { width: d.width, height: d.height }
}

// One line, short, and nothing Siki would fill in (${…}).
const quoteText = (v: unknown): v is string => typeof v === 'string' && v.length >= 1 && v.length <= 20 && !/[\r\n]/.test(v) && !v.includes('${')

function validateQuote(quote: unknown, errors: string[]): SitePostQuote | undefined {
  if (!quote || typeof quote !== 'object' || Array.isArray(quote)) {
    errors.push('siki.post.quote must be an object')
    return undefined
  }
  const q = quote as Record<string, any>
  for (const k of Object.keys(q)) if (k !== 'reply' && k !== 'line') errors.push(`siki.post.quote.${k} is not supported`)
  let ok = true
  const fields = typeof q.reply === 'string' ? (q.reply.match(/\{(num|postId)\}/g) ?? []).length : 0
  if (!quoteText(q.reply) || fields !== 1) {
    errors.push('siki.post.quote.reply must be 1 to 20 characters on one line with one {num} or {postId}')
    ok = false
  }
  if (q.line !== undefined && !quoteText(q.line)) {
    errors.push('siki.post.quote.line must be 1 to 20 characters on one line')
    ok = false
  }
  if (!ok) return undefined
  return q.line === undefined ? { reply: q.reply } : { reply: q.reply, line: q.line }
}

function validatePost(post: unknown, errors: string[]): SitePostManifest | undefined {
  if (post === undefined) return undefined
  if (!post || typeof post !== 'object' || Array.isArray(post)) {
    errors.push('siki.post must be an object')
    return undefined
  }
  const p = post as Record<string, any>
  for (const k of Object.keys(p)) if (!POST_KEYS.includes(k)) errors.push(`siki.post.${k} is not supported`)
  const result: SitePostManifest = {}
  for (const k of ['reply', 'createThread'] as const) {
    if (p[k] === undefined) continue
    if (typeof p[k] !== 'boolean') errors.push(`siki.post.${k} must be true or false`)
    else result[k] = p[k]
  }
  if (p.votes !== undefined) {
    if (!Array.isArray(p.votes) || !p.votes.length || p.votes.some((v: unknown) => !VOTE_KINDS.includes(v as VoteKind)) || new Set(p.votes).size !== p.votes.length) {
      errors.push('siki.post.votes must list "up" and/or "down"')
    } else result.votes = [...p.votes]
  }
  if (p.files !== undefined) {
    const files = validateFiles(p.files, errors)
    if (files) result.files = files
    if (!p.reply && !p.createThread) errors.push('siki.post.files needs reply or createThread')
  }
  if (p.deletePassword !== undefined) {
    if (typeof p.deletePassword !== 'boolean') errors.push('siki.post.deletePassword must be true or false')
    else {
      result.deletePassword = p.deletePassword
      if (p.deletePassword && !p.reply && !p.createThread) errors.push('siki.post.deletePassword needs reply or createThread')
    }
  }
  if (p.actions !== undefined) {
    const actions = validateActions(p.actions, errors)
    if (actions) result.actions = actions
  }
  if (p.drawing !== undefined) {
    const drawing = validateDrawing(p.drawing, errors)
    if (drawing) result.drawing = drawing
    if (!p.reply && !p.createThread) errors.push('siki.post.drawing needs reply or createThread')
  }
  if (p.quote !== undefined) {
    const quote = validateQuote(p.quote, errors)
    if (quote) result.quote = quote
    if (!p.reply && !p.createThread) errors.push('siki.post.quote needs reply or createThread')
  }
  if (p.waitSeconds !== undefined) {
    if (!Number.isInteger(p.waitSeconds) || p.waitSeconds < 0 || p.waitSeconds > 3600) errors.push('siki.post.waitSeconds must be an integer from 0 to 3600')
    else result.waitSeconds = p.waitSeconds
  }
  if (!result.reply && !result.createThread && !result.votes && !result.actions) errors.push('siki.post must allow reply, createThread, votes or actions')
  return result
}

/** The writing a manifest declares, as the registry lists it. */
const THREAD_KEYS = ['partial', 'window', 'slip', 'numberAnchors', 'numberFrom']
export const THREAD_WINDOW_MIN_SIZE = 500
export const THREAD_WINDOW_MAX_SIZE = 20000
export const THREAD_WINDOW_MIN_STEP = 100

function validateThreadWindow(win: unknown, errors: string[]): SiteThreadWindow | undefined {
  if (!win || typeof win !== 'object' || Array.isArray(win)) {
    errors.push('siki.thread.window must be an object')
    return undefined
  }
  const w = win as Record<string, any>
  for (const k of Object.keys(w)) if (k !== 'size' && k !== 'step') errors.push(`siki.thread.window.${k} is not supported`)
  let ok = true
  const sizeOk = Number.isInteger(w.size) && w.size >= THREAD_WINDOW_MIN_SIZE && w.size <= THREAD_WINDOW_MAX_SIZE
  if (!sizeOk) {
    errors.push(`siki.thread.window.size must be an integer from ${THREAD_WINDOW_MIN_SIZE} to ${THREAD_WINDOW_MAX_SIZE}`)
    ok = false
  }
  const maxStep = sizeOk ? w.size : THREAD_WINDOW_MAX_SIZE
  if (!Number.isInteger(w.step) || w.step < THREAD_WINDOW_MIN_STEP || w.step > maxStep) {
    errors.push(`siki.thread.window.step must be an integer from ${THREAD_WINDOW_MIN_STEP} to ${sizeOk ? 'size' : THREAD_WINDOW_MAX_SIZE}`)
    ok = false
  }
  return ok ? { size: w.size, step: w.step } : undefined
}

function validateThread(thread: unknown, errors: string[]): SiteThreadManifest | undefined {
  if (thread === undefined) return undefined
  if (!thread || typeof thread !== 'object' || Array.isArray(thread)) {
    errors.push('siki.thread must be an object')
    return undefined
  }
  const t = thread as Record<string, any>
  for (const k of Object.keys(t)) if (!THREAD_KEYS.includes(k)) errors.push(`siki.thread.${k} is not supported`)
  if (t.partial !== undefined && typeof t.partial !== 'boolean') errors.push('siki.thread.partial must be true or false')
  if (t.slip !== undefined && typeof t.slip !== 'boolean') errors.push('siki.thread.slip must be true or false')
  if (t.numberAnchors !== undefined && typeof t.numberAnchors !== 'boolean') errors.push('siki.thread.numberAnchors must be true or false')
  if (t.numberFrom !== undefined && t.numberFrom !== 0 && t.numberFrom !== 1) errors.push('siki.thread.numberFrom must be 0 or 1')
  let window: SiteThreadWindow | undefined
  if (t.window !== undefined) {
    window = validateThreadWindow(t.window, errors)
    if (!t.partial) errors.push('siki.thread.window needs partial: true')
  }
  const result: SiteThreadManifest = {}
  if (t.partial === true) {
    result.partial = true
    if (window) result.window = window
  }
  if (t.slip === true) result.slip = true
  if (t.numberAnchors === false) result.numberAnchors = false
  if (t.numberFrom === 0) result.numberFrom = 0
  return Object.keys(result).length ? result : undefined
}

export function postSummary(post: SitePostManifest | undefined): string[] {
  if (!post) return []
  return [post.reply && 'reply', post.createThread && 'createThread', post.files && 'files', post.votes && 'votes', post.actions && 'actions']
    .filter((k): k is string => !!k)
}

function validateLogin(login: unknown, domains: string[], errors: string[]): SiteLogin[] | undefined {
  if (login === undefined) return undefined
  if (!Array.isArray(login) || login.length === 0 || login.length > MAX_LOGINS) {
    errors.push(`siki.login must list 1 to ${MAX_LOGINS} sign-in pages`)
    return undefined
  }
  const result: SiteLogin[] = []
  login.forEach((l: Record<string, any>, i) => {
    const at = `siki.login[${i}]`
    if (!l || typeof l !== 'object') return void errors.push(`${at} must be an object`)
    if (!isText(l.label) || l.label.length > 40) errors.push(`${at}.label must be 1 to 40 characters`)
    let url: URL | undefined
    try { url = new URL(l.url) } catch { /* reported below */ }
    if (!url || url.protocol !== 'https:' || !loginHostAllowed(url.hostname, domains)) errors.push(`${at}.url must be an https URL on one of siki.domains or the same registrable domain`)
    if (l.cookie !== undefined && !(typeof l.cookie === 'string' && COOKIE_NAME_RE.test(l.cookie))) errors.push(`${at}.cookie must be a cookie name`)
    if (l.cookieValue !== undefined) {
      if (l.cookie === undefined) errors.push(`${at}.cookieValue needs cookie`)
      let valid = typeof l.cookieValue === 'string' && l.cookieValue.length > 0 && l.cookieValue.length <= 200
      if (valid) try { new RegExp(l.cookieValue) } catch { valid = false }
      if (!valid) errors.push(`${at}.cookieValue must be a regular expression of at most 200 characters`)
    }
    const entry: SiteLogin = { label: String(l.label ?? '').trim(), url: String(l.url ?? '') }
    if (l.cookie !== undefined) entry.cookie = l.cookie
    if (l.cookieValue !== undefined) entry.cookieValue = l.cookieValue
    result.push(entry)
  })
  return result
}

/**
 * Validates a plugin's package.json. `reservedIds` lists ids the host already uses,
 * such as built-in interpreter keys. Check the plugin against the host first
 * (checkApi): a plugin for a newer host may use keys this check does not know.
 */
export function validateManifest(pkg: unknown, reservedIds: Iterable<string> = [], levels: Record<string, number> = MANIFEST_KEY_LEVELS): ManifestResult {
  const errors: string[] = []
  const p = pkg as Record<string, any>
  const s = p?.siki as Record<string, any>
  if (!p || typeof p !== 'object') return { errors: ['package.json is not an object'] }
  if (!s || typeof s !== 'object') return { errors: ['"siki" field is missing'] }
  if (s.type !== 'site') errors.push('siki.type must be "site"')

  const reserved = new Set(reservedIds)
  if (!isText(s.id) || !ID_RE.test(s.id)) errors.push('siki.id must match ^[a-z0-9][a-z0-9_-]{1,39}$')
  else if (s.id.startsWith('siki') || reserved.has(s.id)) errors.push(`siki.id "${s.id}" is reserved`)

  if (!Number.isInteger(s.apiVersion) || s.apiVersion < 1) errors.push('siki.apiVersion must be a positive integer')
  const apiLevel = s.apiLevel ?? 1
  if (!Number.isInteger(apiLevel) || apiLevel < 1) errors.push('siki.apiLevel must be a positive integer')
  else for (const [key, level] of requiredApiLevels(s, levels)) {
    if (apiLevel < level) errors.push(`${key} needs siki.apiLevel ${level} or later`)
  }
  if (!isText(s.title)) errors.push('siki.title is required')
  if (s.description !== undefined && typeof s.description !== 'string') errors.push('siki.description must be a string')
  for (const k of ['homepage', 'repository']) {
    if (s[k] !== undefined && !(isText(s[k]) && /^https?:\/\//.test(s[k]))) errors.push(`siki.${k} must be an http(s) URL`)
  }

  if (!Array.isArray(s.domains) || s.domains.length === 0) errors.push('siki.domains must list at least one domain')
  else for (const d of s.domains) {
    if (typeof d !== 'string' || !DOMAIN_RE.test(d)) errors.push(`siki.domains has an invalid domain: ${JSON.stringify(d)}`)
  }
  if (Array.isArray(s.domains) && new Set(s.domains).size !== s.domains.length) errors.push('siki.domains has duplicates')
  const post = validatePost(s.post, errors)
  const thread = validateThread(s.thread, errors)
  const login = validateLogin(s.login, Array.isArray(s.domains) ? s.domains.filter((d: unknown) => typeof d === 'string') : [], errors)

  if (!isText(p.version) || !SEMVER_RE.test(p.version)) errors.push('version must be semver')
  const main = p.main ?? 'index.js'
  if (!isText(main) || /^(?:[\\/]|[A-Za-z]:)/.test(main) || main.split(/[\\/]/).includes('..')) {
    errors.push('main must be a relative path inside the plugin folder')
  }

  if (errors.length) return { errors }
  const manifest: SitePluginManifest = {
    id: s.id, apiVersion: s.apiVersion, apiLevel, title: s.title.trim(), description: s.description,
    domains: [...s.domains], homepage: s.homepage, repository: s.repository,
    version: p.version, main,
  }
  if (login) manifest.login = login
  if (post) manifest.post = post
  if (thread) manifest.thread = thread
  return { errors, manifest }
}

export type ApiCompatibility = 'ok' | 'host_too_old' | 'plugin_too_old'

/** The apiVersion range and the level of apiVersion SITE_PLUGIN_API_VERSION a host runs. */
export type HostApi = { min: number, max: number, level: number }

/** This SDK's own API, as a host built from it runs. */
export const SDK_HOST_API: HostApi = { min: 1, max: SITE_PLUGIN_API_VERSION, level: SITE_PLUGIN_API_LEVEL }

/** What a plugin needs from the host. apiLevel defaults to 1. */
export type ApiRequirement = { apiVersion: number, apiLevel?: number }

/**
 * Whether a host can run a plugin. The level counts within the host's own apiVersion: a
 * plugin for an older apiVersion the host still runs needs nothing newer than that line.
 */
export function checkApi(req: ApiRequirement, host: HostApi): ApiCompatibility {
  const level = req.apiLevel ?? 1
  if (req.apiVersion > host.max) return 'host_too_old'
  if (req.apiVersion < host.min) return 'plugin_too_old'
  if (req.apiVersion === host.max && level > host.level) return 'host_too_old'
  return 'ok'
}

/**
 * The id and API a package.json asks for, read leniently so a host can tell a plugin for
 * a newer Siki before validateManifest reports keys it does not know. undefined when the
 * apiVersion or apiLevel cannot be read; validateManifest names the problem.
 */
export function readApiRequirement(pkg: unknown): (ApiRequirement & { id?: string }) | undefined {
  const s = (pkg as Record<string, any>)?.siki
  if (!s || typeof s !== 'object') return undefined
  const apiLevel = s.apiLevel ?? 1
  if (!Number.isInteger(s.apiVersion) || s.apiVersion < 1 || !Number.isInteger(apiLevel) || apiLevel < 1) return undefined
  return { apiVersion: s.apiVersion, apiLevel, ...(typeof s.id === 'string' && ID_RE.test(s.id) ? { id: s.id } : {}) }
}

/**
 * The manifest keys added after level 1, by path ("post.drawing", "login[].icon"), with
 * the level that added them. When a release adds a manifest key, list it here so that a
 * plugin using it must declare that siki.apiLevel and older Siki refuses it as too new.
 */
export const MANIFEST_KEY_LEVELS: Record<string, number> = {}

/** Each key of `levels` the manifest's siki field uses, with its level. */
export function requiredApiLevels(siki: Record<string, any>, levels: Record<string, number> = MANIFEST_KEY_LEVELS): [string, number][] {
  const used = (value: any, parts: string[]): boolean => {
    if (!parts.length) return value !== undefined
    if (!value || typeof value !== 'object') return false
    const [head, ...rest] = parts
    if (head.endsWith('[]')) {
      const list = value[head.slice(0, -2)]
      return Array.isArray(list) && list.some(item => used(item, rest))
    }
    return used(value[head], rest)
  }
  return Object.entries(levels)
    .filter(([key]) => used(siki, key.split('.')))
    .map(([key, level]): [string, number] => [`siki.${key}`, level])
}
