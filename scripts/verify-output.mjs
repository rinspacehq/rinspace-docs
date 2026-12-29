import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';

const root = new URL('../out/', import.meta.url);
const pages = [
  ['index.html', '芥子环使用指南'],
  ['architecture/index.html', '系统架构'],
  ['creation/index.html', '文章与书籍'],
  ['markdown-book/index.html', '写 Markdown 书籍'],
  ['manifest/index.html', 'rinspace.yaml'],
  ['personal-site/index.html', '个人主页 API'],
  ['personal-site/works/index.html', '作品正文与 PDF'],
  ['personal-site/posts/index.html', '公开推文 API'],
  ['projects/index.html', '开源项目'],
  ['authoring/index.html', '编写文档'],
  ['friends/index.html', '友情链接'],
];

for (const [path, heading] of pages) {
  const html = await readFile(new URL(path, root), 'utf8');
  assert.ok(html.includes(heading), `${path} lacks ${heading}`);
  assert.ok(html.includes('/docs/_next/'), `${path} lacks prefixed assets`);
  assert.ok(!html.includes('href="/_next/'), `${path} has a root asset link`);
}

const assets = new URL('_next/static/', root);
assert.ok((await stat(assets)).isDirectory(), 'Next static assets missing');
assert.ok((await stat(new URL('assets/brand/rinspace-mark-128.png', root))).isFile(), 'Rinspace brand mark missing');
assert.ok((await stat(new URL('favicon-32x32.png', root))).isFile(), 'Rinspace favicon missing');
const search = JSON.parse(await readFile(new URL('api/search', root), 'utf8'));
assert.equal(search.type, 'advanced', 'Static search export missing');

const indexed = new Map(
  Object.values(search.docs.docs).filter(item => item.type === 'page').map(item => [item.url, item.content])
);
for (const [path, title] of pages) {
  const url = '/' + path.replace(/\/?index\.html$/, '');
  assert.equal(indexed.get(url), title, `Missing search entry for ${url}`);
}
const example = 'examples/personal-site.mjs';
assert.equal(await readFile(new URL(example, root), 'utf8'),
  await readFile(new URL('../public/' + example, import.meta.url), 'utf8'),
  'Homepage example changed during export');

console.log(`Verified ${pages.length} documentation routes, static assets and search export`);
