// Contract between Siki and an external site plugin (apiVersion 1): reading, and the
// writing a plugin declares in siki.post. See docs/Site_Plugin_V1_Plan.md §5 and
// docs/Site_Plugin_Post_API_Plan.md §5.

/** Raised only by a change that breaks existing plugins. */
export const SITE_PLUGIN_API_VERSION = 1
/**
 * Raised by one with each release that adds to apiVersion 1 (a manifest key, a ctx
 * member, a field Siki passes or reads). A plugin that needs an addition declares the
 * level in siki.apiLevel; Siki below that level does not load it. See
 * docs/Site_Plugin_V1_Plan.md §7.3.
 */
export const SITE_PLUGIN_API_LEVEL = 1

export type BoardRef = { type: 'board', host: string, board: string }
/**
 * `res` is the 1-based post number the URL points at. `postId` is the site's own id of
 * that post (Post.postId), for URLs that name a post by id rather than by number.
 */
export type ThreadRef = { type: 'thread', host: string, board: string, threadkey: string, res?: number, postId?: string }
export type SiteRef = BoardRef | ThreadRef

export type BoardInfo = {
  /** Defaults to the board key. */
  title?: string
  /** Name shown for anonymous posts. */
  noname?: string
  /** Maximum posts per thread; a thread at this count is read-only. */
  threadLimit?: number
}

export type ThreadRow = {
  threadkey: string
  /** Plain text. */
  title: string
  resCount: number
  /** Milliseconds. Used to compute the thread's momentum. */
  createdAt?: number
  /** Milliseconds. */
  updatedAt?: number
  /** Used only when createdAt is absent. */
  speed?: number
  /**
   * http(s) URL of the thread when it is not buildUrl's, such as a thread on another
   * site listed by an aggregator. Siki opens it with whichever interpreter serves it.
   */
  url?: string
  /** Plain text. Who started the thread; shown in the publisher column. */
  author?: string
  /** Plain text. The thread's board, for lists that span boards. Defaults to the board title. */
  boardName?: string
  /** http(s) URL of a thumbnail image. */
  thumbnail?: string
}

export type ThreadFetchOptions = {
  /** Posts already stored, for deciding an incremental fetch. */
  knownCount: number
  /** True when Siki asks for the whole thread again. */
  retry: boolean
  /**
   * The postId of each stored post, by position (index num - 1); undefined for a post
   * stored without one. Always knownCount long. See numberPosts.
   */
  knownPostIds?: (string | undefined)[]
  /** Milliseconds. When this thread was last fetched, if it is stored. */
  lastFetchedAt?: number
  /**
   * Partial threads (siki.thread.partial) only. The posts (1-based numbers, inclusive)
   * the reader is looking at and Siki has not loaded. Absent on an ordinary update,
   * which reads new posts. Return at least post `from`; more or fewer is fine, Siki asks
   * again for what is still missing.
   */
  range?: PostRange
  /**
   * Partial threads only. The stored posts, as runs of numbers in order. knownCount
   * counts the not-loaded positions too: it is the thread's last known total.
   */
  loaded?: PostRange[]
  /**
   * Windowed threads (siki.thread.window) only, when posts are stored. The 1-based
   * number of the oldest post the log keeps (the start of the window). Absent on the
   * first open; Siki drops any posts numbered before it.
   */
  first?: number
}

/** Post numbers from..to, 1-based and inclusive. */
export type PostRange = { from: number, to: number }

export type Post = {
  /** 1-based post number. */
  num: number
  /** HTML, as in a dat name field: a trip is written `name </b>◆trip<b>`. */
  name: string
  mail?: string
  /** Milliseconds. */
  postedAt?: number
  /** Date shown to the user. Built from postedAt when absent. */
  dateText?: string
  /** Poster ID without the "ID:" prefix. */
  id?: string
  /** HTML. Line breaks are <br>; raw newlines are dropped. */
  body: string
  deleted?: boolean
  /**
   * The site's own id for the post, for sites whose posts are not numbered 1, 2, 3…:
   * [A-Za-z0-9_.+/=-], at most 128 characters. Siki links to the post with it (buildUrl
   * receives it as ThreadRef.postId) and jumps to it when a URL names it.
   */
  postId?: string
  /** Ratings shown with the post, for sites that declare siki.post.votes. */
  votes?: { up?: number, down?: number }
  /**
   * Plain text. The poster's host or IP address as the site shows it. When a post's host
   * has a "." or ":", Siki warns in the post form that the thread shows posters' hosts.
   */
  host?: string
  /** Plain text. The post's own subject line, for sites that give each post one. */
  subject?: string
  /**
   * The site hides the post because readers asked to delete it (futaba's "del"). Siki marks
   * it and can filter it. Not for posts that are gone: those are `deleted`.
   */
  isolated?: boolean
}

