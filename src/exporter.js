import path from 'node:path';
import fs from 'fs-extra';
import sanitize from 'sanitize-filename';
import archiver from 'archiver';
import HTMLtoDOCX from 'html-to-docx';
import dayjs from 'dayjs';
import { OUTPUT_DIR } from './config.js';
import { articleMatchesFilters } from './articleFilters.js';
import { ensureArticleHtml } from './articleLibrary.js';
import { buildArticleDocumentHtml, extractArticle } from './contentExtractor.js';

function makeRunDir(label = 'export') {
  const safeLabel = sanitize(label).slice(0, 60) || 'export';
  return path.join(OUTPUT_DIR, `${dayjs().format('YYYYMMDD-HHmmss')}-${safeLabel}`);
}

async function writeZip(sourceDir, zipPath) {
  await new Promise((resolve, reject) => {
    const output = fs.createWriteStream(zipPath);
    const archive = archiver('zip', { zlib: { level: 9 } });
    output.on('close', resolve);
    archive.on('error', reject);
    archive.pipe(output);
    archive.directory(sourceDir, false);
    archive.finalize();
  });
}

export async function exportArticles(articles, options = {}) {
  const selected = articles.filter((article) => articleMatchesFilters(article, options.filters));
  if (!selected.length) {
    const error = new Error('没有符合条件的文章。');
    error.status = 400;
    throw error;
  }

  const format = options.format || 'html';
  const runDir = makeRunDir(options.accountName || selected[0]?.accountName || 'export');
  const rawDir = path.join(runDir, 'raw-html');
  await fs.ensureDir(rawDir);

  const extracted = [];
  for (const article of selected) {
    const htmlResult = await ensureArticleHtml(options.account || article.fakeid || options.accountName || 'unknown', article, {
      force: Boolean(options.forceDownload),
      delayMs: options.downloadDelayMs
    });
    const rawHtml = htmlResult.html;
    const content = extractArticle(rawHtml, options.extract || {});
    const filenameBase = sanitize(`${article.publishTimeText?.slice(0, 10) || 'unknown'}-${article.title}`).slice(0, 120) || article.id;
    const rawPath = path.join(rawDir, `${filenameBase}.html`);
    await fs.writeFile(rawPath, rawHtml, 'utf8');
    extracted.push({
      meta: article,
      rawPath,
      cachePath: htmlResult.htmlPath,
      htmlSource: htmlResult.source,
      content
    });
  }

  const documentHtml = buildArticleDocumentHtml(extracted, {
    title: `${options.accountName || '微信公众号'}文章整理`
  });
  const files = [];

  if (format === 'html') {
    const htmlPath = path.join(runDir, 'articles.html');
    await fs.writeFile(htmlPath, documentHtml, 'utf8');
    files.push(htmlPath);
  } else if (format === 'markdown') {
    const markdown = extracted
      .map((article) => {
        const meta = article.meta;
        return `# ${meta.title}\n\n${meta.accountName || ''} ${meta.publishTimeText || ''}\n\n${meta.url || ''}\n\n${article.content.markdown || article.content.selectedText || ''}\n`;
      })
      .join('\n---\n\n');
    const markdownPath = path.join(runDir, 'articles.md');
    await fs.writeFile(markdownPath, markdown, 'utf8');
    files.push(markdownPath);
  } else if (format === 'docx') {
    const buffer = await HTMLtoDOCX(documentHtml, null, {
      table: { row: { cantSplit: true } },
      footer: true,
      pageNumber: true
    });
    const docxPath = path.join(runDir, 'articles.docx');
    await fs.writeFile(docxPath, buffer);
    files.push(docxPath);
  } else {
    const error = new Error(`不支持的导出格式：${format}`);
    error.status = 400;
    throw error;
  }

  const manifestPath = path.join(runDir, 'manifest.json');
  await fs.writeJson(
    manifestPath,
    {
      createdAt: new Date().toISOString(),
      format,
      count: extracted.length,
      filters: options.filters || {},
      extract: options.extract || {},
      articles: extracted.map((article) => ({
        ...article.meta,
        matchedPartOnly: article.content.matchedPartOnly,
        rawPath: article.rawPath,
        cachePath: article.cachePath,
        htmlSource: article.htmlSource
      }))
    },
    { spaces: 2 }
  );
  files.push(manifestPath);

  const zipPath = `${runDir}.zip`;
  await writeZip(runDir, zipPath);

  return {
    count: extracted.length,
    directory: runDir,
    files,
    zipPath
  };
}

export { articleMatchesFilters };
