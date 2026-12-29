// Node.js 22+ · https://rinspace.com/docs/personal-site/
// 输出是构建输入。html 字段仍需清洗，不能直接写入网页。
import { createHash } from 'node:crypto';

const origin = 'https://rinspace.com';
const [name, command = 'index', id] = process.argv.slice(2);
const decimal = value => typeof value === 'string' && /^[1-9][0-9]*$/.test(value);
function check(ok, message) {
  if (!ok) throw new Error(message);
}

async function request(path, params = {}) {
  const url = new URL(path, origin);
  check(url.origin === origin, '请求地址不属于芥子环');
  url.search = new URLSearchParams(params);
  const r = await fetch(url, {
    credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(45000),
  });
  check(r.ok, `HTTP ${r.status} · ${url.pathname}`);
  return r;
}
async function get(path, params) {
  return (await request(path, params)).json();
}

async function works(user, type) {
  const result = new Map();
  for (let page = 1; ; page++) {
    const data = await get('/api/content', {
      username: user.username, type, order: 'newest', page, size: 50,
    });
    const { items, pageSize } = data;
    check(data.page === page && pageSize > 0 && Array.isArray(items), '作品列表格式异常');
    const before = result.size;
    for (const w of items) {
      check(decimal(w.id) && w.type === type && w.status === 'published' &&
        w.authorUid === user.id, '作品归属或状态已变化');
      result.set(w.id, {
        id: w.id, path: (type === 'blog' ? '/a/' : '/b/') + w.id,
        title: w.title, excerpt: w.excerpt, cover: w.coverUrl,
        tags: (w.tag_items ?? []).map(tag => tag.display_name),
        publishedAt: w.publishedAt, updatedAt: w.updatedAt,
      });
    }
    if (items.length < pageSize) return [...result.values()];
    check(result.size > before, '作品分页重复');
  }
}

function block(body, key) {
  const start = '[[RIN_' + key + ']]';
  const end = body.lastIndexOf('[[/RIN_' + key + ']]');
  const at = body.lastIndexOf(start, end);
  return at < 0 || end < 0 ? '' : body.slice(at + start.length, end).trim();
}

function articleHTML(body) {
  const encoded = block(body, 'MARKDOWN_RENDER');
  if (!encoded) return block(body, 'WRITER');
  const { result } = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  const doc = result?.inline;
  check(doc?.state === 'final' && doc.contentKind === 'markdown' &&
    doc.bundleHash && doc.bundleHash === result.resultHash &&
    doc.pages?.length === 1 && doc.pages[0].fragmentFormat === 'html',
    '无法识别文章的发布格式');
  return doc.pages[0].fragment;
}

async function readBook(work) {
  const pages = new Map();
  let section, total, toc;
  do {
    const b = await get('/api/books/' + work.id + '/read', section ? { section } : {});
    total ??= b.pageCount;
    toc ??= b.toc;
    const p = b.page;
    check(b.post.id === work.id && b.post.authorUid === work.authorUid &&
      b.post.status === 'published' && b.publicationCommit === work.publicationCommit &&
      Number.isInteger(total) && b.pageCount === total && b.pageIndex === pages.size &&
      pages.size < total && p?.id && !pages.has(p.id) && (!section || p.id === section),
      '书籍版本或分页已变化，请从第一节重新读取');
    pages.set(p.id, { id: p.id, title: p.text, level: p.level, html: p.html });
    section = b.next?.id;
  } while (section);
  check(pages.size === total, '书籍缺页');
  return { toc, pages: [...pages.values()] };
}

