"use strict";

Object.defineProperty(exports, "__esModule", {
  value: true
});
exports.SitePluginError = void 0;
exports.checkBrowserError = checkBrowserError;
exports.siteErrors = void 0;
exports.sitePluginErrorCode = sitePluginErrorCode;
var _fetch = require("./fetch");
const CODES = ['not_found', 'gone', 'unchanged', 'browser'];

/** An outcome a plugin reports to Siki by throwing; created through ctx.errors. */
class SitePluginError extends Error {
  code;
  url;
  done;
  constructor(code, message, extra) {
    super(message || code);
    this.name = 'SitePluginError';
    this.code = code;
    if (extra?.url !== undefined) this.url = extra.url;
    if (extra?.done !== undefined) this.done = extra.done;
  }
}

/** Checks by shape, so an error from another copy of this module is recognized. */
exports.SitePluginError = SitePluginError;
function sitePluginErrorCode(e) {
  const code = e?.code;
  return e?.name === 'SitePluginError' && CODES.includes(code) ? code : undefined;
}
const httpsOnDomains = (value, domains) => {
  if (typeof value !== 'string') return false;
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && (0, _fetch.onDomains)(u.hostname, domains);
  } catch {
    return false;
  }
};

/**
 * Checks a `browser` error thrown by a plugin. `url` is undefined when it is not an https
 * URL on the plugin's domains; an unusable `done` is dropped with a warning.
 */
function checkBrowserError(e, domains) {
  const warnings = [];
  const err = e;
  const rawMessage = typeof err?.message === 'string' && err.message !== 'browser' ? err.message.trim() : '';
  const message = rawMessage || 'ブラウザで確認してください';
  if (!httpsOnDomains(err?.url, domains)) {
    warnings.push(`browser error URL must be https on the plugin's domains: ${JSON.stringify(err?.url)}`);
    return {
      message,
      warnings
    };
  }
  let done;
  if (err.done !== undefined) {
    if (httpsOnDomains(err.done, domains)) done = err.done;else warnings.push(`browser error done must be an https URL on the plugin's domains: ${JSON.stringify(err.done)}`);
  }
  return {
    url: err.url,
    done,
    message,
    warnings
  };
}
const siteErrors = exports.siteErrors = {
  notFound: message => new SitePluginError('not_found', message),
  gone: message => new SitePluginError('gone', message),
  unchanged: () => new SitePluginError('unchanged'),
  browser: (url, opts) => new SitePluginError('browser', opts?.message, {
    url,
    done: opts?.done
  })
};