export type ThreadPage = {
  /** Kept from stored data when absent. Applied through post 1, or directly for windowed threads. */
  title?: string
  /** May be partial: posts go to their number's position and stored posts fill the gaps. */
  posts: Post[]
  /** The thread can no longer receive posts (past log). */
  archived?: boolean
  /**
   * Partial threads (siki.thread.partial) only: how many posts the thread has. Positions
   * after the posts returned, up to this number, show as not loaded until the reader
   * scrolls to them. Defaults to the last known total or the highest post number.
   */
  total?: number
  /** Milliseconds. When the site is expected to remove the thread; Siki shows it. */
  expiresAt?: number
}

/** A page of a board's past-log listing the reader can pick, such as a year. */
export type ArchiveRange = {
  /** Passed back to getArchive. An integer, 0 or more. */
  page: number
  /** Plain text shown for the page, at most 100 characters. */
  label: string
}

/** One page of a board's past-log listing (getArchive). */
export type ArchivePage = {
  /** The page returned, one of ranges. Defaults to the page asked for. */
  page?: number
  /** Every page the reader can pick. The first is the one Siki shows first. */
  ranges: ArchiveRange[]
  /** The threads on this page. threadkey, title and resCount are used, and url when set. */
  threads: ThreadRow[]
}

export type FetchInit = {
  method?: 'GET' | 'HEAD'
  /**
   * Header names are case-insensitive. A cookie header is merged with the cookies Siki
   * holds for the site; a cookie given here wins over one of the same name.
   */
  headers?: Record<string, string>
  /** Response encoding such as 'utf8' or 'cp932'; 'auto' detects it. Defaults to 'utf8'. */
  encoding?: string
}

export type FetchResult = {
  status: number
  /** Final URL after redirects. */
  url: string
  headers: Record<string, string>
  text: string
}

export interface SiteStore {
  get<T = unknown>(key: string): Promise<T | undefined>
  set(key: string, value: unknown): Promise<void>
  delete(key: string): Promise<void>
}

export interface SiteLogger {
  debug(...args: unknown[]): void
  info(...args: unknown[]): void
  warn(...args: unknown[]): void
  error(...args: unknown[]): void
}

export type BrowserErrorOptions = {
  /** https URL prefix on siki.domains; reaching it in the browser closes the pane and reloads. */
  done?: string
  /** Shown until the user finishes in the browser. */
  message?: string
}

export interface SiteContext {
  plugin: { id: string, version: string }
  hostApiVersion: number
  /**
   * The additions to apiVersion 1 this Siki has (SITE_PLUGIN_API_LEVEL). Never below the
   * plugin's siki.apiLevel; check it before using a later addition without declaring it.
   */
  hostApiLevel: number
  fetch(url: string, init?: FetchInit): Promise<FetchResult>
  store: SiteStore
  log: SiteLogger
  date: {
    /** Parses local time with a date-fns style format; returns milliseconds. */
    parse(text: string, format: string): number | undefined
  }
  errors: {
    /** The thread or board does not exist (HTTP 404). */
    notFound(message?: string): Error
    /** The thread is in the past log and no longer served. */
    gone(message?: string): Error
    /** Nothing changed since the last fetch (HTTP 304). */
    unchanged(): Error
    /**
     * The user must finish a step in Siki's browser first (such as voting to view a thread).
     * `url` and optional `opts.done` must be https URLs on one of siki.domains.
     */
    browser(url: string, opts?: BrowserErrorOptions): Error
  }
}

/** What a plugin can write, declared in package.json as siki.post. */
export type SitePostManifest = {
  /** Replies to a thread (post.reply). */
  reply?: boolean
  /** New threads on a board (post.createThread). */
  createThread?: boolean
  /** Rating buttons for posts (post.vote). */
  votes?: VoteKind[]
  /** An image may go with a reply or a new thread (PostDraft.files). */
  files?: SitePostFiles
  /** Shows the delete-password control in the post form (PostDraft.deletePassword). */
  deletePassword?: boolean
  /** The site's own operations on a post, listed in the post's menu (post.runAction). */
  actions?: SiteAction[]
  /** Seconds Siki waits before the next post to this site. */
  waitSeconds?: number
  /** The post form offers a drawing of this size in pixels (PostDraft.drawing). */
  drawing?: SitePostDrawing
  /** How the post menu's reply and quote write into the post form. Defaults to `>>n` and `> `. */
  quote?: SitePostQuote
}

