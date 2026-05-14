import path from 'node:path';
import express from 'express';
import fs from 'fs-extra';
import multer from 'multer';
import { fileURLToPath } from 'node:url';
import { DATA_DIR, ensureStorage, OUTPUT_DIR, ROOT_DIR } from './config.js';
import { clearSession, getSession, hasUsableSession, saveSession } from './sessionStore.js';
import { getLoginState, startLogin, stopLogin } from './loginManager.js';
import { parseToken, searchAccounts, WechatClientError } from './wechatClient.js';
import { articleMatchesFilters, exportArticles } from './exporter.js';
import {
  cacheArticleHtmlBatch,
  addArticleUrls,
  importZipToLibrary,
  listLibraryAccounts,
  loadLocalArticles,
  refreshArticleList
} from './articleLibrary.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 5177);

function publicSession(session) {
  return {
    loggedIn: hasUsableSession(session),
    token: session.token ? `${session.token.slice(0, 4)}****` : '',
    cookieLength: session.cookie?.length || 0,
    updatedAt: session.updatedAt,
    source: session.source
  };
}

function asyncRoute(handler) {
  return async (req, res, next) => {
    try {
      await handler(req, res, next);
    } catch (error) {
      next(error);
    }
  };
}

await ensureStorage();

const app = express();
const upload = multer({ dest: path.join(DATA_DIR, 'uploads') });
app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(ROOT_DIR, 'public')));
app.use('/downloads', express.static(OUTPUT_DIR));

app.get('/api/health', asyncRoute(async (_req, res) => {
  res.json({ ok: true });
}));

app.get('/api/session', asyncRoute(async (_req, res) => {
  res.json(publicSession(await getSession()));
}));

app.post('/api/session/manual', asyncRoute(async (req, res) => {
  const cookie = String(req.body.cookie || '').trim();
  const token = parseToken(req.body.token || req.body.url || '');
  if (!cookie || !token) {
    res.status(400).json({ error: 'Cookie 和 Token 都不能为空。Token 可以直接填数字，也可以填公众平台后台 URL。' });
    return;
  }

  const session = await saveSession({
    cookie,
    token,
    userAgent: req.body.userAgent || '',
    source: 'manual'
  });
  res.json(publicSession(session));
}));

app.delete('/api/session', asyncRoute(async (_req, res) => {
  res.json(publicSession(await clearSession()));
}));

app.post('/api/login/start', asyncRoute(async (_req, res) => {
  await startLogin();
  res.json(getLoginState());
}));

app.get('/api/login/status', asyncRoute(async (_req, res) => {
  res.json(getLoginState());
}));

app.post('/api/login/stop', asyncRoute(async (_req, res) => {
  res.json(await stopLogin());
}));

app.get('/api/accounts/search', asyncRoute(async (req, res) => {
  const query = String(req.query.q || '').trim();
  if (!query) {
    res.json({ list: [] });
    return;
  }

  const list = await searchAccounts(query, Number(req.query.limit || 10));
  res.json({ list });
}));

app.post('/api/articles/list', asyncRoute(async (req, res) => {
  const account = req.body.account;
  if (!account?.fakeid) {
    res.status(400).json({ error: '请选择公众号。' });
    return;
  }

  const filters = req.body.filters || {};
  const forceRefresh = Boolean(req.body.forceRefresh);
  const local = await loadLocalArticles(account.fakeid, filters);
  if (!forceRefresh) {
    res.json(local);
    return;
  }

  const refreshed = await refreshArticleList(account, {
    query: req.body.query || '',
    pages: req.body.pages || 1,
    count: req.body.count || 5,
    filters
  });
  res.json({
    list: refreshed.list,
    total: refreshed.articles.length,
    updatedAt: refreshed.updatedAt,
    source: 'wechat'
  });
}));

app.post('/api/articles/cache-html', asyncRoute(async (req, res) => {
  const account = req.body.account || req.body.accountName || '';
  const articles = Array.isArray(req.body.articles) ? req.body.articles : [];
  if (!articles.length) {
    res.status(400).json({ error: '请先选择需要缓存正文的文章。' });
    return;
  }

  const results = await cacheArticleHtmlBatch(account, articles, {
    force: Boolean(req.body.forceDownload),
    delayMs: Number(req.body.delayMs || 1200)
  });
  res.json({
    count: results.length,
    downloaded: results.filter((item) => item.source === 'wechat').length,
    local: results.filter((item) => item.source === 'local').length,
    list: results
  });
}));

