import assert from 'node:assert/strict'
import { join } from 'node:path'
import test from 'node:test'

import { createTestContext, readManifest, runAction, runCreateThread, runReply, runResolveUrl, runThread, runThreadList, runVote } from '@romtenma/siki-site-plugin-sdk/testing'
import plugin, { BBSMENU_URL, boardUrl, CATALOG_COOKIE, DOMAIN, MAX_FILE_SIZE, linkUploads, parseBoardMenu, parseCatalog, postParts, postResult } from '../src/index'

// Answers are built here in the form 2chan.net serves them (December 2026) rather than
// copied, so the tests hold no one's posts.

const { manifest, errors } = readManifest(join(__dirname, '..'))
const domains = manifest?.domains ?? []
const KEY = '1453704777'
const board = { type: 'board', host: 'may.2chan.net', board: 'may_b' } as const
const thread = { type: 'thread', host: 'may.2chan.net', board: 'may_b', threadkey: KEY } as const
const PAGE = `https://may.2chan.net/b/res/${KEY}.htm`
const JSON_URL = `https://may.2chan.net/b/futaba.php?mode=json&res=${KEY}`
const POST_URL = 'https://may.2chan.net/b/futaba.php?guid=on'
const DIE = 'Wed, 16 Dec 2026 18:04:13 GMT'

/** The thread's page as the site serves it, first post only. */
const threadPage = (opts: { body?: string, sub?: string, cnw?: string, file?: boolean } = {}) => [
  '<html><head><title>テストスレ - 二次元裏＠ふたば</title></head><body>',
  `<div class="thre" data-res="${KEY}">`,
  opts.file === false ? '' : `画像ファイル名：<a href="/b/src/1797413809020.jpg" target="_blank">1797413809020.jpg</a>-(12345 B)<br><a href="/b/src/1797413809020.jpg" target="_blank"><img src='/b/thumb/1797413809020s.jpg' border=0 align=left width=250 height=187 hspace=20 alt="12345 B"></a>`,
  `<span id="delcheck${KEY}"></span><span class="csb">${opts.sub ?? '無念'}</span>Name<span class="cnm">としあき </span><span class="cnw">${opts.cnw ?? '26/12/16(水)21:00:22'}</span><span class="cno">No.${KEY}</span>`,
  '<span class="cntd">17日03:04頃消えます</span>',
  `<blockquote>${opts.body ?? 'テストスレ<br>二行目の本文'}</blockquote>`,
  '<table border=0><tr><td class=rtd>…</td></tr></table></div></body></html>',
].join('\n')

type Reply = Partial<{ now: string, name: string, email: string, sub: string, com: string, ext: string, tim: string, fsize: number, del: string, host: string, id: string, rsc: number, src: string, thumb: string }>
const reply = (rsc: number, r: Reply = {}) => ({
  now: '26/12/16(水)21:01:19', name: 'としあき', email: '', sub: '無念', com: `post ${rsc}`, ext: '', w: 0, h: 0, tim: String(1797413900000 + rsc),
  fsize: 0, del: '', host: '', id: '', rsc, src: '', thumb: '', ...r,
})
const threadJson = (res: Record<string, ReturnType<typeof reply>> | [], extra: Record<string, unknown> = {}) => JSON.stringify({
  old: 0, dispname: 1, dispsod: 1, die: '17日03:04', dielong: DIE, nowtime: 1797432695, maxres: '', sd: {}, res, ...extra,
})

test('the manifest is valid and declares what the built-in interpreter could do', () => {
  assert.deepEqual(errors, [])
  assert.equal(manifest?.id, '2chan')
  assert.deepEqual(manifest?.domains, ['2chan.net'])
  assert.equal(manifest?.post?.files?.maxBytes, MAX_FILE_SIZE)
  assert.deepEqual(manifest?.post?.actions?.map(a => [a.id, !!a.deletePassword]), [['delete', true], ['delete-image', true], ['del', false]])
  assert.deepEqual(manifest?.post?.quote, { reply: '>No.{postId}', line: '>' })
  assert.deepEqual(manifest?.thread, { numberAnchors: false, numberFrom: 0 })
})

