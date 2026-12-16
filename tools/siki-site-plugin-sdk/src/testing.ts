// Test helpers for plugin authors: a ctx that answers from fixtures, and runners that
// carry plugin results through the same checks and line conversion Siki applies.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { checkArchivePage, checkRef, toDatText, toSubjectText } from './convert'
import { siteErrors } from './errors'
import { checkFetchRequest, checkSendRequest } from './fetch'
import { checkActionResult, checkPostResult, checkVoteResult } from './post'
import { parseLocalDate } from './date'
import { validateManifest, type ManifestResult } from './manifest'
import {
  SITE_PLUGIN_API_LEVEL, SITE_PLUGIN_API_VERSION,
  type ActionInput, type ArchivePage, type BoardRef, type FetchInit, type FetchResult, type PostContext, type PostDraft, type SendInit, type SiteContext,
  type SitePlugin, type SiteRef, type ThreadDraft, type ThreadFetchOptions, type ThreadPage, type ThreadRef, type ThreadRow, type VoteKind,
} from './types'

export type MockResponse = string | { status?: number, text?: string, headers?: Record<string, string>, url?: string }
/** A route answers ctx.fetch and ctx.send; a key "POST https://…" answers only that method of ctx.send. */
export type MockRoute = MockResponse | ((url: string, init: FetchInit | SendInit) => MockResponse | Promise<MockResponse>)

export type TestContextOptions = {
  /** URL → response. A string is a 200 response body. Unlisted URLs answer 404. */
  routes?: Record<string, MockRoute>
  /** Initial ctx.store contents. */
  store?: Record<string, unknown>
  plugin?: { id: string, version: string }
  /** Reference time for date fields a pattern omits. */
  now?: Date | number
  /** The plugin's domains, which ctx.send may write to. */
  domains?: string[]
  /** ctx.hostApiLevel, to test a plugin on an older Siki. Defaults to this SDK's level. */
  hostApiLevel?: number
}

export type TestContext = PostContext & {
  requests: { url: string, init: FetchInit }[]
  /** ctx.send calls, in order. */
  sends: { url: string, init: SendInit }[]
  logs: { level: string, args: unknown[] }[]
  storeData(): Record<string, unknown>
}

const roundTrip = <T>(v: T): T => v === undefined ? v : JSON.parse(JSON.stringify(v))

/** A copy of a send's init; file bytes in a multipart body stay bytes. */
function copySend(init: SendInit): SendInit {
  if (!Array.isArray(init.body)) return roundTrip(init)
  const { body, ...rest } = init
  const parts = body.map(p => 'file' in p ? { name: p.name, file: { ...p.file, data: Uint8Array.from(p.file.data) } } : { ...p })
  return { ...roundTrip(rest), body: parts }
}

export function createTestContext(opts: TestContextOptions = {}): TestContext {
  const requests: TestContext['requests'] = []
  const sends: TestContext['sends'] = []
  const logs: TestContext['logs'] = []
  const data: Record<string, unknown> = roundTrip(opts.store ?? {})
  const routes = opts.routes ?? {}
  const log = (level: string) => (...args: unknown[]) => { logs.push({ level, args }) }
  return {
    plugin: opts.plugin ?? { id: 'test', version: '0.0.0' },
    hostApiVersion: SITE_PLUGIN_API_VERSION,
    hostApiLevel: opts.hostApiLevel ?? SITE_PLUGIN_API_LEVEL,
    requests,
    sends,
    logs,
    storeData: () => roundTrip(data),
    log: { debug: log('debug'), info: log('info'), warn: log('warn'), error: log('error') },
    errors: siteErrors,
    date: { parse: (text, format) => parseLocalDate(text, format, opts.now ?? new Date()) },
    store: {
      async get(key) { return roundTrip(data[key]) as any },
      async set(key, value) { data[key] = value === undefined ? null : roundTrip(value) },
      async delete(key) { delete data[key] },
    },
    async fetch(url: string, init: FetchInit = {}): Promise<FetchResult> {
      checkFetchRequest(url, init)
      requests.push({ url, init })
      return answer(routes[url], url, init)
    },
    async send(url: string, init: SendInit): Promise<FetchResult> {
      // Without domains any host passes, so a test can leave them out.
      let host = ''
      try { host = new URL(url).hostname } catch { /* checkSendRequest reports it */ }
      checkSendRequest(url, init, opts.domains ?? [host])
      sends.push({ url, init: copySend(init) })
      return answer(routes[`${init.method} ${url}`] ?? routes[url], url, init)
    },
  }
}

