"use strict";

Object.defineProperty(exports, "__esModule", {
  value: true
});
exports.REGISTRY_VERSION = exports.POST_SUMMARY_KEYS = exports.PLUGIN_ASSET_SUFFIX = void 0;
exports.compareSemver = compareSemver;
exports.parseGitHubRepository = parseGitHubRepository;
exports.parseRegistry = parseRegistry;
exports.pickVersion = pickVersion;
var _manifest = require("./manifest");
// The registry index (index.json) that lists reviewed site plugins.
// See docs/Site_Plugin_V1_Plan.md §8.1.

/** What a registry entry may say a plugin writes (siki.post, summarized by postSummary). */
const POST_SUMMARY_KEYS = exports.POST_SUMMARY_KEYS = ['reply', 'createThread', 'files', 'votes', 'actions'];
/**
 * A summary value a later release may add. Siki lists an entry whose post names one it
 * does not know (and says it writes); the registry's CI accepts only POST_SUMMARY_KEYS.
 */
const POST_SUMMARY_VALUE_RE = /^[a-z][A-Za-z0-9]{0,39}$/;
const REGISTRY_VERSION = exports.REGISTRY_VERSION = 1;
/** Name every release asset of a site plugin ends with. */
const PLUGIN_ASSET_SUFFIX = exports.PLUGIN_ASSET_SUFFIX = '.siki-site.zip';
const isText = (v, max = 200) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
const isHttps = v => {
  if (!isText(v, 2048)) return false;
  try {
    return new URL(v).protocol === 'https:';
  } catch {
    return false;
  }
};

