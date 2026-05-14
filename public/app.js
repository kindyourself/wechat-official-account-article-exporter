const state = {
  session: null,
  loginTimer: null,
  searchTimer: null,
  selectedAccount: null,
  selectedLibrary: null,
  accounts: [],
  libraries: [],
  articles: []
};

const el = {
  sessionSummary: document.querySelector('#sessionSummary'),
  loginBadge: document.querySelector('#loginBadge'),
  refreshSessionBtn: document.querySelector('#refreshSessionBtn'),
  clearSessionBtn: document.querySelector('#clearSessionBtn'),
  scanLoginBtn: document.querySelector('#scanLoginBtn'),
  stopLoginBtn: document.querySelector('#stopLoginBtn'),
  loginMessage: document.querySelector('#loginMessage'),
  qrPreview: document.querySelector('#qrPreview'),
  manualToken: document.querySelector('#manualToken'),
  manualCookie: document.querySelector('#manualCookie'),
  manualSaveBtn: document.querySelector('#manualSaveBtn'),
  accountSearchInput: document.querySelector('#accountSearchInput'),
  accountResults: document.querySelector('#accountResults'),
  refreshLibraryBtn: document.querySelector('#refreshLibraryBtn'),
  libraryResults: document.querySelector('#libraryResults'),
  zipImportName: document.querySelector('#zipImportName'),
  zipFile: document.querySelector('#zipFile'),
  importZipBtn: document.querySelector('#importZipBtn'),
  articleUrls: document.querySelector('#articleUrls'),
  urlImportName: document.querySelector('#urlImportName'),
  importUrlsBtn: document.querySelector('#importUrlsBtn'),
  selectedAccountText: document.querySelector('#selectedAccountText'),
  loadArticlesBtn: document.querySelector('#loadArticlesBtn'),
  refreshArticlesBtn: document.querySelector('#refreshArticlesBtn'),
  libraryStatus: document.querySelector('#libraryStatus'),
  startDate: document.querySelector('#startDate'),
  endDate: document.querySelector('#endDate'),
  titleKeyword: document.querySelector('#titleKeyword'),
  tagKeyword: document.querySelector('#tagKeyword'),
  originalOnly: document.querySelector('#originalOnly'),
  pages: document.querySelector('#pages'),
  count: document.querySelector('#count'),
  selectAllArticles: document.querySelector('#selectAllArticles'),
  articleCount: document.querySelector('#articleCount'),
  articleList: document.querySelector('#articleList'),
  cacheHtmlBtn: document.querySelector('#cacheHtmlBtn'),
  exportBtn: document.querySelector('#exportBtn'),
  exportLibraryBtn: document.querySelector('#exportLibraryBtn'),
  gradeKeyword: document.querySelector('#gradeKeyword'),
  questionKeywords: document.querySelector('#questionKeywords'),
  answerKeywords: document.querySelector('#answerKeywords'),
  contentKeywords: document.querySelector('#contentKeywords'),
  contentSelectors: document.querySelector('#contentSelectors'),
  exportStatus: document.querySelector('#exportStatus')
};

