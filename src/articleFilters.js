import dayjs from 'dayjs';

function normalizeDate(value) {
  if (!value) return null;
  const parsed = dayjs(value);
  return parsed.isValid() ? parsed : null;
}

export function articleMatchesFilters(article, filters = {}) {
  const titleKeyword = String(filters.titleKeyword || '').trim();
  if (titleKeyword && !String(article.title || '').includes(titleKeyword)) return false;

  if (filters.originalOnly && !article.isOriginal) return false;

  const tagKeyword = String(filters.tagKeyword || '').trim();
  if (tagKeyword && !String(article.tag || '').includes(tagKeyword)) return false;

  const start = normalizeDate(filters.startDate);
  const end = normalizeDate(filters.endDate);
  if ((start || end) && article.publishAt) {
    const published = dayjs.unix(Number(article.publishAt));
    if (start && published.isBefore(start.startOf('day'))) return false;
    if (end && published.isAfter(end.endOf('day'))) return false;
  }

  return true;
}
