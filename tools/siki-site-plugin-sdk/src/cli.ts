// siki-site validate [dir]
// siki-site pack [dir] [--out <dir>]
// siki-site registry [index.json] [--verify]
//
// validate checks package.json and loads the built main file.
// pack validates, then writes <id>-<version>.siki-site.zip with package.json, the main
// file, README and LICENSE at the zip root, and prints its sha256.
// registry checks a registry index.json; --verify also downloads every listed zip and
// checks its sha256 and package.json.

import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, isAbsolute, join, relative, resolve } from 'node:path'

import { SDK_HOST_API, checkApi, postSummary, readApiRequirement, validateManifest } from './manifest'
import { postHandlerProblems } from './post'
import { parseRegistry, type Registry } from './registry'
import type { SitePluginManifest } from './types'
import { createZip, readZipFile } from './zip'

const REQUIRED = ['resolveUrl', 'buildUrl', 'getThreadList', 'getThread']

export type CheckResult = { manifest?: SitePluginManifest, errors: string[] }

/** Validates the plugin in `dir` the way Siki loads it. */
export function checkPlugin(dir: string): CheckResult {
  let pkg: unknown
  try {
    pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  } catch (e) {
    return { errors: [`cannot read package.json: ${(e as Error).message}`] }
  }
  const req = readApiRequirement(pkg)
  if (req && checkApi(req, SDK_HOST_API) === 'host_too_old') {
    return { errors: [`this SDK supports apiVersion ${SDK_HOST_API.max} level ${SDK_HOST_API.level}; the plugin needs apiVersion ${req.apiVersion} level ${req.apiLevel}: update the SDK`] }
  }
  const { manifest, errors } = validateManifest(pkg)
  if (!manifest) return { errors }
  const main = resolve(dir, manifest.main)
  if (!existsSync(main)) return { manifest, errors: [`main file not found: ${manifest.main} (build the plugin first)`] }
  try {
    const req = createRequire(join(resolve(dir), 'package.json'))
    // Load the file as it is now, not as an earlier check in this process saw it.
    delete req.cache[req.resolve(main)]
    const mod = req(main)
    const plugin = mod?.default ?? mod
    const missing = REQUIRED.filter(k => typeof plugin?.[k] !== 'function')
    if (missing.length) return { manifest, errors: [`main does not export: ${missing.join(', ')}`] }
    const postProblems = postHandlerProblems(manifest.post, plugin)
    if (postProblems.length) return { manifest, errors: postProblems }
  } catch (e) {
    return { manifest, errors: [`main failed to load: ${(e as Error).message}`] }
  }
  return { manifest, errors: [] }
}