/** siki.post.drawing: the canvas size, each 16 to 2000 pixels. */
export type SitePostDrawing = { width: number, height: number }

/**
 * siki.post.quote. `reply` is the text the reply item puts in the form, with exactly one
 * of {num} (the post's number as shown) or {postId} (Post.postId). `line` starts each
 * quoted line. Both at most 20 characters, on one line.
 */
export type SitePostQuote = { reply: string, line?: string }

export type VoteKind = 'up' | 'down'

/** The files the post form accepts. Siki checks a file against these before posting. */
export type SitePostFiles = {
  /** Of image/jpeg, image/png, image/gif, image/webp, video/webm and video/mp4; Siki tells them by their content. */
  types: string[]
  /** Largest file, in bytes. */
  maxBytes: number
}

/** An operation on a post, such as reporting it. */
export type SiteAction = {
  /** Passed to post.runAction. [a-z0-9][a-z0-9_-]{0,39}. */
  id: string
  /** Menu item, at most 20 characters. */
  label: string
  /** Asked before the operation runs; without it the operation runs at once. At most 200 characters. */
  confirm?: string
  /**
   * The operation needs the delete password set in the post form; runAction receives it
   * as input.deletePassword. The post menu then also offers to set the password.
   */
  deletePassword?: boolean
}

/** What the user gave for an action, as its SiteAction declares. */
export type ActionInput = { deletePassword?: string }

/** An attached file's content; plugins never see its path. */
export type PostFile = { name: string, type: string, data: Uint8Array }

/** What the user wrote in the post form. */
export type PostDraft = {
  name: string
  mail: string
  /** Lines end with \n. Anchors are as the user wrote them (>>3). */
  message: string
  /**
   * The postId of each stored post, by position (index num - 1), as in
   * ThreadFetchOptions; for turning >>n into the site's reply target.
   */
  knownPostIds?: (string | undefined)[]
  /** True when the user chose to post after the site asked for confirmation. */
  confirmed: boolean
  /** The attached image, for plugins that declare siki.post.files: at most one, already checked against it. */
  files?: PostFile[]
  /** The delete password set in the post form, for plugins that declare siki.post.deletePassword. */
  deletePassword?: string
  /** The drawing made in Siki (image/png), for plugins that declare siki.post.drawing. */
  drawing?: PostFile
}

export type ThreadDraft = PostDraft & { subject: string }

export type PostResult =
  /** Posted. postId or num lets Siki mark the user's post; thread is a new thread. */
  | { status: 'posted', postId?: string, num?: number, thread?: ThreadRef }
  /** The site asks the user to confirm; posting again passes confirmed: true. */
  | { status: 'confirm', message: string }
  | { status: 'error', message: string }
  /** Signing in is needed; Siki opens the first siki.login page. */
  | { status: 'login', message?: string }
  /**
   * The post is finished in Siki's browser at this https URL on one of siki.domains.
   * With form, the page is opened by posting form to url, as the site's form would.
   * With done, an https URL prefix on siki.domains: reaching it in the browser means
   * the post went through. Without it Siki does not learn the outcome.
   */
  | { status: 'browser', url: string, form?: Record<string, string>, done?: string }

/**
 * count is the post's new count for that kind, when the site returns it; without it
 * Siki adds one to the count it shows.
 */
export type VoteResult = { count?: number }

/**
 * What Siki tells the user after post.runAction: message (plain text) in a dialog, and
 * reload re-reads the thread. Without a message Siki says the operation was done.
 * Failures throw.
 */
export type ActionResult = { message?: string, reload?: boolean }

/** A part of a multipart/form-data body. Names must be unique. */
export type MultipartPart = { name: string, value: string } | { name: string, file: PostFile }

export type SendInit = {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE'
  /**
   * Header names are case-insensitive. A cookie header is merged with the cookies Siki
   * holds for the site; a cookie given here wins over one of the same name.
   */
  headers?: Record<string, string>
  /**
   * A string is sent as is; an object as application/x-www-form-urlencoded; an array of
   * parts as multipart/form-data.
   */
  body?: string | Record<string, string> | MultipartPart[]
  /**
   * Encoding of a form body, of multipart string values and of the response, such as
   * 'utf8' or 'cp932'. Characters the encoding lacks are sent as numeric character
   * references, as a browser does. Defaults to 'utf8'.
   */
  encoding?: string
}