app.get('/api/library/accounts', asyncRoute(async (_req, res) => {
  res.json({ list: await listLibraryAccounts() });
}));

app.post('/api/library/filter', asyncRoute(async (req, res) => {
  const account = req.body.account;
  if (!account?.fakeid) {
    res.status(400).json({ error: '请选择本地库。' });
    return;
  }
  res.json(await loadLocalArticles(account.fakeid, req.body.filters || {}));
}));

app.post('/api/library/import-zip', upload.single('zip'), asyncRoute(async (req, res) => {
  if (!req.file) {
    res.status(400).json({ error: '请选择 ZIP 文件。' });
    return;
  }
  const result = await importZipToLibrary(req.file.path, {
    nickname: req.body.nickname || 'ZIP导入文章'
  });
  await fs.remove(req.file.path);
  res.json(result);
}));

app.post('/api/library/import-urls', asyncRoute(async (req, res) => {
  const urls = String(req.body.urls || '')
    .split(/\n|,|，/)
    .map((url) => url.trim())
    .filter(Boolean);
  if (!urls.length) {
    res.status(400).json({ error: '请粘贴至少一个微信公众号文章链接。' });
    return;
  }
  const account = {
    fakeid: req.body.fakeid || `url-import-${Date.now()}`,
    nickname: req.body.nickname || '链接导入文章',
    alias: 'url-import',
    roundHeadImg: ''
  };
  const articles = await addArticleUrls(account, urls, {
    delayMs: Number(req.body.delayMs || 1200)
  });
  res.json({
    account,
    count: articles.length,
    articles
  });
}));

app.post('/api/export', asyncRoute(async (req, res) => {
  const articles = Array.isArray(req.body.articles) ? req.body.articles : [];
  if (!articles.length) {
    res.status(400).json({ error: '请先勾选需要导出的文章。' });
    return;
  }

  const result = await exportArticles(articles, {
    account: req.body.account || req.body.accountName || '',
    accountName: req.body.accountName || '',
    format: req.body.format || 'html',
    filters: req.body.filters || {},
    extract: req.body.extract || {},
    forceDownload: Boolean(req.body.forceDownload)
  });

  const relativeZip = path.relative(OUTPUT_DIR, result.zipPath);
  res.json({
    ...result,
    downloadUrl: `/downloads/${relativeZip.split(path.sep).join('/')}`
  });
}));

app.post('/api/export/library', asyncRoute(async (req, res) => {
  const account = req.body.account;
  if (!account?.fakeid) {
    res.status(400).json({ error: '请选择本地库中的公众号。' });
    return;
  }

  const local = await loadLocalArticles(account.fakeid, req.body.filters || {});
  if (!local.list.length) {
    res.status(400).json({ error: '本地库没有符合条件的文章。请先获取列表或缓存正文。' });
    return;
  }

  const result = await exportArticles(local.list, {
    account,
    accountName: account.nickname || local.account?.nickname || '',
    format: req.body.format || 'docx',
    filters: {},
    extract: req.body.extract || {},
    forceDownload: Boolean(req.body.forceDownload)
  });

  const relativeZip = path.relative(OUTPUT_DIR, result.zipPath);
  res.json({
    ...result,
    downloadUrl: `/downloads/${relativeZip.split(path.sep).join('/')}`
  });
}));

app.get('/api/output', asyncRoute(async (_req, res) => {
  const exists = await fs.pathExists(OUTPUT_DIR);
  if (!exists) {
    res.json({ list: [] });
    return;
  }
  const items = await fs.readdir(OUTPUT_DIR);
  res.json({
    list: items
      .filter((item) => item.endsWith('.zip'))
      .sort()
      .reverse()
      .map((item) => ({
        name: item,
        url: `/downloads/${encodeURIComponent(item)}`
      }))
  });
}));

app.use((error, _req, res, _next) => {
  const status = error.status || (error instanceof WechatClientError ? error.status : 500);
  console.error(error);
  res.status(status || 500).json({
    error: error.message || '服务器错误',
    details: process.env.NODE_ENV === 'development' ? error.details : undefined
  });
});

app.listen(PORT, () => {
  console.log(`公众号文章抓取工具已启动：http://localhost:${PORT}`);
});
