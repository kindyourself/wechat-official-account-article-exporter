import { chromium } from 'playwright-core';
import { saveSession } from './sessionStore.js';

let loginState = {
  status: 'idle',
  message: '未开始登录',
  qrImage: '',
  lastUrl: '',
  updatedAt: null
};

let browserPromise = null;
let activeBrowser = null;

const CHROME_PATHS = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'
];

function updateLoginState(patch) {
  loginState = {
    ...loginState,
    ...patch,
    updatedAt: new Date().toISOString()
  };
}

async function getExecutablePath() {
  for (const executablePath of CHROME_PATHS) {
    try {
      const fs = await import('fs-extra');
      if (await fs.default.pathExists(executablePath)) return executablePath;
    } catch {
      // Ignore and let Playwright use its bundled browser if available.
    }
  }
  return undefined;
}

async function captureSession(context, page, source = 'scan') {
  const cookies = await context.cookies('https://mp.weixin.qq.com');
  const cookie = cookies.map((item) => `${item.name}=${item.value}`).join('; ');
  const token = new URL(page.url()).searchParams.get('token') || '';
  if (!cookie || !token) return null;

  return saveSession({
    cookie,
    token,
    userAgent: await page.evaluate(() => navigator.userAgent),
    source
  });
}

async function findQrImage(page) {
  return page.evaluate(() => {
    const images = [...document.images].map((image) => ({
      src: image.currentSrc || image.src,
      width: image.naturalWidth || image.width,
      height: image.naturalHeight || image.height
    }));
    const qr = images.find((image) => image.src && image.width >= 120 && image.height >= 120);
    return qr?.src || '';
  });
}

export function getLoginState() {
  return loginState;
}

export async function startLogin() {
  if (browserPromise) {
    return loginState;
  }

  updateLoginState({
    status: 'opening',
    message: '正在打开微信公众平台登录页',
    qrImage: '',
    lastUrl: ''
  });

  browserPromise = (async () => {
    const executablePath = await getExecutablePath();
    const browser = await chromium.launch({
      headless: false,
      executablePath,
      args: ['--disable-blink-features=AutomationControlled']
    });
    activeBrowser = browser;
    const context = await browser.newContext({
      viewport: { width: 1280, height: 900 }
    });
    const page = await context.newPage();

    page.on('framenavigated', async () => {
      updateLoginState({ lastUrl: page.url() });
      if (page.url().includes('/cgi-bin/home') && page.url().includes('token=')) {
        const session = await captureSession(context, page);
        if (session) {
          updateLoginState({
            status: 'success',
            message: '扫码登录成功，登录态已保存',
            qrImage: '',
            lastUrl: page.url()
          });
          await browser.close();
          activeBrowser = null;
          browserPromise = null;
        }
      }
    });

    await page.goto('https://mp.weixin.qq.com/', { waitUntil: 'domcontentloaded' });
    updateLoginState({
      status: 'waiting_scan',
      message: '请在打开的浏览器中使用微信扫码登录',
      lastUrl: page.url()
    });

    const poll = setInterval(async () => {
      try {
        if (page.isClosed()) {
          clearInterval(poll);
          if (loginState.status !== 'success') {
            updateLoginState({ status: 'idle', message: '登录窗口已关闭' });
          }
          browserPromise = null;
          return;
        }

        const qrImage = await findQrImage(page);
        if (qrImage && qrImage !== loginState.qrImage) {
          updateLoginState({ qrImage });
        }

        if (page.url().includes('/cgi-bin/home') && page.url().includes('token=')) {
          const session = await captureSession(context, page);
          if (session) {
            clearInterval(poll);
            updateLoginState({
              status: 'success',
              message: '扫码登录成功，登录态已保存',
              qrImage: '',
              lastUrl: page.url()
            });
            await browser.close();
            activeBrowser = null;
            browserPromise = null;
          }
        }
      } catch (error) {
        clearInterval(poll);
        updateLoginState({
          status: 'error',
          message: error?.message || '扫码登录失败'
        });
        browserPromise = null;
      }
    }, 1200);

    browser.on('disconnected', () => {
      if (loginState.status !== 'success') {
        updateLoginState({ status: 'idle', message: '登录窗口已关闭' });
      }
      activeBrowser = null;
      browserPromise = null;
    });
  })().catch((error) => {
    updateLoginState({
      status: 'error',
      message: error?.message || '无法打开浏览器登录'
    });
    activeBrowser = null;
    browserPromise = null;
  });

  return loginState;
}

export async function stopLogin() {
  if (activeBrowser) {
    await activeBrowser.close();
    activeBrowser = null;
  }
  browserPromise = null;
  updateLoginState({ status: 'idle', message: '登录已取消', qrImage: '' });
  return loginState;
}
