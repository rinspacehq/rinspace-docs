// Node.js 22+ · https://rinspace.com/docs/personal-site/
// html 是建站输入，插入页面前按站点允许的元素、属性和链接协议清洗。
import { createHash } from 'node:crypto';

const origin = 'https://rinspace.com';
const api = '/api/public/v1';
const [handle, command = 'index', id] = process.argv.slice(2);
const decimal = value => typeof value === 'string' && /^[1-9][0-9]{0,18}$/.test(value);
const prefix = { article: 'a', book: 'b', post: 'p' };

function check(ok, message) {
  if (!ok) throw new Error(message);
}

async function request(path) {
  const url = new URL(path, origin);
  check(url.origin === origin, '请求地址不属于芥子环');
  const r = await fetch(url, {
    credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(45000),
  });
  if (!r.ok) {
    const problem = await r.json().catch(() => null);
    throw Object.assign(new Error([path, r.status, problem?.code].filter(Boolean).join(' ')), { status: r.status });
  }
  return r;
}

async function get(path) {
  return (await request(api + path)).json();
}

function project(item, user, type) {
  check(item.type === type && item.authorId === user.id && decimal(item.id), '作者、类型或编号不匹配');
  return { ...item, path: '/' + prefix[type] + '/' + item.id };
}

async function list(user, type) {
  const items = new Map();
  const seen = new Set();
  const query = new URLSearchParams({ pageSize: '30' });
  for (;;) {
    const page = await get('/users/' + encodeURIComponent(user.username) + '/' + type + 's?' + query);
    check(Array.isArray(page.items), '列表格式错误');
    for (const item of page.items) items.set(item.id, project(item, user, type));
    const token = page.nextPageToken;
    if (token === undefined) return [...items.values()];
    check(typeof token === 'string' && token && !seen.has(token), '分页令牌无效或重复');
    seen.add(token);
    query.set('pageToken', token);
  }
}

async function detail(user, type) {
  const item = await get('/' + type + 's/' + id);
  check(item.id === id, '详情编号不匹配');
  return project(item, user, type);
}

async function work(user) {
  try {
    return await detail(user, 'article');
  } catch (error) {
    if (error.status !== 404) throw error;
    return detail(user, 'book');
  }
}

async function download(item) {
  const pdf = item.pdf;
  check(pdf && Number.isSafeInteger(pdf.bytes) && pdf.bytes > 0, '没有可下载的 PDF');
  check(/^v\d+-[0-9a-f]{64}$/.test(pdf.version) && /^[0-9a-f]{64}$/.test(pdf.sha256), 'PDF 版本格式错误');
  const expected = '/api/publications/' + item.type + '/' + id + '/pdf/' + pdf.version + '/' + pdf.sha256 + '/file';
  check(pdf.fileUrl === expected, 'PDF 地址与版本不匹配');
  const r = await request(pdf.fileUrl);
  const bytes = Buffer.from(await r.arrayBuffer());
  check(bytes.length === pdf.bytes && createHash('sha256').update(bytes).digest('hex') === pdf.sha256,
    'PDF 长度或摘要不匹配');
  return bytes;
}

async function main() {
  const name = handle?.replace(/^@/, '');
  check(name && /^[a-z0-9_-]{3,32}$/i.test(name) &&
    (['index', 'posts'].includes(command) ||
      (['article', 'book', 'post', 'work', 'pdf'].includes(command) && decimal(id))),
    '用法为 node personal-site.mjs 用户名 [index | posts | article 编号 | book 编号 | post 编号 | pdf 编号]');
  const user = await get('/users/' + encodeURIComponent(name));
  check(user.id && user.username.toLowerCase() === name.toLowerCase(), '用户资料格式异常');
  if (process.env.RINSPACE_UID) check(process.env.RINSPACE_UID === user.id, '用户名对应的 UID 已变化');
  if (command === 'index') return { user, articles: await list(user, 'article'), books: await list(user, 'book') };
  if (command === 'posts') return list(user, 'post');
  if (command === 'pdf') return download(await work(user));
  if (command === 'work') return work(user);
  return detail(user, command);
}

try {
  const data = await main();
  process.stdout.write(Buffer.isBuffer(data) ? data : JSON.stringify(data, null, 2) + '\n');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