test('URLs resolve to <server>_<board> keys as the built-in interpreter stored them', async () => {
  const ctx = createTestContext()
  const resolve = async (url: string) => (await runResolveUrl(plugin, url, ctx, domains))
  assert.deepEqual((await resolve('https://may.2chan.net/b/')).ref, board)
  assert.deepEqual((await resolve('https://may.2chan.net/b/futaba.htm')).ref, board)
  assert.deepEqual((await resolve('http://may.2chan.net/b/futaba.php?mode=cat')).ref, board)
  assert.deepEqual((await resolve('https://may.2chan.net/b/3.htm')).ref, board)
  assert.deepEqual((await resolve('https://dat.2chan.net/img2/')).ref, { type: 'board', host: 'dat.2chan.net', board: 'dat_img2' })
  assert.deepEqual((await resolve(PAGE)).ref, thread)
  assert.deepEqual((await resolve(`https://may.2chan.net/b/res/${KEY}.html`)).ref, thread)
  assert.deepEqual((await resolve(`${PAGE}#sd1453705308`)).ref, { ...thread, postId: '1453705308' })
  assert.deepEqual((await resolve(`${PAGE}#delcheck1453705308`)).ref, { ...thread, postId: '1453705308' })
  assert.deepEqual((await resolve(`${PAGE}#5`)).ref, { ...thread, res: 6 })
  for (const url of ['https://www.2chan.net/', 'https://www.2chan.net/bbsmenu.html', 'https://may.2chan.net/', 'https://may.2chan.net/bin/jump.php?x',
    'https://may.2chan.net/b/src/1797413809020.jpg', 'https://may.2chan.net/b/res/abc.htm', 'https://dec.2chan.net/up2/src/fu1234567.jpg',
    'https://2chan.net.example.com/b/', 'https://example.com/b/res/1.htm']) {
    assert.equal((await resolve(url)).ref, null, url)
  }
  assert.equal((await resolve(`${PAGE}#sd1453705308`)).error, undefined)

  assert.equal(plugin.buildUrl(board), 'https://may.2chan.net/b/')
  assert.equal(plugin.buildUrl(thread), PAGE)
  assert.equal(plugin.buildUrl({ ...thread, postId: '1453705308', res: 3 }), `${PAGE}#sd1453705308`)
  assert.equal(plugin.buildUrl({ ...thread, res: 3 }), `${PAGE}#2`)
  assert.throws(() => plugin.buildUrl({ ...board, board: 'b' }))
})

test('board settings come from the board page', async () => {
  const page = (title: string, noname: string) => `<html><head><title>${title}</title></head><body><span class="cnm">${noname}</span></body></html>`
  const ctx = createTestContext({ routes: {
    'https://may.2chan.net/b/futaba.htm': page('二次元裏＠ふたば', 'としあき'),
    'https://dat.2chan.net/img2/futaba.htm': page('二次元画像掲示板＠ふたば', '名無し'),
  } })
  assert.deepEqual(await plugin.getBoardInfo!(board, ctx), { noname: 'としあき', threadLimit: 1000, title: '二次元裏(may)' })
  assert.deepEqual(await plugin.getBoardInfo!({ ...board, host: 'dat.2chan.net', board: 'dat_img2' }, ctx), { noname: '名無し', title: '二次元画像掲示板' })
  assert.deepEqual(await plugin.getBoardInfo!({ ...board, host: 'img.2chan.net', board: 'img_b' }, ctx), { noname: 'としあき', threadLimit: 1000 })
  assert.equal(ctx.requests[0].init.encoding, 'cp932')
})

