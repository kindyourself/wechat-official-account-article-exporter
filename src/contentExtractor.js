import * as cheerio from 'cheerio';
import TurndownService from 'turndown';

const turndown = new TurndownService({
  headingStyle: 'atx',
  codeBlockStyle: 'fenced',
  bulletListMarker: '-'
});

function cleanText(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

function absolutizeUrl(url) {
  if (!url) return '';
  if (url.startsWith('//')) return `https:${url}`;
  return url;
}

function sanitizeWechatHtml($) {
  $('script, style, iframe, svg, canvas, mp-common-profile, .js_pc_qr_code, #js_pc_qr_code').remove();
  $('[style]').each((_, element) => {
    const style = $(element).attr('style') || '';
    const cleaned = style
      .split(';')
      .map((item) => item.trim())
      .filter((item) => item && !/^visibility\s*:/i.test(item))
      .join('; ');
    if (cleaned) $(element).attr('style', cleaned);
    else $(element).removeAttr('style');
  });
  $('img').each((_, element) => {
    const $img = $(element);
    const src =
      $img.attr('data-src') ||
      $img.attr('data-backsrc') ||
      $img.attr('data-original') ||
      $img.attr('src') ||
      '';
    if (src) $img.attr('src', absolutizeUrl(src));
    $img.removeAttr('data-src data-backsrc data-original');
  });
}

function extractBySelectors($, selectors) {
  const htmlParts = [];
  const textParts = [];

  selectors
    .map((selector) => selector.trim())
    .filter(Boolean)
    .forEach((selector) => {
      $(selector).each((_, element) => {
        htmlParts.push($.html(element));
        textParts.push(cleanText($(element).text()));
      });
    });

  return {
    html: htmlParts.join('\n'),
    text: textParts.filter(Boolean).join('\n')
  };
}

function extractKeywordParagraphs($, keywords) {
  const terms = keywords.map((item) => item.trim()).filter(Boolean);
  if (!terms.length) return { html: '', text: '' };

  const htmlParts = [];
  const textParts = [];
  $('#js_content p, #js_content section, #js_content li, #js_content blockquote').each((_, element) => {
    const text = cleanText($(element).text());
    if (!text) return;
    if (terms.some((term) => text.includes(term))) {
      htmlParts.push($.html(element));
      textParts.push(text);
    }
  });

  return {
    html: htmlParts.join('\n'),
    text: textParts.join('\n')
  };
}

function collectContentBlocks($) {
  const blocks = [];
  $('#js_content')
    .find('p, section, li, blockquote, table')
    .each((_, element) => {
      const text = cleanText($(element).text());
      if (!text) return;
      blocks.push({
        text,
        html: $.html(element)
      });
    });
  return blocks;
}

function classifyQuestionAnswer(text) {
  if (/答案|参考答案|解析|答[:：]|答案[:：]|key/i.test(text)) return 'answer';
  if (/题目|练习|试题|测试|填空|选择|判断|问答|阅读|写作|计算|看图|组词|造句|默写|第\s*\d+\s*题|^\s*\d+[\.、．]/.test(text)) {
    return 'question';
  }
  return 'context';
}

function containsOtherGrade(text, targetGrade) {
  const gradeMatches = text.match(/[一二三四五六七八九0-9１２３４５６７８９]+年级/g) || [];
  return gradeMatches.some((grade) => grade !== targetGrade);
}

function extractGradeQuestionAnswers($, options = {}) {
  const grade = String(options.grade || '二年级').trim();
  const answerAliases = String(options.answerKeywords || '答案,参考答案,解析')
    .split(/\n|,|，/)
    .map((item) => item.trim())
    .filter(Boolean);
  const questionAliases = String(options.questionKeywords || '题目,练习,试题,测试')
    .split(/\n|,|，/)
    .map((item) => item.trim())
    .filter(Boolean);
  const terms = [grade, ...questionAliases, ...answerAliases].filter(Boolean);
  const blocks = collectContentBlocks($);
  const selected = [];
  let inGradeSection = false;
  let currentType = 'question';

  blocks.forEach((block) => {
    const containsGrade = grade && block.text.includes(grade);
    const otherGrade = grade && containsOtherGrade(block.text, grade);
    const containsQuestion = questionAliases.some((term) => block.text.includes(term));
    const containsAnswer = answerAliases.some((term) => block.text.includes(term));
    const classified = classifyQuestionAnswer(block.text);

    if (otherGrade && !containsGrade) {
      inGradeSection = false;
      currentType = 'question';
      return;
    }

    if (containsGrade) {
      inGradeSection = true;
    }
    if (containsAnswer || classified === 'answer') {
      currentType = 'answer';
    } else if (containsQuestion || classified === 'question') {
      currentType = 'question';
    }

    const directMatch = terms.some((term) => block.text.includes(term));
    if (inGradeSection || directMatch) {
      selected.push({
        ...block,
        type: containsAnswer || classified === 'answer' ? 'answer' : currentType
      });
    }
  });

  const questions = selected.filter((item) => item.type !== 'answer');
  const answers = selected.filter((item) => item.type === 'answer');
  const html = `
    <section class="qa-group">
      <h2>${escapeHtml(grade)}题目</h2>
      ${questions.length ? questions.map((item) => item.html).join('\n') : '<p>未提取到题目。</p>'}
      <h2>${escapeHtml(grade)}答案</h2>
      ${answers.length ? answers.map((item) => item.html).join('\n') : '<p>未提取到答案。</p>'}
    </section>
  `;

  return {
    html,
    text: [
      `${grade}题目`,
      ...questions.map((item) => item.text),
      `${grade}答案`,
      ...answers.map((item) => item.text)
    ].join('\n'),
    matched: selected.length > 0
  };
}

export function extractArticle(html, options = {}) {
  const $ = cheerio.load(html, { decodeEntities: false });
  sanitizeWechatHtml($);

  const title =
    cleanText($('#activity-name').text()) ||
    cleanText($('meta[property="og:title"]').attr('content')) ||
    cleanText($('title').text());
  const author = cleanText($('#js_name').text()) || cleanText($('.rich_media_meta_nickname').text());
  const publishTime = cleanText($('#publish_time').text());
  const account = cleanText($('#js_name').text());
  const sourceUrl = $('meta[property="og:url"]').attr('content') || '';
  const contentNode = $('#js_content').first();
  const fullHtml = contentNode.length ? contentNode.html() || '' : $('body').html() || '';
  const fullText = cleanText(contentNode.length ? contentNode.text() : $('body').text());

  const selectorList = String(options.selectors || '')
    .split('\n')
    .flatMap((line) => line.split(','))
    .map((item) => item.trim())
    .filter(Boolean);
  const keywords = String(options.contentKeywords || '')
    .split(/\n|,|，/)
    .map((item) => item.trim())
    .filter(Boolean);

  let partial = { html: '', text: '', matched: false };
  if (options.mode === 'gradeQa') {
    partial = extractGradeQuestionAnswers($, options);
  } else if (selectorList.length) {
    partial = extractBySelectors($, selectorList);
  } else if (keywords.length) {
    partial = extractKeywordParagraphs($, keywords);
  }

  const selectedHtml = partial.html || fullHtml;
  const selectedText = partial.text || fullText;

  return {
    title,
    author,
    publishTime,
    account,
    sourceUrl,
    fullHtml,
    fullText,
    selectedHtml,
    selectedText,
    markdown: turndown.turndown(selectedHtml || ''),
    matchedPartOnly: Boolean(partial.matched || partial.html || partial.text)
  };
}

export function buildArticleDocumentHtml(articles, options = {}) {
  const body = articles
    .map((article, index) => {
      const title = article.meta?.title || article.content.title || `文章 ${index + 1}`;
      const account = article.meta?.accountName || article.content.account || '';
      const publishTime = article.meta?.publishTimeText || article.content.publishTime || '';
      const sourceUrl = article.meta?.url || article.content.sourceUrl || '';
      const content = article.content.selectedHtml || `<p>${article.content.selectedText}</p>`;
      return `
        <article class="article">
          <h1>${escapeHtml(title)}</h1>
          <div class="meta">
            ${escapeHtml(account)}
            ${publishTime ? ` · ${escapeHtml(publishTime)}` : ''}
            ${sourceUrl ? ` · <a href="${escapeAttribute(sourceUrl)}">原文链接</a>` : ''}
          </div>
          <section class="content">${content}</section>
        </article>
      `;
    })
    .join('\n');

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <title>${escapeHtml(options.title || '微信公众号文章整理')}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #1f2328; line-height: 1.7; margin: 0; padding: 32px; background: #fff; }
    .article { max-width: 820px; margin: 0 auto 56px; padding-bottom: 40px; border-bottom: 1px solid #d8dee4; }
    h1 { font-size: 24px; line-height: 1.35; margin: 0 0 12px; }
    .meta { color: #57606a; font-size: 13px; margin-bottom: 24px; }
    img { max-width: 100%; height: auto; }
    table { border-collapse: collapse; max-width: 100%; }
    td, th { border: 1px solid #d8dee4; padding: 6px 8px; }
    blockquote { border-left: 4px solid #d8dee4; margin-left: 0; padding-left: 16px; color: #57606a; }
    .qa-group h2 { font-size: 18px; margin: 28px 0 12px; padding-bottom: 6px; border-bottom: 1px solid #d8dee4; }
  </style>
</head>
<body>${body}</body>
</html>`;
}

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeAttribute(value) {
  return escapeHtml(value).replace(/`/g, '&#96;');
}
