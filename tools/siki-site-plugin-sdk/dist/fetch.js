"use strict";

Object.defineProperty(exports, "__esModule", {
  value: true
});
exports.checkFetchRequest = checkFetchRequest;
exports.checkSendRequest = checkSendRequest;
exports.onDomains = onDomains;
/**
 * The rules ctx.fetch applies in Siki and in the SDK test context: http(s) only,
 * GET or HEAD only, and utf8 unless an encoding is named. Throws TypeError otherwise.
 */
function checkFetchRequest(url, init = {}) {
  const method = init.method ?? 'GET';
  if (method !== 'GET' && method !== 'HEAD') throw new TypeError(`ctx.fetch does not support ${method}`);
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) throw new TypeError(`ctx.fetch accepts http(s) URLs only: ${url}`);
  return {
    method,
    encoding: init.encoding || 'utf8',
    headers: {
      ...init.headers
    }
  };
}
// A Uint8Array (or Buffer) from any realm.
const isBytes = v => Object.prototype.toString.call(v) === '[object Uint8Array]';

/** Parts of a multipart body as checked: unique names, string values, files with bytes. */
function checkParts(body) {
  const names = new Set();
  return body.map((p, i) => {
    if (!p || typeof p !== 'object' || typeof p.name !== 'string' || !p.name) throw new TypeError(`ctx.send multipart part ${i} needs a name`);
    if (names.has(p.name)) throw new TypeError(`ctx.send multipart part name "${p.name}" is used twice`);
    names.add(p.name);
    if (typeof p.value === 'string' && p.file === undefined) return {
      name: p.name,
      value: p.value
    };
    const f = p.file;
    if (p.value === undefined && f && typeof f.name === 'string' && typeof f.type === 'string' && isBytes(f.data)) {
      return {
        name: p.name,
        file: {
          name: f.name,
          type: f.type,
          data: f.data
        }
      };
    }
    throw new TypeError(`ctx.send multipart part "${p.name}" must have a string value or a file`);
  });
}
const SEND_METHODS = ['GET', 'POST', 'PUT', 'DELETE'];

/** True when `host` is one of `domains` or under one. */
function onDomains(host, domains) {
  const h = host.toLowerCase();
  return domains.some(d => h === d || h.endsWith(`.${d}`));
}

/**
 * The rules ctx.send applies in Siki and in the SDK test context: https or http to a host
 * on the plugin's domains, GET / POST / PUT / DELETE, and a string, string-valued form or
 * multipart body. Throws TypeError otherwise.
 */
function checkSendRequest(url, init, domains) {
  const method = init?.method;
  if (!SEND_METHODS.includes(method)) throw new TypeError(`ctx.send does not support ${method}`);
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new TypeError(`ctx.send needs an absolute URL: ${url}`);
  }
  if (!/^https?:$/.test(parsed.protocol)) throw new TypeError(`ctx.send accepts http(s) URLs only: ${url}`);
  if (!onDomains(parsed.hostname, domains)) throw new TypeError(`ctx.send may only send to the plugin's domains: ${parsed.hostname}`);
  const checked = {
    method,
    encoding: init.encoding || 'utf8',
    headers: {
      ...init.headers
    }
  };
  const body = init.body;
  if (typeof body === 'string') checked.text = body;else if (Array.isArray(body)) checked.parts = checkParts(body);else if (body !== undefined) {
    if (!body || typeof body !== 'object' || Object.values(body).some(v => typeof v !== 'string')) {
      throw new TypeError('ctx.send body must be a string, an object of strings or multipart parts');
    }
    checked.form = {
      ...body
    };
  }
  if (method === 'GET' && body !== undefined) throw new TypeError('ctx.send cannot send a body with GET');
  return checked;
}