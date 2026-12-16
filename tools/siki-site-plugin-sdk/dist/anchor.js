"use strict";

Object.defineProperty(exports, "__esModule", {
  value: true
});
exports.POST_ANCHOR_RE = void 0;
exports.postAnchor = postAnchor;
// The post-anchor mark (Site_Plugin_Futaba_Plan.md §5.1), on its own entry point
// (siki-site-plugin-sdk/anchor) so a plugin can bundle it without the rest of the SDK.

/** A postAnchor mark in a post body: the target's 1-based number and the marked HTML. */
const POST_ANCHOR_RE = exports.POST_ANCHOR_RE = /<siki-res num="(\d+)">([\s\S]*?)<\/siki-res>/g;

/**
 * Marks `html` in a post body as a link to post `num` (1-based), for references that are
 * not `>>n`, such as a quoted line or a site's own post number. Siki shows the text as an
 * anchor and counts the reply. Tags inside the text are dropped; a mark on a later post
 * becomes plain text.
 */
function postAnchor(num, html) {
  return Number.isInteger(num) && num >= 1 ? `<siki-res num="${num}">${html}</siki-res>` : html;
}