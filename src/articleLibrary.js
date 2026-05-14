import path from 'node:path';
import fs from 'fs-extra';
import sanitize from 'sanitize-filename';
import dayjs from 'dayjs';
import AdmZip from 'adm-zip';
import { DATA_DIR } from './config.js';
import { listArticles, downloadArticleHtml } from './wechatClient.js';
import { articleMatchesFilters } from './articleFilters.js';
import { extractArticle } from './contentExtractor.js';

const LIBRARY_DIR = path.join(DATA_DIR, 'article-library');

function accountId(accountOrId) {
  if (typeof accountOrId === 'string') return sanitize(accountOrId) || 'unknown';
  return sanitize(accountOrId?.fakeid || accountOrId?.nickname || 'unknown') || 'unknown';
}

function accountDir(accountOrId) {
  return path.join(LIBRARY_DIR, accountId(accountOrId));
}

function indexPath(accountOrId) {
  return path.join(accountDir(accountOrId), 'index.json');
}

function htmlDir(accountOrId) {
  return path.join(accountDir(accountOrId), 'html');
}

function articleKey(article) {
  return sanitize(article.id || article.appmsgid || article.url || article.title || 'article').slice(0, 140) || 'article';
}

export function articleHtmlPath(accountOrId, article) {
  return path.join(htmlDir(accountOrId), `${articleKey(article)}.html`);
}

async function readIndex(accountOrId) {
  const file = indexPath(accountOrId);
  if (!(await fs.pathExists(file))) return null;
  return fs.readJson(file);
}

async function writeIndex(account, articles) {
  const dir = accountDir(account);
  await fs.ensureDir(dir);
  const previous = (await readIndex(account)) || {};
  const existingById = new Map((previous.articles || []).map((article) => [article.id, article]));
  const merged = articles.map((article) => ({
    ...existingById.get(article.id),
    ...article,
    cachedHtml: article.cachedHtml || existingById.get(article.id)?.cachedHtml || false,
    htmlPath: existingById.get(article.id)?.htmlPath || article.htmlPath || articleHtmlPath(account, article)
  }));
  const payload = {
    account: {
      fakeid: account.fakeid,
      nickname: account.nickname || '',
      alias: account.alias || '',
      roundHeadImg: account.roundHeadImg || ''
    },
    updatedAt: new Date().toISOString(),
    count: merged.length,
    articles: merged
  };
  await fs.writeJson(indexPath(account), payload, { spaces: 2 });
  return payload;
}

export async function upsertLocalArticles(account, articles) {
  const data = await writeIndex(account, articles);
  return data;
}

export async function loadLocalArticles(accountOrId, filters = {}) {
  const data = await readIndex(accountOrId);
  const articles = data?.articles || [];
  return {
    account: data?.account || null,
    updatedAt: data?.updatedAt || null,
    total: articles.length,
    list: articles.filter((article) => articleMatchesFilters(article, filters)),
    source: 'local'
  };
}

export async function refreshArticleList(account, options = {}) {
  const pages = Number(options.pages || 1);
  const count = Number(options.count || 5);
  const articles = await listArticles(account, {
    query: options.query || '',
    pages,
    count
  });
  const data = await writeIndex(account, articles);
  return {
    ...data,
    list: data.articles.filter((article) => articleMatchesFilters(article, options.filters || {})),
    source: 'wechat'
  };
}

export async function addArticleUrl(account, url, options = {}) {
  const html = await downloadArticleHtml(url);
  const extracted = extractArticle(html, {});
  const article = {
    id: url,
    appmsgid: '',
    itemidx: 1,
    title: extracted.title || options.title || url,
    digest: extracted.fullText.slice(0, 120),
    url,
    cover: '',
    author: extracted.author || '',
    accountName: account.nickname || extracted.account || '链接导入',
    fakeid: account.fakeid,
    publishAt: 0,
    publishTimeText: extracted.publishTime || '',
    copyrightStat: 0,
    isOriginal: false,
    tag: '链接导入',
    cachedHtml: true,
    cachedAt: new Date().toISOString()
  };
  article.htmlPath = articleHtmlPath(account, article);
  await fs.ensureDir(path.dirname(article.htmlPath));
  await fs.writeFile(article.htmlPath, html, 'utf8');

  const previous = (await readIndex(account))?.articles || [];
  const byId = new Map(previous.map((item) => [item.id, item]));
  byId.set(article.id, { ...byId.get(article.id), ...article });
  await writeIndex(account, [...byId.values()]);
  return article;
}

