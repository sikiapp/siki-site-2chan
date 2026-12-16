import { onDomains } from './fetch'
import type { BrowserErrorOptions } from './types'

export type SitePluginErrorCode = 'not_found' | 'gone' | 'unchanged' | 'browser'

const CODES: SitePluginErrorCode[] = ['not_found', 'gone', 'unchanged', 'browser']

/** An outcome a plugin reports to Siki by throwing; created through ctx.errors. */
export class SitePluginError extends Error {
  code: SitePluginErrorCode
  url?: string
  done?: string
  constructor(code: SitePluginErrorCode, message?: string, extra?: { url?: string, done?: string }) {
    super(message || code)
    this.name = 'SitePluginError'
    this.code = code
    if (extra?.url !== undefined) this.url = extra.url
    if (extra?.done !== undefined) this.done = extra.done
  }
}

/** Checks by shape, so an error from another copy of this module is recognized. */
export function sitePluginErrorCode(e: unknown): SitePluginErrorCode | undefined {
  const code = (e as SitePluginError)?.code
  return (e as Error)?.name === 'SitePluginError' && CODES.includes(code) ? code : undefined
}

const httpsOnDomains = (value: unknown, domains: string[]): value is string => {
  if (typeof value !== 'string') return false
  try {
    const u = new URL(value)
    return u.protocol === 'https:' && onDomains(u.hostname, domains)
  } catch { return false }
}

/**
 * Checks a `browser` error thrown by a plugin. `url` is undefined when it is not an https
 * URL on the plugin's domains; an unusable `done` is dropped with a warning.
 */
export function checkBrowserError(e: unknown, domains: string[]): { url?: string, done?: string, message: string, warnings: string[] } {
  const warnings: string[] = []
  const err = e as SitePluginError
  const rawMessage = typeof err?.message === 'string' && err.message !== 'browser' ? err.message.trim() : ''
  const message = rawMessage || 'ブラウザで確認してください'
  if (!httpsOnDomains(err?.url, domains)) {
    warnings.push(`browser error URL must be https on the plugin's domains: ${JSON.stringify(err?.url)}`)
    return { message, warnings }
  }
  let done: string | undefined
  if (err.done !== undefined) {
    if (httpsOnDomains(err.done, domains)) done = err.done
    else warnings.push(`browser error done must be an https URL on the plugin's domains: ${JSON.stringify(err.done)}`)
  }
  return { url: err.url, done, message, warnings }
}

export const siteErrors = {
  notFound: (message?: string) => new SitePluginError('not_found', message),
  gone: (message?: string) => new SitePluginError('gone', message),
  unchanged: () => new SitePluginError('unchanged'),
  browser: (url: string, opts?: BrowserErrorOptions) => new SitePluginError('browser', opts?.message, { url, done: opts?.done }),
}
