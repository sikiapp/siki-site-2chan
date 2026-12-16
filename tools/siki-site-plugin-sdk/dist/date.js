"use strict";

Object.defineProperty(exports, "__esModule", {
  value: true
});
exports.parseLocalDate = parseLocalDate;
// ctx.date.parse: the same pattern grammar Siki uses elsewhere (src/js/common/lib/temporal_date.ts),
// computed with Date so plugin tests give the same result outside Electron.

function tokens(pattern) {
  const result = [];
  for (let i = 0; i < pattern.length;) {
    if (pattern[i] === "'") {
      if (pattern[i + 1] === "'") {
        result.push({
          literal: "'"
        });
        i += 2;
        continue;
      }
      let literal = '';
      i++;
      while (i < pattern.length) {
        if (pattern[i] === "'" && pattern[i + 1] === "'") {
          literal += "'";
          i += 2;
        } else if (pattern[i] === "'") {
          i++;
          break;
        } else {
          literal += pattern[i++];
        }
      }
      result.push({
        literal
      });
    } else if (/[A-Za-z]/.test(pattern[i])) {
      const letter = pattern[i];
      let end = i + 1;
      while (pattern[end] === letter) end++;
      if (pattern[end] === 'o' && /[yMdQqwecihHms]/.test(letter)) end++;
      result.push({
        token: pattern.slice(i, end)
      });
      i = end;
    } else {
      result.push({
        literal: pattern[i++]
      });
    }
  }
  return result;
}
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/**
 * Parses local time with tokens y yy yyyy M MM MMM d dd H HH h hh m mm s ss S SS SSS a
 * and 'quoted' literals. Fields the pattern omits come from `ref`, as in Siki.
 * Returns milliseconds, or undefined when the text does not match or names no real date.
 * Throws RangeError for a token Siki does not support.
 */
function parseLocalDate(text, pattern, ref = new Date()) {
  const captures = [];
  let source = '^';
  for (const part of tokens(pattern)) {
    if ('literal' in part) {
      source += part.literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      continue;
    }
    const token = part.token;
    const key = token[0];
    let expression;
    if (key === 'M' && token.length >= 3) expression = '([A-Za-z]+)';else if (key === 'a') expression = '(AM|PM|am|pm|a\\.m\\.|p\\.m\\.)';else if (key === 'y' && token.length >= 3) expression = '(\\d{4})';else if (key === 'S') expression = `(\\d{1,${token.length}})`;else if ('yMdHhms'.includes(key)) expression = '(\\d{1,2})';else throw new RangeError(`Unsupported date parse token: ${token}`);
    source += expression;
    captures.push(token);
  }
  const match = new RegExp(`${source}$`, 'i').exec(String(text ?? ''));
  if (!match) return undefined;
  const f = {};
  for (let i = 0; i < captures.length; i++) {
    const token = captures[i];
    const raw = match[i + 1];
    switch (token[0]) {
      case 'y':
        f.year = token === 'yy' ? 2000 + Number(raw) : Number(raw);
        break;
      case 'M':
        {
          if (token.length >= 3) {
            const index = MONTHS.indexOf(raw.slice(0, 3).toLowerCase());
            if (index < 0) return undefined;
            f.month = index + 1;
          } else f.month = Number(raw);
          break;
        }
      case 'd':
        f.day = Number(raw);
        break;
      case 'H':
        f.hour = Number(raw);
        break;
      case 'h':
        f.hour12 = Number(raw);
        break;
      case 'm':
        f.minute = Number(raw);
        break;
      case 's':
        f.second = Number(raw);
        break;
      case 'S':
        f.millisecond = Number(raw.padEnd(3, '0').slice(0, 3));
        break;
      case 'a':
        f.pm = raw.toLowerCase().startsWith('p');
        break;
    }
  }
  if (f.hour12 !== undefined) {
    const h = f.hour12;
    if (h < 1 || h > 12) return undefined;
    f.hour = h % 12 + (f.pm ? 12 : 0);
  }
  const base = new Date(ref);
  const has = k => f[k] !== undefined;
  const year = f.year ?? base.getFullYear();
  const month = f.month ?? (has('year') ? 1 : base.getMonth() + 1);
  const day = f.day ?? (has('month') || has('year') ? 1 : base.getDate());
  const anyDate = has('day') || has('month') || has('year');
  const hour = f.hour ?? (anyDate ? 0 : base.getHours());
  const minute = f.minute ?? (has('hour') || anyDate ? 0 : base.getMinutes());
  const second = f.second ?? (has('minute') || has('hour') || anyDate ? 0 : base.getSeconds());
  const millisecond = f.millisecond ?? 0;
  if (month < 1 || month > 12 || day < 1 || hour > 23 || minute > 59 || second > 59) return undefined;
  const d = new Date(year, month - 1, day, hour, minute, second, millisecond);
  // Date rolls 31 April into 1 May; Siki rejects it.
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) return undefined;
  return d.getTime();
}