/** The context the post functions receive. */
export interface PostContext extends SiteContext {
  /**
   * A request that writes to the site, to a host on siki.domains. It goes through the
   * workspace's settings for writing (proxy, user agent) with the signed-in cookies.
   */
  send(url: string, init: SendInit): Promise<FetchResult>
}

export interface SitePostHandlers {
  reply?(ref: ThreadRef, draft: PostDraft, ctx: PostContext): Promise<PostResult>
  createThread?(ref: BoardRef, draft: ThreadDraft, ctx: PostContext): Promise<PostResult>
  /** ref.res is the post's number and ref.postId its stored id, if any. Throws on failure. */
  vote?(ref: ThreadRef, kind: VoteKind, ctx: PostContext): Promise<VoteResult>
  /**
   * Runs one of siki.post.actions on a post. ref.res is the post's number and ref.postId
   * its stored id, if any. input carries what the action declares it needs. Throws on failure.
   */
  runAction?(action: string, ref: ThreadRef, ctx: PostContext, input: ActionInput): Promise<ActionResult>
}

export interface SitePlugin {
  /** Return null for URLs the plugin does not handle. */
  resolveUrl(url: URL, ctx: SiteContext): SiteRef | null | Promise<SiteRef | null>
  buildUrl(ref: SiteRef): string
  getBoardInfo?(ref: BoardRef, ctx: SiteContext): Promise<BoardInfo>
  getThreadList(ref: BoardRef, ctx: SiteContext): Promise<ThreadRow[]>
  getThread(ref: ThreadRef, opts: ThreadFetchOptions, ctx: SiteContext): Promise<ThreadPage>
  /**
   * The board's past-log listing, for Siki's past-log warehouse. `page` is 0 at first,
   * when the plugin picks the page to show (such as the latest year), and afterwards one
   * of the ranges it returned.
   */
  getArchive?(ref: BoardRef, page: number, ctx: SiteContext): Promise<ArchivePage>
  /** Writing, for plugins that declare siki.post. */
  post?: SitePostHandlers
}

/**
 * A sign-in page for a site that serves readers only when signed in. Siki lists it in the
 * thread's login menu and opens it in its browser; the signed-in cookies then go with
 * ctx.fetch, as for built-in sites.
 */
export type SiteLogin = {
  /** Shown in the menu and the sign-in state. */
  label: string
  /**
   * https URL on one of the plugin's domains, or on the same registrable domain as one
   * of them (account.example.com for bbs.example.com).
   */
  url: string
  /** Name of a cookie that is set while signed in; Siki shows the sign-in state from it. */
  cookie?: string
  /** Regular expression the cookie's value matches while signed in. Defaults to any non-empty value. */
  cookieValue?: string
}

export type SitePluginManifest = {
  id: string
  apiVersion: number
  /** siki.apiLevel: the additions to apiVersion the plugin needs. Defaults to 1. */
  apiLevel: number
  title: string
  description?: string
  domains: string[]
  homepage?: string
  repository?: string
  /** package.json version. */
  version: string
  /** package.json main, relative to the plugin folder. */
  main: string
  login?: SiteLogin[]
  post?: SitePostManifest
  thread?: SiteThreadManifest
}

/** siki.thread.window: keep only the newest rows of a very long thread. */
export type SiteThreadWindow = {
  /** Rows kept after moving the window (500 to 20000). */
  size: number
  /** Rows moved at a time, aligning the start of the window (100 to size). */
  step: number
}

/** siki.thread: how the plugin reads threads. */
export type SiteThreadManifest = {
  /**
   * getThread may return part of a long thread with its total; Siki asks for other parts
   * (ThreadFetchOptions.range) when the reader scrolls to them. Only for sites whose
   * posts have numbers of their own: numberPosts cannot number a part.
   */
  partial?: boolean
  /**
   * Keep only the newest posts instead of every position from 1. Requires partial: true.
   * Siki drops posts before the window and passes its start as ThreadFetchOptions.first.
   */
  window?: SiteThreadWindow
  /**
   * Post.name carries the 2ch-style slip the site appends, `name</b> (nick xxxx-yyyy [IP])<b>`.
   * Siki splits it as for built-in 2ch-style sites: the nickname, the slip (xxxx-yyyy) as a
   * second ID that is counted and can be filtered, and slips in bodies as ID popups.
   */
  slip?: boolean
  /** false: `>>n` in bodies is not a link to post n (the site quotes otherwise; see postAnchor). */
  numberAnchors?: boolean
  /**
   * 0: Siki shows the first post as number 0, as the site does. Display only: Post.num,
   * knownCount and ranges still count from 1.
   */
  numberFrom?: 0 | 1
}
