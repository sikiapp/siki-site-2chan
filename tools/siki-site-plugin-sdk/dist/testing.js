"use strict";

Object.defineProperty(exports, "__esModule", {
  value: true
});
exports.createTestContext = createTestContext;
exports.readManifest = readManifest;
exports.runAction = runAction;
exports.runArchive = runArchive;
exports.runCreateThread = runCreateThread;
exports.runReply = runReply;
exports.runResolveUrl = runResolveUrl;
exports.runThread = runThread;
exports.runThreadList = runThreadList;
exports.runVote = runVote;
var _nodeFs = require("node:fs");
var _nodePath = require("node:path");
var _convert = require("./convert");
var _errors = require("./errors");
var _fetch = require("./fetch");
var _post = require("./post");
var _date = require("./date");
var _manifest = require("./manifest");
var _types = require("./types");
// Test helpers for plugin authors: a ctx that answers from fixtures, and runners that
// carry plugin results through the same checks and line conversion Siki applies.

/** A route answers ctx.fetch and ctx.send; a key "POST https://…" answers only that method of ctx.send. */

const roundTrip = v => v === undefined ? v : JSON.parse(JSON.stringify(v));

/** A copy of a send's init; file bytes in a multipart body stay bytes. */
function copySend(init) {
  if (!Array.isArray(init.body)) return roundTrip(init);
  const {
    body,
    ...rest
  } = init;
  const parts = body.map(p => 'file' in p ? {
    name: p.name,
    file: {
      ...p.file,
      data: Uint8Array.from(p.file.data)
    }
  } : {
    ...p
  });
  return {
    ...roundTrip(rest),
    body: parts
  };
}
function createTestContext(opts = {}) {
  const requests = [];
  const sends = [];
  const logs = [];
  const data = roundTrip(opts.store ?? {});
  const routes = opts.routes ?? {};
  const log = level => (...args) => {
    logs.push({
      level,
      args
    });
  };
  return {
    plugin: opts.plugin ?? {
      id: 'test',
      version: '0.0.0'
    },
    hostApiVersion: _types.SITE_PLUGIN_API_VERSION,
    hostApiLevel: opts.hostApiLevel ?? _types.SITE_PLUGIN_API_LEVEL,
    requests,
    sends,
    logs,
    storeData: () => roundTrip(data),
    log: {
      debug: log('debug'),
      info: log('info'),
      warn: log('warn'),
      error: log('error')
    },
    errors: _errors.siteErrors,
    date: {
      parse: (text, format) => (0, _date.parseLocalDate)(text, format, opts.now ?? new Date())
    },
    store: {
      async get(key) {
        return roundTrip(data[key]);
      },
      async set(key, value) {
        data[key] = value === undefined ? null : roundTrip(value);
      },
      async delete(key) {
        delete data[key];
      }
    },
    async fetch(url, init = {}) {
      (0, _fetch.checkFetchRequest)(url, init);
      requests.push({
        url,
        init
      });
      return answer(routes[url], url, init);
    },
    async send(url, init) {
      // Without domains any host passes, so a test can leave them out.
      let host = '';
      try {
        host = new URL(url).hostname;
      } catch {/* checkSendRequest reports it */}
      (0, _fetch.checkSendRequest)(url, init, opts.domains ?? [host]);
      sends.push({
        url,
        init: copySend(init)
      });
      return answer(routes[`${init.method} ${url}`] ?? routes[url], url, init);
    }
  };
}
async function answer(route, url, init) {
  const a = typeof route === 'function' ? await route(url, init) : route;
  if (a === undefined) return {
    status: 404,
    url,
    headers: {},
    text: ''
  };
  if (typeof a === 'string') return {
    status: 200,
    url,
    headers: {},
    text: a
  };
  return {
    status: a.status ?? 200,
    url: a.url ?? url,
    headers: a.headers ?? {},
    text: a.text ?? ''
  };
}

/** Reads and validates the package.json in `dir`. */
function readManifest(dir) {
  return (0, _manifest.validateManifest)(JSON.parse((0, _nodeFs.readFileSync)((0, _nodePath.join)(dir, 'package.json'), 'utf8')));
}

/**
 * Runs resolveUrl as Siki does. `error` explains why Siki would ignore the result:
 * a host outside `domains`, or a board or thread key it cannot store.
 */
async function runResolveUrl(plugin, url, ctx, domains) {
  const ref = await plugin.resolveUrl(new URL(url), ctx);
  return {
    ref,
    error: ref ? (0, _convert.checkRef)(ref, domains) : undefined
  };
}

/** Runs getThreadList and returns the subject lines Siki would parse. */
async function runThreadList(plugin, ref, ctx) {
  const rows = await plugin.getThreadList(ref, ctx);
  return {
    rows,
    ...(0, _convert.toSubjectText)(rows)
  };
}

/** Runs getThread and returns the dat text Siki would parse. */
async function runThread(plugin, ref, ctx, opts = {}) {
  const page = await plugin.getThread(ref, {
    knownCount: 0,
    retry: false,
    ...opts
  }, ctx);
  return {
    page,
    ...(0, _convert.toDatText)(page)
  };
}

/**
 * Runs getArchive and checks the result as Siki does: `page`, `ranges` and `threads` are
 * what the past-log warehouse would show, `warnings` what Siki would drop.
 */
async function runArchive(plugin, ref, ctx, page = 0) {
  if (!plugin.getArchive) throw new Error('the plugin has no getArchive');
  const value = await plugin.getArchive(ref, page, ctx);
  return {
    value,
    ...(0, _convert.checkArchivePage)(value, page)
  };
}
const draftOf = d => ({
  name: '',
  mail: '',
  message: '',
  confirmed: false,
  ...d
});

/**
 * Runs post.reply and checks the result as Siki does. `domains` (for the URLs in the
 * result) defaults to the reference's host; `warnings` lists what Siki would drop.
 */
async function runReply(plugin, ref, ctx, draft = {}, domains) {
  if (!plugin.post?.reply) throw new Error('the plugin has no post.reply');
  const value = await plugin.post.reply(ref, draftOf(draft), ctx);
  return (0, _post.checkPostResult)(value, domains ?? [ref.host]);
}

/** Runs post.createThread and checks the result as Siki does. */
async function runCreateThread(plugin, ref, ctx, draft = {}, domains) {
  if (!plugin.post?.createThread) throw new Error('the plugin has no post.createThread');
  const value = await plugin.post.createThread(ref, {
    subject: '',
    ...draftOf(draft)
  }, ctx);
  return (0, _post.checkPostResult)(value, domains ?? [ref.host]);
}

/** Runs post.vote; `count` is the number Siki would show after `shown`, or undefined. */
async function runVote(plugin, ref, kind, ctx, shown = 0) {
  if (!plugin.post?.vote) throw new Error('the plugin has no post.vote');
  const warnings = [];
  const count = (0, _post.checkVoteResult)(await plugin.post.vote(ref, kind, ctx), shown, warnings);
  return {
    count,
    warnings
  };
}

/**
 * Runs post.runAction; `message` is what Siki would show (`done` when the plugin gives
 * none) and `reload` whether it would re-read the thread. `input` is what the action's
 * declaration has Siki pass (the delete password).
 */
async function runAction(plugin, action, ref, ctx, done = '完了しました', input = {}) {
  if (!plugin.post?.runAction) throw new Error('the plugin has no post.runAction');
  const warnings = [];
  const result = (0, _post.checkActionResult)(await plugin.post.runAction(action, ref, ctx, input), done, warnings);
  return {
    ...result,
    warnings
  };
}