async function api(path, options = {}) {
  const isFormData = options.body instanceof FormData;
  const response = await fetch(path, {
    ...options,
    headers: isFormData
      ? options.headers || {}
      : {
          'Content-Type': 'application/json',
          ...(options.headers || {})
        }
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || `请求失败：${response.status}`);
  return payload;
}

function renderSession(session) {
  state.session = session;
  if (session.loggedIn) {
    el.sessionSummary.textContent = `已保存登录态，来源：${session.source || '未知'}，更新时间：${session.updatedAt || '未知'}`;
    el.loginBadge.textContent = '已登录';
    el.loginBadge.classList.add('ok');
  } else {
    el.sessionSummary.textContent = '未登录，请扫码登录或手动保存 Cookie / Token';
    el.loginBadge.textContent = '未登录';
    el.loginBadge.classList.remove('ok');
  }
}

async function refreshSession() {
  renderSession(await api('/api/session'));
}

async function refreshLoginStatus() {
  const status = await api('/api/login/status');
  el.loginMessage.textContent = status.message || status.status;
  if (status.qrImage) {
    el.qrPreview.src = status.qrImage;
    el.qrPreview.style.display = 'block';
  } else {
    el.qrPreview.removeAttribute('src');
    el.qrPreview.style.display = 'none';
  }
  if (status.status === 'success') {
    clearInterval(state.loginTimer);
    state.loginTimer = null;
    await refreshSession();
  }
}

function filters() {
  return {
    startDate: el.startDate.value,
    endDate: el.endDate.value,
    titleKeyword: el.titleKeyword.value.trim(),
    tagKeyword: el.tagKeyword.value.trim(),
    originalOnly: el.originalOnly.checked
  };
}

function selectedFormat() {
  return document.querySelector('input[name="format"]:checked')?.value || 'docx';
}

function selectedExtractMode() {
  return document.querySelector('input[name="extractMode"]:checked')?.value || 'gradeQa';
}

function extractOptions() {
  return {
    mode: selectedExtractMode(),
    grade: el.gradeKeyword.value.trim() || '二年级',
    questionKeywords: el.questionKeywords.value,
    answerKeywords: el.answerKeywords.value,
    contentKeywords: el.contentKeywords.value,
    selectors: el.contentSelectors.value
  };
}

function chooseLibrary(account) {
  state.selectedLibrary = account;
  state.selectedAccount = account;
  el.selectedAccountText.textContent = `${account.nickname || account.fakeid} · 本地库`;
  el.loadArticlesBtn.disabled = false;
  el.refreshArticlesBtn.disabled = false;
  el.exportLibraryBtn.disabled = false;
}

function renderAccounts(accounts) {
  state.accounts = accounts;
  el.accountResults.innerHTML = '';
  if (!accounts.length) {
    el.accountResults.innerHTML = '<div class="article-list empty">没有匹配结果</div>';
    return;
  }

  for (const account of accounts) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `account-card${state.selectedAccount?.fakeid === account.fakeid ? ' active' : ''}`;
    button.innerHTML = `
      <img src="${account.roundHeadImg || ''}" alt="">
      <span>
        <strong>${escapeHtml(account.nickname || account.alias || account.fakeid)}</strong>
        <span>${escapeHtml(account.alias || account.signature || account.fakeid)}</span>
      </span>
    `;
    button.addEventListener('click', () => {
      state.selectedAccount = account;
      state.selectedLibrary = account;
      el.selectedAccountText.textContent = `${account.nickname || account.alias} · 可刷新入库`;
      el.loadArticlesBtn.disabled = false;
      el.refreshArticlesBtn.disabled = false;
      el.exportLibraryBtn.disabled = false;
      renderAccounts(state.accounts);
    });
    el.accountResults.appendChild(button);
  }
}

async function searchAccounts() {
  const query = el.accountSearchInput.value.trim();
  if (!query) {
    renderAccounts([]);
    return;
  }

  el.accountResults.innerHTML = '<div class="article-list empty">搜索中</div>';
  const payload = await api(`/api/accounts/search?q=${encodeURIComponent(query)}`);
  renderAccounts(payload.list || []);
}

function renderLibraries(libraries) {
  state.libraries = libraries;
  el.libraryResults.innerHTML = '';
  if (!libraries.length) {
    el.libraryResults.innerHTML = '<div class="article-list empty">暂无本地库</div>';
    return;
  }

  for (const library of libraries) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `account-card${state.selectedLibrary?.fakeid === library.fakeid ? ' active' : ''}`;
    button.innerHTML = `
      <img src="${library.roundHeadImg || ''}" alt="">
      <span>
        <strong>${escapeHtml(library.nickname || library.fakeid)}</strong>
        <span>${library.count || 0} 篇，正文 ${library.cachedHtmlCount || 0} 篇</span>
      </span>
    `;
    button.addEventListener('click', () => {
      chooseLibrary(library);
      renderLibraries(state.libraries);
      loadArticles(false).catch(showArticleError);
    });
    el.libraryResults.appendChild(button);
  }
}

async function refreshLibraries() {
  const payload = await api('/api/library/accounts');
  renderLibraries(payload.list || []);
}

function renderArticles(articles, preserveSelection = false, meta = {}) {
  state.articles = articles.map((article) => ({
    ...article,
    selected: preserveSelection ? Boolean(article.selected) : true
  }));
  el.articleCount.textContent = `${state.articles.length} 篇文章`;
  el.selectAllArticles.checked = state.articles.length > 0;
  el.exportBtn.disabled = state.articles.length === 0;
  el.cacheHtmlBtn.disabled = state.articles.length === 0;
  el.exportLibraryBtn.disabled = !state.selectedLibrary;

  if (meta.source) {
    el.libraryStatus.textContent = `当前列表来源：${meta.source === 'wechat' ? '微信刷新后已入库' : '本地库'}，共 ${meta.total ?? state.articles.length} 篇，更新时间：${meta.updatedAt || '未知'}`;
  }

  if (!state.articles.length) {
    el.articleList.className = 'article-list empty';
    el.articleList.textContent = '没有符合条件的文章';
    return;
  }

  el.articleList.className = 'article-list';
  el.articleList.innerHTML = '';
  state.articles.forEach((article, index) => {
    const row = document.createElement('div');
    row.className = 'article-row';
    row.innerHTML = `
      <input type="checkbox" ${article.selected ? 'checked' : ''} aria-label="选择文章">
      <div>
        <div class="article-title">${escapeHtml(article.title || '未命名文章')}</div>
        <div class="article-digest">${escapeHtml(article.digest || article.url || '')}</div>
      </div>
      <div class="article-meta">${escapeHtml(article.publishTimeText || '')}</div>
      <div class="article-badge ${article.cachedHtml ? 'cached' : ''}">${article.cachedHtml ? '已缓存' : article.isOriginal ? '原创' : '列表'}</div>
    `;
    row.querySelector('input').addEventListener('change', (event) => {
      state.articles[index].selected = event.target.checked;
      updateSelectionState();
    });
    el.articleList.appendChild(row);
  });
  updateSelectionState();
}