test('the thread list reads the catalog with the layout cookie', async () => {
  const cell = (key: string, title: string, count: number, img = `<img src='/b/cat/1797413809020s.jpg' border=0 width=50 height=37 alt="">`) =>
    `<td><a href='res/${key}.htm' target='_blank'>${img}</a><br><small>${title}</small><br><font size=2>${count}</font></td>`
  const html = ['<table border=1 align=center id=\'cattable\'><tr>',
    cell(KEY, 'テスト &amp; スレ', 43),
    cell('1453705000', '長いタイトルのスレッドです https://example.com/very/long', 0, ''),
    cell(KEY, 'dup', 1), '<td>広告</td>', cell('1453705001', '', 2),
    '</tr></table>'].join('')
  const ctx = createTestContext({ routes: { 'https://may.2chan.net/b/futaba.php?mode=cat': html } })
  const { rows, warnings } = await runThreadList(plugin, board, ctx)
  assert.deepEqual(warnings, [])
  assert.deepEqual(rows, [
    { threadkey: KEY, title: 'テスト & スレ', resCount: 44, createdAt: 1797413809020, thumbnail: 'https://may.2chan.net/b/thumb/1797413809020s.jpg' },
    { threadkey: '1453705000', title: '長いタイトルのスレッドです ', resCount: 1 },
    { threadkey: '1453705001', title: '本文無し', resCount: 3, createdAt: 1797413809020, thumbnail: 'https://may.2chan.net/b/thumb/1797413809020s.jpg' },
  ])
  assert.deepEqual(ctx.requests[0].init, { encoding: 'cp932', headers: { cookie: CATALOG_COOKIE } })
  // The default layout of img has counts but no titles.
  assert.deepEqual(parseCatalog(`<td><a href='res/${KEY}.htm' target='_blank'><img src='/b/cat/1797413809020s.jpg'></a><br><font size=2>3</font></td>`, { server: 'img', board: 'b' }).map(r => [r.threadkey, r.title, r.resCount]),
    [[KEY, `No.${KEY}`, 4]])
  assert.deepEqual(parseCatalog('<html>no catalog</html>', { server: 'may', board: 'b' }), [])
  await assert.rejects(plugin.getThreadList({ ...board, board: 'may_zz' }, ctx), { name: 'SitePluginError' })
})

test('a thread joins the first post from its page and the replies from the JSON', async () => {
  const res = {
    1453705275: reply(1, { com: '<font color="#789922">&gt;二行目の本文</font><br>そうなの', id: 'ID:abc123', fsize: 1000, ext: '.png', tim: '1797413963065', src: '/b/src/1797413963065.png', thumb: '/b/thumb/1797413963065s.jpg' }),
    1453705308: reply(2, { com: 'No.1453705275 &gt;1797413963065.png &gt;1797413809020.jpg<br>No.1453709999 <a href="/bin/jump.php?https://example.com/" target="_blank">https://example.com/</a>', id: 'IP:203.0.113.*(example.ne.jp)', del: 'del' }),
    1453705400: reply(3, { com: '<font color="#789922">&gt;&gt;二行目の本文</font><br><font color="#789922">&gt;知らない行</font><br>fu1234567.jpg', del: 'selfdel', email: 'sage', sub: '' }),
    1453705500: reply(4, { com: 'それ<font color="#789922">3 (2)</font>', tim: '', now: '26/12/16(水)21:05:00 IP:198.51.100.*(example.jp)' }),
  }
  const ctx = createTestContext({ routes: {
    [PAGE]: threadPage(),
    [JSON_URL]: threadJson(res as any, { sd: { [KEY]: '2', 1453705308: '9' } }),
  } })
  const { page, warnings } = await runThread(plugin, thread, ctx)
  assert.deepEqual(warnings, [])
  assert.equal(page.title, 'テストスレ 二行目の本文')
  assert.equal(page.expiresAt, Date.parse(DIE))
  assert.equal(page.archived, undefined)
  const [first, a, b, c, d] = page.posts
  assert.deepEqual(first, { num: 1, name: 'としあき', body: 'テストスレ<br>二行目の本文<br>https://may.2chan.net/b/src/1797413809020.jpg', postId: KEY,
    subject: '無念', postedAt: first.postedAt, votes: { up: 2 } })
  assert.equal(typeof first.postedAt, 'number')
  assert.deepEqual(a, { num: 2, name: 'としあき', postId: '1453705275', subject: '無念', postedAt: 1797413963065, id: 'abc123',
    body: '<q><siki-res num="1">二行目の本文</siki-res></q><br>そうなの<br>https://may.2chan.net/b/src/1797413963065.png' })
  assert.equal(b.body, '<siki-res num="2">No.1453705275</siki-res> <siki-res num="2">1797413963065.png</siki-res> <siki-res num="1">1797413809020.jpg</siki-res><br>No.1453709999 https://example.com/')
  assert.equal(b.host, '203.0.113.*(example.ne.jp)')
  assert.equal(b.id, undefined)
  assert.equal(b.isolated, true)
  assert.deepEqual(b.votes, { up: 9 })
  // A quote of a quote is the post that quoted; an unknown quote is text.
  assert.equal(c.body, '<q><siki-res num="2">&gt;二行目の本文</siki-res></q><br>&gt;知らない行<br>https://dec.2chan.net/up2/src/fu1234567.jpg')
  assert.equal(c.isolated, undefined)
  assert.equal(c.mail, 'sage')
  assert.equal(c.subject, undefined)
  assert.equal(d.body, 'それ<span style="color:#789922">3 (2)</span>')
  assert.equal(d.host, '198.51.100.*(example.jp)')
  assert.equal(typeof d.postedAt, 'number')
  assert.deepEqual(ctx.requests.map(r => [r.url, r.init.encoding]), [[JSON_URL, 'utf8'], [PAGE, 'cp932']])
})

