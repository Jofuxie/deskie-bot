// src/functions/readingProgress.js
// Progress is tracked by page, or by percentage for e-reader users. When
// progressPercent is set, it's the reader's real progress and currentPage is
// only an estimate worked out from the page count.

function usesPercent(entry) {
  return Number.isFinite(entry?.progressPercent);
}

function getReadingPercent(entry) {
  if (usesPercent(entry)) return entry.progressPercent;

  const currentPage = Number(entry?.currentPage) || 0;
  const totalPages = Number(entry?.totalPages) || 0;
  if (!totalPages || currentPage <= 0) return 0;

  return Math.min(100, Math.round((currentPage / totalPages) * 100));
}

// Below 100%, the estimate stays short of the last page, so rounding never
// makes a short book look finished.
function estimatePage(percent, totalPages) {
  if (percent >= 100) return totalPages;
  return Math.min(totalPages - 1, Math.round((percent / 100) * totalPages));
}

function isReadingComplete(entry) {
  if (usesPercent(entry)) return entry.progressPercent >= 100;
  return Boolean(entry?.totalPages && entry.currentPage >= entry.totalPages);
}

module.exports = {
  usesPercent,
  getReadingPercent,
  estimatePage,
  isReadingComplete,
};