function updateSelectionState() {
  const selectedCount = state.articles.filter((article) => article.selected).length;
  el.exportBtn.disabled = selectedCount === 0;
  el.cacheHtmlBtn.disabled = selectedCount === 0;
  el.articleCount.textContent = `${state.articles.length} 篇文章，已选 ${selectedCount} 篇`;
}

async function loadArticles(forceRefresh = false) {
  const account = forceRefresh ? state.selectedAccount : state.selectedLibrary || state.selectedAccount;
  if (!account) return;

  el.articleList.className = 'article-list empty';
  el.articleList.textContent = forceRefresh ? '正在从微信刷新文章列表' : '正在读取本地文章列表';
  el.loadArticlesBtn.disabled = true;
  el.refreshArticlesBtn.disabled = true;

  try {
    const payload = await api('/api/articles/list', {
      method: 'POST',
      body: JSON.stringify({
        account,
        pages: Number(el.pages.value || 3),
        count: Number(el.count.value || 5),
        filters: filters(),
        forceRefresh
      })
    });
    state.selectedLibrary = account;
    renderArticles(payload.list || [], false, payload);
    await refreshLibraries();
  } finally {
    el.loadArticlesBtn.disabled = false;
    el.refreshArticlesBtn.disabled = false;
  }
}

function exportPayload(articles) {
  return {
    account: state.selectedLibrary || state.selectedAccount || '',
    accountName: state.selectedLibrary?.nickname || state.selectedAccount?.nickname || '',
    articles,
    format: selectedFormat(),
    filters: {},
    extract: extractOptions()
  };
}

async function cacheSelectedHtml() {
  const selected = state.articles.filter((article) => article.selected);
  if (!selected.length) return;

  el.exportStatus.textContent = '正在缓存所选正文。这个动作会访问微信，请不要频繁操作。';
  el.cacheHtmlBtn.disabled = true;
  try {
    const payload = await api('/api/articles/cache-html', {
      method: 'POST',
      body: JSON.stringify({
        account: state.selectedLibrary || state.selectedAccount || '',
        articles: selected,
        delayMs: 1500
      })
    });
    el.exportStatus.textContent = `缓存完成：${payload.count} 篇，新增下载 ${payload.downloaded} 篇，本地已有 ${payload.local} 篇。`;
    await loadArticles(false);
  } finally {
    el.cacheHtmlBtn.disabled = false;
  }
}

async function exportSelected() {
  const selected = state.articles.filter((article) => article.selected);
  if (!selected.length) return;

  el.exportStatus.textContent = '正在从本地正文整理并导出';
  el.exportBtn.disabled = true;
  try {
    const payload = await api('/api/export', {
      method: 'POST',
      body: JSON.stringify(exportPayload(selected))
    });
    el.exportStatus.innerHTML = `完成：${payload.count} 篇文章。<a href="${payload.downloadUrl}">下载 ZIP</a>`;
  } finally {
    el.exportBtn.disabled = false;
  }
}

async function exportLibrary() {
  if (!state.selectedLibrary) return;
  el.exportStatus.textContent = '正在从本地库筛选、整理并导出';
  el.exportLibraryBtn.disabled = true;
  try {
    const payload = await api('/api/export/library', {
      method: 'POST',
      body: JSON.stringify({
        account: state.selectedLibrary,
        format: selectedFormat(),
        filters: filters(),
        extract: extractOptions()
      })
    });
    el.exportStatus.innerHTML = `整库导出完成：${payload.count} 篇文章。<a href="${payload.downloadUrl}">下载 ZIP</a>`;
  } finally {
    el.exportLibraryBtn.disabled = false;
  }
}

async function importZip() {
  const file = el.zipFile.files?.[0];
  if (!file) {
    el.libraryStatus.textContent = '请选择 ZIP 文件。';
    return;
  }

  const form = new FormData();
  form.append('zip', file);
  form.append('nickname', el.zipImportName.value.trim() || 'ZIP导入文章');
  el.libraryStatus.textContent = '正在导入 ZIP';
  const payload = await api('/api/library/import-zip', {
    method: 'POST',
    body: form
  });
  el.libraryStatus.textContent = `ZIP 导入完成：${payload.count} 篇。`;
  chooseLibrary(payload.account);
  await refreshLibraries();
  await loadArticles(false);
}