test('an update reads only the JSON and reuses the kept first post', async () => {
  const routes: Record<string, string> = { [PAGE]: threadPage(), [JSON_URL]: threadJson({ 1453705275: reply(1) } as any) }
  const ctx = createTestContext({ routes })
  await runThread(plugin, thread, ctx)
  routes[PAGE] = threadPage({ body: '変わった本文' })
  routes[JSON_URL] = threadJson({ 1453705275: reply(1), 1453705276: reply(2, { com: '<font color="#789922">&gt;テストスレ</font>' }) } as any,
    { sd: { [KEY]: '5' }, maxres: '上限1000レスに達しました' })
  const { page } = await runThread(plugin, thread, ctx, { knownCount: 2 })
  assert.deepEqual(page.posts.map(p => p.num), [1, 2, 3])
  assert.equal(page.posts[0].body, 'テストスレ<br>二行目の本文<br>https://may.2chan.net/b/src/1797413809020.jpg')
  assert.deepEqual(page.posts[0].votes, { up: 5 })
  assert.equal(page.posts[2].body, '<q><siki-res num="1">テストスレ</siki-res></q>')
  assert.equal(page.archived, true)
  assert.deepEqual(ctx.requests.map(r => r.url), [JSON_URL, PAGE, JSON_URL])
  // Retrying reads the page again.
  const again = await runThread(plugin, thread, ctx, { knownCount: 3, retry: true })
  assert.equal(again.page.posts[0].body, '変わった本文<br>https://may.2chan.net/b/src/1797413809020.jpg')
  assert.ok(Object.keys(ctx.storeData()).includes(`first:may_b:${KEY}`))
})

test('a protocol-relative file link of the first post becomes https', async () => {
  const html = threadPage().replace('<a href="/b/src/1797413809020.jpg" target="_blank">1797413809020.jpg', '<a href="//may.2chan.net/b/src/1797413809020.jpg" target="_blank">1797413809020.jpg')
  const ctx = createTestContext({ routes: { [PAGE]: html, [JSON_URL]: threadJson([]) } })
  const { page } = await runThread(plugin, thread, ctx)
  assert.equal(page.posts[0].body, 'テストスレ<br>二行目の本文<br>https://may.2chan.net/b/src/1797413809020.jpg')
})