async function publication(user) {
  const work = await get('/api/content/' + id);
  check(work.id === id && work.authorUid === user.id && work.status === 'published' &&
    ['blog', 'book'].includes(work.type), '这不是该用户的公开作品');
  const kind = work.type === 'blog' ? 'article' : 'book';
  const base = '/api/publications/' + kind + '/' + id + '/pdf';
  let pdf;
  if (work.publicationPdf) {
    const m = await get(base);
    check(m.id === id && m.kind === kind && m.mediaType === 'application/pdf' &&
      m.version === work.publicationPdf.version && m.sha256 === work.publicationPdf.sha256 &&
      /^[a-f0-9]{64}$/.test(m.sha256) && /^v\d+-[a-f0-9]{64}$/.test(m.version) &&
      m.fileUrl === base + '/' + m.version + '/' + m.sha256 + '/file',
      'PDF 版本已变化，请重新读取作品');
    pdf = { version: m.version, pages: m.pages, bytes: m.bytes, sha256: m.sha256, fileUrl: m.fileUrl };
  }
  if (command === 'pdf') {
    check(pdf, '该作品暂无公开 PDF');
    const file = await request(pdf.fileUrl);
    const bytes = Buffer.from(await file.arrayBuffer());
    check(bytes.length === pdf.bytes && createHash('sha256').update(bytes).digest('hex') === pdf.sha256,
      'PDF 长度或摘要不匹配');
    return bytes;
  }
  const info = { id, title: work.title, kind, publicationCommit: work.publicationCommit, pdf };
  const content = kind === 'book' ? await readBook(work) : { html: articleHTML(work.body) };
  const parts = kind === 'book' ? content.pages.map(p => p.html) : [content.html];
  const placeholder = html => !html || /\bdata-rin-pdf\s*=/.test(html);
  if (pdf && parts.every(placeholder)) return { ...info, pdfOnly: true };
  check(!parts.some(placeholder), '没有完整的网页正文');
  return { ...info, ...content };
}

async function posts(user) {
  const { accountId } = await get('/api/social/accounts/' + user.id + '/statuses');
  check(decimal(accountId), '未找到里世界账号');
  const result = new Map(), seen = new Set();
  let cursor;
  do {
    const params = { limit: 40, exclude_replies: true, exclude_reblogs: true };
    if (cursor) params.max_id = cursor;
    const batch = await get('/api/v1/accounts/' + accountId + '/statuses', params);
    check(Array.isArray(batch), '推文列表格式异常');
    for (const t of batch) {
      if (t.account?.id !== accountId || t.visibility !== 'public' || t.reblog) continue;
      if (t.in_reply_to_id && t.in_reply_to_account_id !== accountId) continue;
      check(decimal(t.id), '推文编号格式异常');
      result.set(t.id, {
        id: t.id, path: '/p/' + t.id, createdAt: t.created_at, html: t.content,
        warning: t.spoiler_text, sensitive: t.sensitive,
        media: (t.media_attachments ?? []).map(m => ({
          type: m.type, url: m.url, preview: m.preview_url, description: m.description,
        })),
      });
    }
    if (!batch.length) break;
    cursor = batch.at(-1).id;
    check(decimal(cursor) && !seen.has(cursor), '推文分页重复');
    seen.add(cursor);
  } while (cursor);
  return [...result.values()];
}

async function main() {
  check(name && (['index', 'posts'].includes(command) ||
    (['work', 'pdf'].includes(command) && decimal(id))),
    '用法：node personal-site.mjs 用户名 [index | posts | work 作品ID | pdf 作品ID]');
  const u = await get('/api/personal/user/info', { username: name.replace(/^@/, '') });
  check(decimal(u.id) && u.username, '用户资料格式异常');
  if (process.env.RINSPACE_UID) check(process.env.RINSPACE_UID === u.id, '用户名对应的 UID 已变化');
  if (command === 'posts') return posts(u);
  if (command !== 'index') return publication(u);
  const { id: uid, username, display_name, avatar, bio, website, location, cover_url } = u;
  return {
    user: { id: uid, username, display_name, avatar, bio, website, location, cover_url },
    articles: await works(u, 'blog'), books: await works(u, 'book'),
  };
}

try {
  const data = await main();
  process.stdout.write(Buffer.isBuffer(data) ? data : JSON.stringify(data, null, 2) + '\n');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