async function importUrls() {
  const urls = el.articleUrls.value.trim();
  if (!urls) {
    el.libraryStatus.textContent = '请先粘贴文章链接。';
    return;
  }

  el.libraryStatus.textContent = '正在导入文章链接。这个动作会访问微信文章页面。';
  const payload = await api('/api/library/import-urls', {
    method: 'POST',
    body: JSON.stringify({
      urls,
      nickname: el.urlImportName.value.trim() || '链接导入文章'
    })
  });
  el.libraryStatus.textContent = `文章链接导入完成：${payload.count} 篇。`;
  chooseLibrary(payload.account);
  await refreshLibraries();
  await loadArticles(false);
}

function showArticleError(error) {
  el.articleList.className = 'article-list empty';
  el.articleList.textContent = error.message;
}

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function bindEvents() {
  el.refreshSessionBtn.addEventListener('click', refreshSession);
  el.clearSessionBtn.addEventListener('click', async () => {
    await api('/api/session', { method: 'DELETE' });
    await refreshSession();
  });
  el.scanLoginBtn.addEventListener('click', async () => {
    await api('/api/login/start', { method: 'POST' });
    await refreshLoginStatus();
    if (!state.loginTimer) state.loginTimer = setInterval(refreshLoginStatus, 1500);
  });
  el.stopLoginBtn.addEventListener('click', async () => {
    await api('/api/login/stop', { method: 'POST' });
    if (state.loginTimer) clearInterval(state.loginTimer);
    state.loginTimer = null;
    await refreshLoginStatus();
  });
  el.manualSaveBtn.addEventListener('click', async () => {
    const session = await api('/api/session/manual', {
      method: 'POST',
      body: JSON.stringify({
        token: el.manualToken.value,
        cookie: el.manualCookie.value
      })
    });
    renderSession(session);
    el.loginMessage.textContent = '手动登录态已保存';
  });
  el.accountSearchInput.addEventListener('input', () => {
    clearTimeout(state.searchTimer);
    state.searchTimer = setTimeout(() => {
      searchAccounts().catch((error) => {
        el.accountResults.innerHTML = `<div class="article-list empty">${escapeHtml(error.message)}</div>`;
      });
    }, 350);
  });
  el.refreshLibraryBtn.addEventListener('click', () => {
    refreshLibraries().catch((error) => {
      el.libraryResults.innerHTML = `<div class="article-list empty">${escapeHtml(error.message)}</div>`;
    });
  });
  el.importZipBtn.addEventListener('click', () => {
    importZip().catch((error) => {
      el.libraryStatus.textContent = error.message;
    });
  });
  el.importUrlsBtn.addEventListener('click', () => {
    importUrls().catch((error) => {
      el.libraryStatus.textContent = error.message;
    });
  });
  el.loadArticlesBtn.addEventListener('click', () => {
    loadArticles(false).catch(showArticleError);
  });
  el.refreshArticlesBtn.addEventListener('click', () => {
    loadArticles(true).catch(showArticleError);
  });
  el.selectAllArticles.addEventListener('change', (event) => {
    state.articles = state.articles.map((article) => ({ ...article, selected: event.target.checked }));
    renderArticles(state.articles, true);
  });
  [el.startDate, el.endDate, el.titleKeyword, el.tagKeyword, el.originalOnly].forEach((input) => {
    input.addEventListener('change', () => {
      if (state.selectedLibrary || state.selectedAccount) {
        loadArticles(false).catch(showArticleError);
      }
    });
  });
  el.cacheHtmlBtn.addEventListener('click', () => {
    cacheSelectedHtml().catch((error) => {
      el.exportStatus.textContent = error.message;
      el.cacheHtmlBtn.disabled = false;
    });
  });
  el.exportBtn.addEventListener('click', () => {
    exportSelected().catch((error) => {
      el.exportStatus.textContent = error.message;
      el.exportBtn.disabled = false;
    });
  });
  el.exportLibraryBtn.addEventListener('click', () => {
    exportLibrary().catch((error) => {
      el.exportStatus.textContent = error.message;
      el.exportLibraryBtn.disabled = false;
    });
  });
}

bindEvents();
refreshSession().catch((error) => {
  el.sessionSummary.textContent = error.message;
});
refreshLibraries().catch((error) => {
  el.libraryResults.innerHTML = `<div class="article-list empty">${escapeHtml(error.message)}</div>`;
});

if (window.lucide) {
  window.lucide.createIcons();
}