test('the title falls back to the subject when the first post has no text', async () => {
  const ctx = createTestContext({ routes: { [PAGE]: threadPage({ body: '本文無し', sub: 'お題', file: false }), [JSON_URL]: threadJson([]) } })
  const { page } = await runThread(plugin, thread, ctx)
  assert.equal(page.title, 'お題')
  assert.deepEqual(page.posts.map(p => p.body), ['本文無し'])
})

test('a thread without replies has no res but opens', async () => {
  const noReplies = JSON.stringify({ old: 0, dispname: 1, dispsod: 1, die: '06:18', dielong: DIE, nowtime: 1797434280, maxres: '', sd: [] })
  const ctx = createTestContext({ routes: { [PAGE]: threadPage(), [JSON_URL]: noReplies } })
  const { page, warnings } = await runThread(plugin, thread, ctx)
  assert.deepEqual(warnings, [])
  assert.deepEqual(page.posts.map(p => p.num), [1])
  assert.equal(page.posts[0].votes, undefined)
  assert.equal(page.expiresAt, Date.parse(DIE))
  const update = await runThread(plugin, thread, ctx, { knownCount: 1 })
  assert.deepEqual(update.page.posts.map(p => p.num), [1])
})

test('a thread the site no longer has is not found, or gone once read', async () => {
  const empty = JSON.stringify({ old: 1, dispname: 1, dispsod: 1, die: '01日14:58', dielong: 'Thu, 01 Jan 1970 05:58:08 GMT', nowtime: 1797432695, maxres: '', sd: [] })
  const ctx = createTestContext({ routes: { [JSON_URL]: empty } })
  await assert.rejects(runThread(plugin, thread, ctx), { message: 'スレッドがありません' })
  await assert.rejects(runThread(plugin, thread, ctx, { knownCount: 10 }), { message: 'スレッドは落ちました' })
  await assert.rejects(runThread(plugin, thread, createTestContext()), { message: 'スレッドがありません' })
  await assert.rejects(runThread(plugin, thread, createTestContext({ routes: { [JSON_URL]: { status: 503 } } })), /HTTP 503/)
  // The JSON without the page cannot start a thread.
  await assert.rejects(runThread(plugin, thread, createTestContext({ routes: { [JSON_URL]: threadJson([]) } })), /スレッドのページを読めませんでした/)
})

test('uploader names become their URLs once', () => {
  const names: string[] = []
  assert.equal(linkUploads('fu1234567.webm su123456.jpg /fu1234567.jpg sp1234.zip', n => names.push(n)),
    'https://dec.2chan.net/up2/src/fu1234567.webm http://www.nijibox5.com/futabafiles/tubu/src/su123456.jpg /fu1234567.jpg sp1234.zip')
  assert.deepEqual(names, ['fu1234567.webm', 'su123456.jpg'])
  // あぷ小 numbers have seven digits or more; the others five to seven (the built-in interpreter's rule).
  for (const name of ['fu7398587.jpg', 'fu11111111.png', 'fu123456789.webm']) {
    assert.equal(linkUploads(`画像: ${name}<br>`), `画像: https://dec.2chan.net/up2/src/${name}<br>`)
  }
  const url = 'https://dec.2chan.net/up2/src/fu7398587.jpg'
  assert.equal(linkUploads(url), url)
  assert.equal(linkUploads('f1234567.jpg su1234567.png'), 'https://dec.2chan.net/up/src/f1234567.jpg http://www.nijibox5.com/futabafiles/tubu/src/su1234567.png')
  assert.equal(linkUploads('f12345678.jpg su12345678.png'), 'f12345678.jpg su12345678.png')
})

