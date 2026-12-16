import type { SitePlugin } from './types'

export * from './types'
export * from './errors'
export * from './manifest'
export * from './convert'
export * from './numbering'
export * from './anchor'
export * from './date'
export * from './fetch'
export * from './registry'
export * from './post'

/** Identity function that gives a plugin definition its types. */
export function defineSitePlugin<T extends SitePlugin>(plugin: T): T {
  return plugin
}
