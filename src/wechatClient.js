import dayjs from 'dayjs';
import { getSession, hasUsableSession } from './sessionStore.js';

const BASE = 'https://mp.weixin.qq.com';
const DEFAULT_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

class WechatClientError extends Error {
  constructor(message, status = 400, details = undefined) {
    super(message);
    this.name = 'WechatClientError';
    this.status = status;
    this.details = details;
  }
}

function normalizeCookies(cookie) {
  return String(cookie || '')
    .split(';')
    .map((item) => item.trim())
    .filter(Boolean)
    .join('; ');
}

function extractToken(text) {
  const match = String(text || '').match(/token=(\d+)/);
  return match?.[1] || '';
}

export function parseToken(input) {
  const value = String(input || '').trim();
  if (!value) return '';
  if (/^\d+$/.test(value)) return value;
  return extractToken(value);
}

function parseWechatResponse(payload) {
  const baseResp = payload?.base_resp || payload?.baseResp || payload?.BaseResp;
  const ret = Number(baseResp?.ret ?? payload?.ret ?? 0);
  if (ret !== 0) {
    const msg = baseResp?.err_msg || baseResp?.errmsg || payload?.errmsg || '微信接口返回错误';
    if (ret === 200074) {
      throw new WechatClientError(
        '微信拒绝获取文章列表：当前登录账号可能是小程序账号，或没有公众号后台的图文/文章列表权限。请用订阅号/服务号后台重新扫码登录。',
        403,
        payload
      );
    }
    if (ret === 200003 || ret === 200013 || ret === 200014 || ret === 200015 || ret === 1) {
      throw new WechatClientError(`登录态失效或权限不足：${msg}`, 401, payload);
    }
    throw new WechatClientError(`微信接口错误：${msg}`, 502, payload);
  }
}

async function requestWechat(pathname, params = {}, init = {}) {
  const session = await getSession();
  if (!hasUsableSession(session)) {
    throw new WechatClientError('请先扫码登录，或手动保存 Cookie 和 Token。', 401);
  }

  const url = new URL(pathname, BASE);
  Object.entries({
    token: session.token,
    lang: 'zh_CN',
    f: 'json',
    ajax: 1,
    ...params
  }).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') {
      url.searchParams.set(key, String(value));
    }
  });

  const response = await fetch(url, {
    ...init,
    headers: {
      Cookie: normalizeCookies(session.cookie),
      'User-Agent': session.userAgent || DEFAULT_UA,
      Referer: `${BASE}/`,
      Accept: 'application/json, text/javascript, */*; q=0.01',
      'X-Requested-With': 'XMLHttpRequest',
      ...(init.headers || {})
    }
  });

  const text = await response.text();
  if (!response.ok) {
    throw new WechatClientError(`微信接口 HTTP ${response.status}`, response.status, text.slice(0, 500));
  }

  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new WechatClientError('微信接口没有返回 JSON，登录态可能已失效。', 502, text.slice(0, 500));
  }

  parseWechatResponse(payload);
  return payload;
}

function normalizeBizItem(item) {
  return {
    fakeid: item.fakeid,
    nickname: item.nickname || item.nick_name || item.alias || '',
    alias: item.alias || '',
    serviceType: item.service_type ?? item.serviceType ?? '',
    signature: item.signature || item.desc || '',
    roundHeadImg: item.round_head_img || item.roundHeadImg || item.head_img || '',
    verifyFlag: item.verify_flag ?? item.verifyFlag ?? '',
    raw: item
  };
}

function normalizeArticleItem(item, account) {
  const publishAt = Number(item.update_time || item.create_time || item.publish_time || 0);
  const title = item.title || item.cover_title || '';
  const url = decodeHtmlEntities(item.link || item.url || item.content_url || '');
  const digest = item.digest || item.summary || item.appmsg_digest || '';

  return {
    id: item.appmsgid ? `${item.appmsgid}_${item.itemidx || 1}` : url || title,
    appmsgid: item.appmsgid || '',
    itemidx: Number(item.itemidx || 1),
    title,
    digest,
    url,
    cover: item.cover || item.cover_url || '',
    author: item.author || account?.nickname || '',
    accountName: account?.nickname || '',
    fakeid: account?.fakeid || '',
    publishAt,
    publishTimeText: publishAt ? dayjs.unix(publishAt).format('YYYY-MM-DD HH:mm') : '',
    copyrightStat: Number(item.copyright_stat || item.copyrightStat || 0),
    isOriginal: Number(item.copyright_stat || item.copyrightStat || 0) === 11,
    tag: item.tag || item.album_title || '',
    raw: item
  };
}

function decodeHtmlEntities(value) {
  return String(value || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

export async function searchAccounts(query, limit = 10) {
  const payload = await requestWechat('/cgi-bin/searchbiz', {
    action: 'search_biz',
    query,
    count: limit,
    begin: 0
  });
  const list = payload?.list || payload?.data?.list || [];
  return list.map(normalizeBizItem);
}

export async function listArticles(account, options = {}) {
  const count = Number(options.count || 5);
  const pages = Number(options.pages || 1);
  const articles = [];

  for (let page = 0; page < pages; page += 1) {
    const begin = page * count;
    const payload = await requestWechat('/cgi-bin/appmsg', {
      action: 'list_ex',
      query: options.query || '',
      fakeid: account.fakeid,
      type: 9,
      begin,
      count
    });
    const list = payload?.app_msg_list || payload?.appMsgList || payload?.list || [];
    articles.push(...list.map((item) => normalizeArticleItem(item, account)));
    if (list.length < count) break;
  }

  return articles;
}

export async function downloadArticleHtml(url) {
  if (!url || !/^https?:\/\/mp\.weixin\.qq\.com\//.test(url)) {
    throw new WechatClientError('文章链接为空或不是微信文章链接。', 400);
  }

  const session = await getSession();
  const response = await fetch(url, {
    headers: {
      Cookie: normalizeCookies(session.cookie || ''),
      'User-Agent': session.userAgent || DEFAULT_UA,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
    }
  });

  if (!response.ok) {
    throw new WechatClientError(`下载文章失败：HTTP ${response.status}`, response.status);
  }

  return response.text();
}

export { WechatClientError };