test('a reply posts the built-in interpreter\'s fields in Shift_JIS', async () => {
  const ctx = createTestContext({ domains, routes: { [`POST ${POST_URL}`]: '{"status":"ok","jumpto":1453705600,"thisno":1453705600}' } })
  const file = { name: 'a.png', type: 'image/png', data: new Uint8Array([1, 2, 3]) }
  const drawing = { name: 'drawing.png', type: 'image/png', data: new Uint8Array([4, 5]) }
  const { result, warnings } = await runReply(plugin, thread, ctx, { name: 'としあき', mail: 'sage', message: '本文', deletePassword: 'pw', files: [file], drawing })
  assert.deepEqual(warnings, [])
  assert.deepEqual(result, { status: 'posted', postId: '1453705600' })
  const [send] = ctx.sends
  assert.equal(send.url, POST_URL)
  assert.equal(send.init.encoding, 'cp932')
  assert.deepEqual(send.init.headers, { referer: PAGE, 'upgrade-insecure-requests': '1', accept: '*/*' })
  const parts = send.init.body as any[]
  assert.deepEqual(parts.map(p => [p.name, 'file' in p ? p.file.name : p.value]), [
    ['mode', 'regist'], ['baseform', 'BAU='], ['scsz', '1366x768x24'], ['resto', KEY], ['name', 'としあき'], ['email', 'sage'], ['sub', ''],
    ['com', '本文'], ['pwd', 'pw'], ['js', 'on'], ['key', KEY], ['upfile', 'a.png'], ['MAX_FILE_SIZE', String(MAX_FILE_SIZE)], ['responsemode', 'ajax'],
  ])
})

test('a new thread posts without the reply fields and opens the thread the site names', async () => {
  const answer = '<html><head><META HTTP-EQUIV="refresh" content="1;URL=res/1453705700.htm"></head><body>スレッド<font color=red>1453705700</font>に切り替えます</body></html>'
  const ctx = createTestContext({ domains, routes: { [`POST ${POST_URL}`]: answer } })
  const { result, warnings } = await runCreateThread(plugin, board, ctx, { subject: '題', message: '本文' })
  assert.deepEqual(warnings, [])
  assert.deepEqual(result, { status: 'posted', thread: { type: 'thread', host: 'may.2chan.net', board: 'may_b', threadkey: '1453705700' } })
  const parts = ctx.sends[0].init.body as any[]
  assert.deepEqual(parts.map(p => p.name), ['mode', 'baseform', 'scsz', 'chrenc', 'name', 'email', 'sub', 'com', 'pwd', 'js'])
  assert.equal(parts.find(p => p.name === 'chrenc').value, '文字')
  assert.equal(parts.find(p => p.name === 'sub').value, '題')
  assert.equal(ctx.sends[0].init.headers?.referer, 'https://may.2chan.net/b/')
})

test('the site\'s answers to a post', () => {
  const k = { server: 'may', board: 'b' }
  assert.deepEqual(postResult('ok', k), { status: 'posted' })
  assert.deepEqual(postResult('<html><head><title>書きこみました。</title></head></html>', k), { status: 'posted' })
  assert.deepEqual(postResult('<div align=center><font color=red size=5><b>本文がありません<br><br><a href=futaba.htm>リロード</a>', k), { status: 'error', message: '本文がありません' })
  assert.deepEqual(postResult('<html><body>書き込み規制中です</body></html>', k), { status: 'error', message: '書き込み規制中です' })
  assert.deepEqual(postResult('連続投稿はもうしばらく時間を置いてからお願い致します\n', k), { status: 'error', message: '連続投稿はもうしばらく時間を置いてからお願い致します' })
  assert.deepEqual(postResult('', k), { status: 'error', message: '書き込めませんでした' })
  assert.deepEqual(postParts({ ...k, key: KEY }, { name: '', mail: '', message: 'x', confirmed: false }, '').find(p => p.name === 'baseform'), { name: 'baseform', value: '' })
})

