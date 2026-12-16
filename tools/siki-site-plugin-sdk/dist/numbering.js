"use strict";

Object.defineProperty(exports, "__esModule", {
  value: true
});
exports.numberPosts = numberPosts;
// Post numbering for sites whose posts have ids but no numbers. Plugins import it from
// 'siki-site-plugin-sdk/numbering', which bundles this file alone.

/**
 * Numbers posts for a site that has no post numbers of its own, so that a number never
 * moves once stored: a post keeps the number its id was stored under (knownPostIds), and
 * new posts are numbered after the stored ones in the order given. A post that the site
 * deleted keeps its stored copy and number. Ids are expected to be unique.
 *
 * When no stored post has an id (a thread stored before posts had ids, such as by a
 * built-in interpreter), posts are numbered from 1 in the order given, so that they
 * replace the stored copies instead of being added after them.
 */
function numberPosts(ids, knownPostIds = []) {
  if (!knownPostIds.some(id => id !== undefined)) knownPostIds = [];
  const numbers = new Map();
  knownPostIds.forEach((id, i) => {
    if (id !== undefined && !numbers.has(id)) numbers.set(id, i + 1);
  });
  let next = knownPostIds.length + 1;
  const result = new Map();
  for (const id of ids) {
    if (result.has(id)) continue;
    const known = numbers.get(id);
    result.set(id, known ?? next++);
  }
  return result;
}