async function answer(route: MockRoute | undefined, url: string, init: FetchInit | SendInit): Promise<FetchResult> {
  const a = typeof route === 'function' ? await route(url, init) : route
  if (a === undefined) return { status: 404, url, headers: {}, text: '' }
  if (typeof a === 'string') return { status: 200, url, headers: {}, text: a }
  return { status: a.status ?? 200, url: a.url ?? url, headers: a.headers ?? {}, text: a.text ?? '' }
}

/** Reads and validates the package.json in `dir`. */
export function readManifest(dir: string): ManifestResult {
  return validateManifest(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')))
}

/**
 * Runs resolveUrl as Siki does. `error` explains why Siki would ignore the result:
 * a host outside `domains`, or a board or thread key it cannot store.
 */
export async function runResolveUrl(plugin: SitePlugin, url: string, ctx: SiteContext, domains: string[]) {
  const ref: SiteRef | null = await plugin.resolveUrl(new URL(url), ctx)
  return { ref, error: ref ? checkRef(ref, domains) : undefined }
}

/** Runs getThreadList and returns the subject lines Siki would parse. */
export async function runThreadList(plugin: SitePlugin, ref: BoardRef, ctx: SiteContext) {
  const rows: ThreadRow[] = await plugin.getThreadList(ref, ctx)
  return { rows, ...toSubjectText(rows) }
}

/** Runs getThread and returns the dat text Siki would parse. */
export async function runThread(plugin: SitePlugin, ref: ThreadRef, ctx: SiteContext, opts: Partial<ThreadFetchOptions> = {}) {
  const page: ThreadPage = await plugin.getThread(ref, { knownCount: 0, retry: false, ...opts }, ctx)
  return { page, ...toDatText(page) }
}

/**
 * Runs getArchive and checks the result as Siki does: `page`, `ranges` and `threads` are
 * what the past-log warehouse would show, `warnings` what Siki would drop.
 */
export async function runArchive(plugin: SitePlugin, ref: BoardRef, ctx: SiteContext, page = 0) {
  if (!plugin.getArchive) throw new Error('the plugin has no getArchive')
  const value: ArchivePage = await plugin.getArchive(ref, page, ctx)
  return { value, ...checkArchivePage(value, page) }
}

const draftOf = (d: Partial<PostDraft>): PostDraft => ({ name: '', mail: '', message: '', confirmed: false, ...d })

/**
 * Runs post.reply and checks the result as Siki does. `domains` (for the URLs in the
 * result) defaults to the reference's host; `warnings` lists what Siki would drop.
 */
export async function runReply(plugin: SitePlugin, ref: ThreadRef, ctx: TestContext, draft: Partial<PostDraft> = {}, domains?: string[]) {
  if (!plugin.post?.reply) throw new Error('the plugin has no post.reply')
  const value = await plugin.post.reply(ref, draftOf(draft), ctx)
  return checkPostResult(value, domains ?? [ref.host])
}

/** Runs post.createThread and checks the result as Siki does. */
export async function runCreateThread(plugin: SitePlugin, ref: BoardRef, ctx: TestContext, draft: Partial<ThreadDraft> = {}, domains?: string[]) {
  if (!plugin.post?.createThread) throw new Error('the plugin has no post.createThread')
  const value = await plugin.post.createThread(ref, { subject: '', ...draftOf(draft) }, ctx)
  return checkPostResult(value, domains ?? [ref.host])
}

/** Runs post.vote; `count` is the number Siki would show after `shown`, or undefined. */
export async function runVote(plugin: SitePlugin, ref: ThreadRef, kind: VoteKind, ctx: TestContext, shown = 0) {
  if (!plugin.post?.vote) throw new Error('the plugin has no post.vote')
  const warnings: string[] = []
  const count = checkVoteResult(await plugin.post.vote(ref, kind, ctx), shown, warnings)
  return { count, warnings }
}

/**
 * Runs post.runAction; `message` is what Siki would show (`done` when the plugin gives
 * none) and `reload` whether it would re-read the thread. `input` is what the action's
 * declaration has Siki pass (the delete password).
 */
export async function runAction(plugin: SitePlugin, action: string, ref: ThreadRef, ctx: TestContext, done = '完了しました', input: ActionInput = {}) {
  if (!plugin.post?.runAction) throw new Error('the plugin has no post.runAction')
  const warnings: string[] = []
  const result = checkActionResult(await plugin.post.runAction(action, ref, ctx, input), done, warnings)
  return { ...result, warnings }
}