test('そうだね reads the new count from sd.php', async () => {
  const sd = 'https://may.2chan.net/sd.php?b.1453705308'
  const ctx = createTestContext({ domains, routes: { [`GET ${sd}`]: '10' } })
  assert.deepEqual(await runVote(plugin, { ...thread, postId: '1453705308' }, 'up', ctx), { count: 10, warnings: [] })
  assert.equal(ctx.sends[0].url, sd)
  await assert.rejects(runVote(plugin, { ...thread, res: 3 }, 'up', ctx), /No\./)
  const refused = createTestContext({ domains, routes: { [`GET ${sd}`]: 'エラー' } })
  await assert.rejects(runVote(plugin, { ...thread, postId: '1453705308' }, 'up', refused), /エラー/)
})

test('deleting a post sends the delete password; del asks for deletion', async () => {
  const post = { ...thread, postId: '1453705308' }
  const ctx = createTestContext({ domains, routes: { [`POST ${POST_URL}`]: 'ok', 'POST https://may.2chan.net/del.php': 'ok' } })
  assert.deepEqual(await runAction(plugin, 'delete', post, ctx, undefined, { deletePassword: 'pw' }), { message: 'レスを削除しました', reload: true, warnings: [] })
  assert.deepEqual(await runAction(plugin, 'delete-image', post, ctx, undefined, { deletePassword: 'pw' }), { message: '画像を削除しました', reload: true, warnings: [] })
  assert.deepEqual(await runAction(plugin, 'del', post, ctx), { message: '削除依頼をしました', reload: false, warnings: [] })
  assert.deepEqual(ctx.sends.map(s => [s.url, s.init.encoding, s.init.body]), [
    [POST_URL, 'cp932', { 1453705308: 'delete', responsemode: 'ajax', mode: 'usrdel', pwd: 'pw', onlyimgdel: '' }],
    [POST_URL, 'cp932', { 1453705308: 'delete', responsemode: 'ajax', mode: 'usrdel', pwd: 'pw', onlyimgdel: 'on' }],
    ['https://may.2chan.net/del.php', 'cp932', { mode: 'post', b: 'b', d: '1453705308', reason: '110', responsemode: 'ajax' }],
  ])
  const refused = createTestContext({ domains, routes: { [`POST ${POST_URL}`]: '削除キーが違います' } })
  assert.deepEqual(await runAction(plugin, 'delete', post, refused, undefined, { deletePassword: 'x' }), { message: '削除キーが違います', reload: false, warnings: [] })
  await assert.rejects(runAction(plugin, 'nosuch', post, ctx), /unknown action/)
})

test('getBoards parses bbsmenu.html and disambiguates 二次元裏 with img', async () => {
  const mayB = boardUrl({ server: 'may', board: 'b' })
  const imgB = boardUrl({ server: 'img', board: 'b' })
  const junB = boardUrl({ server: 'jun', board: 'b' })
  const datImg2 = boardUrl({ server: 'dat', board: 'img2' })
  const html = [
    '<B>ふたば☆ちゃんねる</B><BR>',
    '<B>画像板</B><BR>',
    `<A HREF="${mayB}futaba.htm" target=cont>二次元裏</A><BR>`,
    `<A HREF="${junB}futaba.htm" target=cont>二次元裏</A><BR>`,
    '<B>その他</B><BR>',
    `<A HREF="https://www.${DOMAIN}/" target=cont>ホーム</A><BR>`,
    `<A HREF="${datImg2}futaba.htm" target=cont>二次元画像</A><BR>`,
  ].join('\n')
  const ctx = createTestContext({ routes: { [BBSMENU_URL]: html } })
  const categories = await plugin.getBoards!(ctx)
  assert.deepEqual(categories, [
    {
      category: '画像板',
      boards: [
        { title: '二次元裏(img)', url: imgB },
        { title: '二次元裏(may)', url: mayB },
        { title: '二次元裏(jun)', url: junB },
      ],
    },
    {
      category: 'その他',
      boards: [
        { title: '二次元画像', url: datImg2 },
      ],
    },
  ])
  assert.equal(ctx.requests[0].init.encoding, 'cp932')
  assert.deepEqual(parseBoardMenu('<html></html>'), [])
})