function packageFiles(dir: string, manifest: SitePluginManifest): string[] {
  const extra = readdirSync(dir).filter(f => /^(README|LICEN[CS]E)(\.[\w.]+)?$/i.test(f)).sort()
  const files = ['package.json', manifest.main.replace(/\\/g, '/').replace(/^\.\//, ''), ...extra]
  return [...new Set(files)]
}

export type PackResult = { file: string, sha256: string, size: number, entries: string[] }

export function packPlugin(dir: string, outDir = join(dir, 'release')): PackResult {
  const { manifest, errors } = checkPlugin(dir)
  if (!manifest || errors.length) throw new Error(errors.join('\n'))
  const entries = packageFiles(dir, manifest)
  const zip = createZip(entries.map(name => {
    const file = resolve(dir, name)
    const rel = relative(resolve(dir), file)
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new Error(`file outside the plugin folder: ${name}`)
    return { name, data: readFileSync(file) }
  }))
  mkdirSync(outDir, { recursive: true })
  const file = join(outDir, `${manifest.id}-${manifest.version}.siki-site.zip`)
  writeFileSync(file, zip)
  return { file, sha256: createHash('sha256').update(zip).digest('hex'), size: zip.length, entries }
}

export type Fetch = (url: string) => Promise<{ ok: boolean, status: number, arrayBuffer(): Promise<ArrayBuffer> }>

/** Downloads every listed zip and checks it against the registry entry. */
export async function verifyRegistry(registry: Registry, fetchFn: Fetch): Promise<string[]> {
  const errors: string[] = []
  for (const p of registry.plugins) {
    for (const v of p.versions) {
      const where = `${p.id} ${v.version}`
      try {
        const res = await fetchFn(v.url)
        if (!res.ok) throw new Error(`download failed (HTTP ${res.status}): ${v.url}`)
        const zip = Buffer.from(await res.arrayBuffer())
        const sha256 = createHash('sha256').update(zip).digest('hex')
        if (sha256 !== v.sha256) throw new Error(`sha256 mismatch: listed ${v.sha256}, actual ${sha256}`)
        const pkg = readZipFile(zip, 'package.json')
        if (!pkg) throw new Error('package.json is not at the zip root')
        const { manifest, errors: invalid } = validateManifest(JSON.parse(pkg.toString('utf8')))
        if (!manifest) throw new Error(`invalid package.json: ${invalid.join('; ')}`)
        if (manifest.id !== p.id) throw new Error(`siki.id is ${manifest.id}`)
        if (manifest.version !== v.version) throw new Error(`version is ${manifest.version}`)
        if (manifest.apiVersion !== v.apiVersion) throw new Error(`siki.apiVersion is ${manifest.apiVersion}`)
        if (manifest.apiLevel !== (v.apiLevel ?? 1)) throw new Error(`siki.apiLevel is ${manifest.apiLevel}; list it as the version's apiLevel`)
        const extra = manifest.domains.filter(d => !p.domains.includes(d))
        if (extra.length) throw new Error(`domains not listed in the registry: ${extra.join(', ')}`)
        const unlisted = postSummary(manifest.post).filter(k => !(p.post ?? []).includes(k))
        if (unlisted.length) throw new Error(`writing not listed in the registry's post: ${unlisted.join(', ')}`)
        const main = manifest.main.replace(/\\/g, '/').replace(/^\.\//, '')
        if (!readZipFile(zip, main, 64 * 1024 * 1024)) throw new Error(`main file is missing: ${manifest.main}`)
      } catch (e) {
        errors.push(`${where}: ${(e as Error).message}`)
      }
    }
  }
  return errors
}

const USAGE = 'usage: siki-site validate [dir]\n       siki-site pack [dir] [--out <dir>]\n       siki-site registry [index.json] [--verify]'

export async function main(argv: string[], out = console, deps: { fetch?: Fetch } = {}): Promise<number> {
  const [command, ...rest] = argv
  const outIndex = rest.indexOf('--out')
  const outDir = outIndex >= 0 ? rest[outIndex + 1] : undefined
  const positional = (outIndex >= 0 ? rest.filter((_, i) => i !== outIndex && i !== outIndex + 1) : rest).filter(a => a !== '--verify')
  const dir = resolve(positional[0] ?? '.')
  switch (command) {
    case 'registry': {
      const file = resolve(positional[0] ?? 'index.json')
      let errors: string[]
      let registry: Registry | undefined
      try {
        ({ registry, errors } = parseRegistry(JSON.parse(readFileSync(file, 'utf8')), { strict: true }))
      } catch (e) {
        errors = [`cannot read ${file}: ${(e as Error).message}`]
      }
      if (!errors.length && registry && rest.includes('--verify')) {
        errors = await verifyRegistry(registry, deps.fetch ?? (url => fetch(url)))
      }
      if (errors.length) {
        errors.forEach(e => out.error(`error: ${e}`))
        return 1
      }
      const versions = registry.plugins.reduce((n, p) => n + p.versions.length, 0)
      out.log(`ok: ${registry.plugins.length} plugins, ${versions} versions${rest.includes('--verify') ? ' (downloads verified)' : ''}`)
      return 0
    }
    case 'validate': {
      const { manifest, errors } = checkPlugin(dir)
      if (errors.length) {
        errors.forEach(e => out.error(`error: ${e}`))
        return 1
      }
      out.log(`ok: ${manifest.id} ${manifest.version} (apiVersion ${manifest.apiVersion} level ${manifest.apiLevel}, ${manifest.domains.join(', ')})`)
      return 0
    }
    case 'pack': {
      try {
        const r = packPlugin(dir, outDir ? resolve(outDir) : undefined)
        out.log(`packed: ${r.file}`)
        out.log(`files: ${r.entries.join(', ')}`)
        out.log(`size: ${r.size}`)
        out.log(`sha256: ${r.sha256}`)
        if (process.env.GITHUB_OUTPUT) {
          appendFileSync(process.env.GITHUB_OUTPUT, `file=${r.file}\nname=${basename(r.file)}\nsha256=${r.sha256}\n`)
        }
        return 0
      } catch (e) {
        String((e as Error).message).split('\n').forEach(line => out.error(`error: ${line}`))
        return 1
      }
    }
    default:
      out.error(USAGE)
      return command ? 1 : 0
  }
}
