"use strict";

Object.defineProperty(exports, "__esModule", {
  value: true
});
exports.checkPlugin = checkPlugin;
exports.main = main;
exports.packPlugin = packPlugin;
exports.verifyRegistry = verifyRegistry;
var _nodeCrypto = require("node:crypto");
var _nodeFs = require("node:fs");
var _nodeModule = require("node:module");
var _nodePath = require("node:path");
var _manifest = require("./manifest");
var _post = require("./post");
var _registry = require("./registry");
var _zip = require("./zip");
// siki-site validate [dir]
// siki-site pack [dir] [--out <dir>]
// siki-site registry [index.json] [--verify]
//
// validate checks package.json and loads the built main file.
// pack validates, then writes <id>-<version>.siki-site.zip with package.json, the main
// file, README and LICENSE at the zip root, and prints its sha256.
// registry checks a registry index.json; --verify also downloads every listed zip and
// checks its sha256 and package.json.

const REQUIRED = ['resolveUrl', 'buildUrl', 'getThreadList', 'getThread'];
/** Validates the plugin in `dir` the way Siki loads it. */
function checkPlugin(dir) {
  let pkg;
  try {
    pkg = JSON.parse((0, _nodeFs.readFileSync)((0, _nodePath.join)(dir, 'package.json'), 'utf8'));
  } catch (e) {
    return {
      errors: [`cannot read package.json: ${e.message}`]
    };
  }
  const req = (0, _manifest.readApiRequirement)(pkg);
  if (req && (0, _manifest.checkApi)(req, _manifest.SDK_HOST_API) === 'host_too_old') {
    return {
      errors: [`this SDK supports apiVersion ${_manifest.SDK_HOST_API.max} level ${_manifest.SDK_HOST_API.level}; the plugin needs apiVersion ${req.apiVersion} level ${req.apiLevel}: update the SDK`]
    };
  }
  const {
    manifest,
    errors
  } = (0, _manifest.validateManifest)(pkg);
  if (!manifest) return {
    errors
  };
  const main = (0, _nodePath.resolve)(dir, manifest.main);
  if (!(0, _nodeFs.existsSync)(main)) return {
    manifest,
    errors: [`main file not found: ${manifest.main} (build the plugin first)`]
  };
  try {
    const req = (0, _nodeModule.createRequire)((0, _nodePath.join)((0, _nodePath.resolve)(dir), 'package.json'));
    // Load the file as it is now, not as an earlier check in this process saw it.
    delete req.cache[req.resolve(main)];
    const mod = req(main);
    const plugin = mod?.default ?? mod;
    const missing = REQUIRED.filter(k => typeof plugin?.[k] !== 'function');
    if (missing.length) return {
      manifest,
      errors: [`main does not export: ${missing.join(', ')}`]
    };
    const postProblems = (0, _post.postHandlerProblems)(manifest.post, plugin);
    if (postProblems.length) return {
      manifest,
      errors: postProblems
    };
  } catch (e) {
    return {
      manifest,
      errors: [`main failed to load: ${e.message}`]
    };
  }
  return {
    manifest,
    errors: []
  };
}
function packageFiles(dir, manifest) {
  const extra = (0, _nodeFs.readdirSync)(dir).filter(f => /^(README|LICEN[CS]E)(\.[\w.]+)?$/i.test(f)).sort();
  const files = ['package.json', manifest.main.replace(/\\/g, '/').replace(/^\.\//, ''), ...extra];
  return [...new Set(files)];
}
function packPlugin(dir, outDir = (0, _nodePath.join)(dir, 'release')) {
  const {
    manifest,
    errors
  } = checkPlugin(dir);
  if (!manifest || errors.length) throw new Error(errors.join('\n'));
  const entries = packageFiles(dir, manifest);
  const zip = (0, _zip.createZip)(entries.map(name => {
    const file = (0, _nodePath.resolve)(dir, name);
    const rel = (0, _nodePath.relative)((0, _nodePath.resolve)(dir), file);
    if (!rel || rel.startsWith('..') || (0, _nodePath.isAbsolute)(rel)) throw new Error(`file outside the plugin folder: ${name}`);
    return {
      name,
      data: (0, _nodeFs.readFileSync)(file)
    };
  }));
  (0, _nodeFs.mkdirSync)(outDir, {
    recursive: true
  });
  const file = (0, _nodePath.join)(outDir, `${manifest.id}-${manifest.version}.siki-site.zip`);
  (0, _nodeFs.writeFileSync)(file, zip);
  return {
    file,
    sha256: (0, _nodeCrypto.createHash)('sha256').update(zip).digest('hex'),
    size: zip.length,
    entries
  };
}
/** Downloads every listed zip and checks it against the registry entry. */
async function verifyRegistry(registry, fetchFn) {
  const errors = [];
  for (const p of registry.plugins) {
    for (const v of p.versions) {
      const where = `${p.id} ${v.version}`;
      try {
        const res = await fetchFn(v.url);
        if (!res.ok) throw new Error(`download failed (HTTP ${res.status}): ${v.url}`);
        const zip = Buffer.from(await res.arrayBuffer());
        const sha256 = (0, _nodeCrypto.createHash)('sha256').update(zip).digest('hex');
        if (sha256 !== v.sha256) throw new Error(`sha256 mismatch: listed ${v.sha256}, actual ${sha256}`);
        const pkg = (0, _zip.readZipFile)(zip, 'package.json');
        if (!pkg) throw new Error('package.json is not at the zip root');
        const {
          manifest,
          errors: invalid
        } = (0, _manifest.validateManifest)(JSON.parse(pkg.toString('utf8')));
        if (!manifest) throw new Error(`invalid package.json: ${invalid.join('; ')}`);
        if (manifest.id !== p.id) throw new Error(`siki.id is ${manifest.id}`);
        if (manifest.version !== v.version) throw new Error(`version is ${manifest.version}`);
        if (manifest.apiVersion !== v.apiVersion) throw new Error(`siki.apiVersion is ${manifest.apiVersion}`);
        if (manifest.apiLevel !== (v.apiLevel ?? 1)) throw new Error(`siki.apiLevel is ${manifest.apiLevel}; list it as the version's apiLevel`);
        const extra = manifest.domains.filter(d => !p.domains.includes(d));
        if (extra.length) throw new Error(`domains not listed in the registry: ${extra.join(', ')}`);
        const unlisted = (0, _manifest.postSummary)(manifest.post).filter(k => !(p.post ?? []).includes(k));
        if (unlisted.length) throw new Error(`writing not listed in the registry's post: ${unlisted.join(', ')}`);
        const main = manifest.main.replace(/\\/g, '/').replace(/^\.\//, '');
        if (!(0, _zip.readZipFile)(zip, main, 64 * 1024 * 1024)) throw new Error(`main file is missing: ${manifest.main}`);
      } catch (e) {
        errors.push(`${where}: ${e.message}`);
      }
    }
  }
  return errors;
}
const USAGE = 'usage: siki-site validate [dir]\n       siki-site pack [dir] [--out <dir>]\n       siki-site registry [index.json] [--verify]';
async function main(argv, out = console, deps = {}) {
  const [command, ...rest] = argv;
  const outIndex = rest.indexOf('--out');
  const outDir = outIndex >= 0 ? rest[outIndex + 1] : undefined;
  const positional = (outIndex >= 0 ? rest.filter((_, i) => i !== outIndex && i !== outIndex + 1) : rest).filter(a => a !== '--verify');
  const dir = (0, _nodePath.resolve)(positional[0] ?? '.');
  switch (command) {
    case 'registry':
      {
        const file = (0, _nodePath.resolve)(positional[0] ?? 'index.json');
        let errors;
        let registry;
        try {
          ({
            registry,
            errors
          } = (0, _registry.parseRegistry)(JSON.parse((0, _nodeFs.readFileSync)(file, 'utf8')), {
            strict: true
          }));
        } catch (e) {
          errors = [`cannot read ${file}: ${e.message}`];
        }
        if (!errors.length && registry && rest.includes('--verify')) {
          errors = await verifyRegistry(registry, deps.fetch ?? (url => fetch(url)));
        }
        if (errors.length) {
          errors.forEach(e => out.error(`error: ${e}`));
          return 1;
        }
        const versions = registry.plugins.reduce((n, p) => n + p.versions.length, 0);
        out.log(`ok: ${registry.plugins.length} plugins, ${versions} versions${rest.includes('--verify') ? ' (downloads verified)' : ''}`);
        return 0;
      }
    case 'validate':
      {
        const {
          manifest,
          errors
        } = checkPlugin(dir);
        if (errors.length) {
          errors.forEach(e => out.error(`error: ${e}`));
          return 1;
        }
        out.log(`ok: ${manifest.id} ${manifest.version} (apiVersion ${manifest.apiVersion} level ${manifest.apiLevel}, ${manifest.domains.join(', ')})`);
        return 0;
      }
    case 'pack':
      {
        try {
          const r = packPlugin(dir, outDir ? (0, _nodePath.resolve)(outDir) : undefined);
          out.log(`packed: ${r.file}`);
          out.log(`files: ${r.entries.join(', ')}`);
          out.log(`size: ${r.size}`);
          out.log(`sha256: ${r.sha256}`);
          if (process.env.GITHUB_OUTPUT) {
            (0, _nodeFs.appendFileSync)(process.env.GITHUB_OUTPUT, `file=${r.file}\nname=${(0, _nodePath.basename)(r.file)}\nsha256=${r.sha256}\n`);
          }
          return 0;
        } catch (e) {
          String(e.message).split('\n').forEach(line => out.error(`error: ${line}`));
          return 1;
        }
      }
    default:
      out.error(USAGE);
      return command ? 1 : 0;
  }
}