export async function addArticleUrls(account, urls, options = {}) {
  const cleanUrls = urls
    .map((url) => String(url || '').trim())
    .filter((url) => /^https?:\/\/mp\.weixin\.qq\.com\//.test(url));
  const articles = [];
  for (const url of cleanUrls) {
    articles.push(await addArticleUrl(account, url, options));
    await wait(options.delayMs ?? 1200);
  }
  return articles;
}

export async function ensureArticleHtml(accountOrId, article, options = {}) {
  const targetPath = article.htmlPath || articleHtmlPath(accountOrId, article);
  if (!options.force && (await fs.pathExists(targetPath))) {
    return {
      html: await fs.readFile(targetPath, 'utf8'),
      htmlPath: targetPath,
      source: 'local'
    };
  }

  const html = await downloadArticleHtml(article.url);
  await fs.ensureDir(path.dirname(targetPath));
  await fs.writeFile(targetPath, html, 'utf8');
  await markArticleHtmlCached(accountOrId, article, targetPath);
  await wait(options.delayMs ?? 900);
  return {
    html,
    htmlPath: targetPath,
    source: 'wechat'
  };
}

export async function cacheArticleHtmlBatch(accountOrId, articles, options = {}) {
  const results = [];
  for (const article of articles) {
    const result = await ensureArticleHtml(accountOrId, article, options);
    results.push({
      id: article.id,
      title: article.title,
      htmlPath: result.htmlPath,
      source: result.source
    });
  }
  return results;
}

async function markArticleHtmlCached(accountOrId, article, targetPath) {
  const data = await readIndex(accountOrId);
  if (!data) return;
  data.articles = (data.articles || []).map((item) => {
    if (item.id !== article.id) return item;
    return {
      ...item,
      cachedHtml: true,
      htmlPath: targetPath,
      cachedAt: new Date().toISOString()
    };
  });
  data.count = data.articles.length;
  await fs.writeJson(indexPath(accountOrId), data, { spaces: 2 });
}

export async function listLibraryAccounts() {
  await fs.ensureDir(LIBRARY_DIR);
  const entries = await fs.readdir(LIBRARY_DIR);
  const accounts = [];
  for (const entry of entries) {
    const data = await readIndex(entry);
    if (!data?.account) continue;
    accounts.push({
      ...data.account,
      updatedAt: data.updatedAt,
      count: data.count || data.articles?.length || 0,
      cachedHtmlCount: (data.articles || []).filter((article) => article.cachedHtml).length
    });
  }
  return accounts.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
}

export function localRunLabel(accountName = 'local-export') {
  return `${accountName}-本地整理-${dayjs().format('YYYYMMDD')}`;
}

export async function importZipToLibrary(zipPath, options = {}) {
  const account = {
    fakeid: sanitize(options.fakeid || `import-${Date.now()}`),
    nickname: options.nickname || 'ZIP导入文章',
    alias: 'zip-import',
    roundHeadImg: ''
  };
  const zip = new AdmZip(zipPath);
  const htmlEntries = zip.getEntries().filter((entry) => !entry.isDirectory && /\.html?$/i.test(entry.entryName));
  const rawEntries = htmlEntries.filter((entry) => /(^|\/)raw-html\//i.test(entry.entryName));
  const entries = (rawEntries.length ? rawEntries : htmlEntries).filter((entry) => {
    const base = path.basename(entry.entryName).toLowerCase();
    return rawEntries.length || base !== 'articles.html';
  });
  const articles = [];

  for (const entry of entries) {
    const html = entry.getData().toString('utf8');
    const extracted = extractArticle(html, {});
    const title = extracted.title || path.basename(entry.entryName, path.extname(entry.entryName));
    const article = {
      id: `${account.fakeid}-${articles.length + 1}-${title}`,
      appmsgid: '',
      itemidx: 1,
      title,
      digest: extracted.fullText.slice(0, 120),
      url: extracted.sourceUrl || '',
      cover: '',
      author: extracted.author || '',
      accountName: account.nickname,
      fakeid: account.fakeid,
      publishAt: 0,
      publishTimeText: extracted.publishTime || '',
      copyrightStat: 0,
      isOriginal: false,
      tag: 'ZIP导入',
      cachedHtml: true,
      cachedAt: new Date().toISOString()
    };
    article.htmlPath = articleHtmlPath(account, article);
    await fs.ensureDir(path.dirname(article.htmlPath));
    await fs.writeFile(article.htmlPath, html, 'utf8');
    articles.push(article);
  }

  await writeIndex(account, articles);
  return {
    account,
    count: articles.length,
    articles
  };
}

function wait(ms) {
  if (!ms) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}
