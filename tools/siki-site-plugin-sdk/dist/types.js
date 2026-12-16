"use strict";

Object.defineProperty(exports, "__esModule", {
  value: true
});
exports.SITE_PLUGIN_API_VERSION = exports.SITE_PLUGIN_API_LEVEL = void 0;
// Contract between Siki and an external site plugin (apiVersion 1): reading, and the
// writing a plugin declares in siki.post. See docs/Site_Plugin_V1_Plan.md §5 and
// docs/Site_Plugin_Post_API_Plan.md §5.

/** Raised only by a change that breaks existing plugins. */
const SITE_PLUGIN_API_VERSION = exports.SITE_PLUGIN_API_VERSION = 1;
/**
 * Raised by one with each release that adds to apiVersion 1 (a manifest key, a ctx
 * member, a field Siki passes or reads). A plugin that needs an addition declares the
 * level in siki.apiLevel; Siki below that level does not load it. See
 * docs/Site_Plugin_V1_Plan.md §7.3.
 */
const SITE_PLUGIN_API_LEVEL = exports.SITE_PLUGIN_API_LEVEL = 1;

/**
 * `res` is the 1-based post number the URL points at. `postId` is the site's own id of
 * that post (Post.postId), for URLs that name a post by id rather than by number.
 */

/** Post numbers from..to, 1-based and inclusive. */

/** A page of a board's past-log listing the reader can pick, such as a year. */

/** One page of a board's past-log listing (getArchive). */

/** What a plugin can write, declared in package.json as siki.post. */

/** siki.post.drawing: the canvas size, each 16 to 2000 pixels. */

/**
 * siki.post.quote. `reply` is the text the reply item puts in the form, with exactly one
 * of {num} (the post's number as shown) or {postId} (Post.postId). `line` starts each
 * quoted line. Both at most 20 characters, on one line.
 */

/** The files the post form accepts. Siki checks a file against these before posting. */

/** An operation on a post, such as reporting it. */

/** What the user gave for an action, as its SiteAction declares. */

/** An attached file's content; plugins never see its path. */

/** What the user wrote in the post form. */

/**
 * count is the post's new count for that kind, when the site returns it; without it
 * Siki adds one to the count it shows.
 */

/**
 * What Siki tells the user after post.runAction: message (plain text) in a dialog, and
 * reload re-reads the thread. Without a message Siki says the operation was done.
 * Failures throw.
 */

/** A part of a multipart/form-data body. Names must be unique. */

/** The context the post functions receive. */

/**
 * A sign-in page for a site that serves readers only when signed in. Siki lists it in the
 * thread's login menu and opens it in its browser; the signed-in cookies then go with
 * ctx.fetch, as for built-in sites.
 */

/** siki.thread.window: keep only the newest rows of a very long thread. */

/** siki.thread: how the plugin reads threads. */