// src/functions/googleBooks.js
const axios = require('axios');

const GOOGLE_BOOKS_URL = 'https://www.googleapis.com/books/v1/volumes';

// The API works without a key (shared, lower quota). A free key from
// Google Cloud raises the limit to 1,000 searches a day.
function getApiKey() {
  return process.env.GOOGLE_BOOKS_API_KEY?.trim() || null;
}

function truncate(text, max = 500) {
  if (!text) return null;
  if (text.length <= max) return text;
  return `${text.slice(0, max - 3)}...`;
}

// Google descriptions sometimes contain HTML like <p> and <b>.
function cleanDescription(html) {
  if (!html) return null;

  const text = html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>\s*/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, '’')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return truncate(text);
}

function getCoverUrl(imageLinks) {
  const url = imageLinks?.thumbnail || imageLinks?.smallThumbnail;
  if (!url) return null;

  return url.replace(/^http:/, 'https:').replace(/&edge=curl/, '');
}

function getIsbn(identifiers = []) {
  const isbn13 = identifiers.find(id => id.type === 'ISBN_13');
  const isbn10 = identifiers.find(id => id.type === 'ISBN_10');
  return (isbn13 || isbn10)?.identifier || null;
}

function buildGoodreadsSearchLink(title, authors = []) {
  const authorText = authors.length ? ` ${authors[0]}` : '';
  const query = `${title}${authorText}`.trim();
  return `https://www.goodreads.com/search?q=${encodeURIComponent(query)}`;
}

// Same shape as the Open Library results in bookData.js.
function normalizeGoogleVolume(volume) {
  const info = volume.volumeInfo || {};
  const title = info.title || 'Unknown Title';
  const authors = Array.isArray(info.authors) && info.authors.length ? info.authors : ['Unknown Author'];
  const year = info.publishedDate?.match(/^\d{4}/)?.[0];

  return {
    openLibraryKey: null,
    googleBooksId: volume.id || null,
    title,
    subtitle: info.subtitle || null,
    authors,
    publishedYear: year || 'Unknown',
    publisher: info.publisher || 'Unknown',
    language: info.language || 'Unknown',
    isbn: getIsbn(info.industryIdentifiers),
    totalPages: Number.isFinite(info.pageCount) && info.pageCount > 0 ? info.pageCount : null,
    coverUrl: getCoverUrl(info.imageLinks),
    openLibraryLink: null,
    googleBooksLink: info.infoLink?.replace(/^http:/, 'https:') || null,
    goodreadsLink: buildGoodreadsSearchLink(title, authors),
    ratingsAverage: typeof info.averageRating === 'number' ? info.averageRating : null,
    ratingsCount: typeof info.ratingsCount === 'number' ? info.ratingsCount : null,
    subject: Array.isArray(info.categories) ? info.categories.slice(0, 5) : [],
    description: cleanDescription(info.description),
  };
}

// After Google says "too many requests", skip it for a while instead of
// slowing down every book search with a request that will fail.
const RATE_LIMIT_PAUSE_MS = 15 * 60 * 1000;
let pausedUntil = 0;

async function searchGoogleBooks(query, limit = 5, { timeout = 10000 } = {}) {
  if (!query || !query.trim()) return [];
  if (Date.now() < pausedUntil) return [];

  const params = {
    q: query,
    maxResults: Math.min(Math.max(limit, 1), 40),
    printType: 'books',
  };

  const key = getApiKey();
  if (key) params.key = key;

  try {
    const response = await axios.get(GOOGLE_BOOKS_URL, { params, timeout });
    return (response.data?.items || []).map(normalizeGoogleVolume);
  } catch (error) {
    if (error.response?.status === 429) {
      pausedUntil = Date.now() + RATE_LIMIT_PAUSE_MS;
      console.warn('Google Books rate limit reached, pausing Google lookups for 15 minutes.');
      return [];
    }
    throw error;
  }
}

module.exports = {
  searchGoogleBooks,
  normalizeGoogleVolume,
  cleanDescription,
};