/** Splits a GitHub repository URL into owner and name. */
function parseGitHubRepository(url) {
  const m = /^https:\/\/github\.com\/([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?(?:\/[^?#]*)?(?:[?#].*)?$/.exec(String(url).trim());
  if (!m || m[2] === '.' || m[2] === '..') return;
  return {
    owner: m[1],
    repo: m[2]
  };
}
function checkVersion(v, where, errors) {
  const before = errors.length;
  if (!v || typeof v !== 'object') {
    errors.push(`${where}: not an object`);
    return;
  }
  if (!isText(v.version, 64) || !_manifest.SEMVER_RE.test(v.version)) errors.push(`${where}: version must be semver`);
  if (!Number.isInteger(v.apiVersion) || v.apiVersion < 1) errors.push(`${where}: apiVersion must be a positive integer`);
  if (v.apiLevel !== undefined && (!Number.isInteger(v.apiLevel) || v.apiLevel < 1)) errors.push(`${where}: apiLevel must be a positive integer`);
  if (!isHttps(v.url)) errors.push(`${where}: url must be an https URL`);
  if (typeof v.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(v.sha256)) errors.push(`${where}: sha256 must be 64 lowercase hex digits`);
  if (v.published !== undefined && !isText(v.published, 64)) errors.push(`${where}: published must be a string`);
  if (errors.length > before) return;
  return {
    version: v.version,
    apiVersion: v.apiVersion,
    ...(v.apiLevel !== undefined ? {
      apiLevel: v.apiLevel
    } : {}),
    url: v.url,
    sha256: v.sha256,
    published: v.published
  };
}
function checkPlugin(p, where, errors, strict) {
  const before = errors.length;
  if (!p || typeof p !== 'object') {
    errors.push(`${where}: not an object`);
    return;
  }
  const name = isText(p.id, 64) ? `${where} (${p.id})` : where;
  if (!isText(p.id, 64) || !_manifest.ID_RE.test(p.id) || p.id.startsWith('siki')) errors.push(`${name}: invalid id`);
  if (!isText(p.title)) errors.push(`${name}: title is required`);
  if (p.description !== undefined && (typeof p.description !== 'string' || p.description.length > 1000)) errors.push(`${name}: description must be a string`);
  if (!Array.isArray(p.domains) || !p.domains.length || p.domains.some(d => typeof d !== 'string' || !_manifest.DOMAIN_RE.test(d))) {
    errors.push(`${name}: domains must list valid domains`);
  }
  if (!isHttps(p.repository) || !parseGitHubRepository(p.repository)) errors.push(`${name}: repository must be a GitHub repository URL`);
  if (!isText(p.author, 100)) errors.push(`${name}: author is required`);
  const summaryValue = k => strict ? POST_SUMMARY_KEYS.includes(k) : typeof k === 'string' && POST_SUMMARY_VALUE_RE.test(k);
  if (p.post !== undefined && (!Array.isArray(p.post) || !p.post.length || !p.post.every(summaryValue) || new Set(p.post).size !== p.post.length)) {
    errors.push(`${name}: post must list some of ${POST_SUMMARY_KEYS.join(', ')}`);
  }
  const versions = [];
  if (!Array.isArray(p.versions) || !p.versions.length) errors.push(`${name}: versions must not be empty`);else p.versions.forEach((v, i) => {
    const checked = checkVersion(v, `${name} versions[${i}]`, errors);
    if (checked) versions.push(checked);
  });
  if (new Set(versions.map(v => v.version)).size !== versions.length) errors.push(`${name}: duplicate version`);
  if (errors.length > before) return;
  return {
    id: p.id,
    title: p.title.trim(),
    description: p.description,
    domains: [...p.domains],
    repository: p.repository,
    author: p.author.trim(),
    versions,
    ...(p.post ? {
      post: [...p.post]
    } : {})
  };
}
/**
 * Validates index.json. The host lists the valid entries; the registry's CI treats any
 * error as a failure.
 */
function parseRegistry(input, opts = {}) {
  const r = input;
  if (!r || typeof r !== 'object') return {
    errors: ['index.json is not an object']
  };
  if (r.registryVersion !== REGISTRY_VERSION) return {
    errors: [`unsupported registryVersion: ${JSON.stringify(r.registryVersion)}`]
  };
  if (!Array.isArray(r.plugins)) return {
    errors: ['plugins must be an array']
  };
  const errors = [];
  const plugins = [];
  const ids = new Set();
  r.plugins.forEach((p, i) => {
    const checked = checkPlugin(p, `plugins[${i}]`, errors, !!opts.strict);
    if (!checked) return;
    if (ids.has(checked.id)) {
      errors.push(`plugins[${i}] (${checked.id}): duplicate id`);
      return;
    }
    ids.add(checked.id);
    plugins.push(checked);
  });
  return {
    registry: {
      registryVersion: REGISTRY_VERSION,
      plugins
    },
    errors
  };
}
const prerelease = v => v.replace(/\+.*$/, '').split('-').slice(1).join('-');

/** Orders semver strings; build metadata is ignored. */
function compareSemver(a, b) {
  const core = v => v.replace(/[-+].*$/, '').split('.').map(Number);
  const [x, y] = [core(a), core(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  const [pa, pb] = [prerelease(a), prerelease(b)];
  if (pa === pb) return 0;
  if (!pa) return 1;
  if (!pb) return -1;
  const sa = pa.split('.'),
    sb = pb.split('.');
  for (let i = 0; i < Math.max(sa.length, sb.length); i++) {
    if (sa[i] === undefined) return -1;
    if (sb[i] === undefined) return 1;
    if (sa[i] === sb[i]) continue;
    const na = /^\d+$/.test(sa[i]),
      nb = /^\d+$/.test(sb[i]);
    if (na && nb) return Number(sa[i]) < Number(sb[i]) ? -1 : 1;
    if (na !== nb) return na ? -1 : 1;
    return sa[i] < sb[i] ? -1 : 1;
  }
  return 0;
}

/** The newest version the host can run, or undefined. */
function pickVersion(plugin, host) {
  return plugin.versions.filter(v => (0, _manifest.checkApi)(v, host) === 'ok').sort((a, b) => compareSemver(b.version, a.version))[0];
}