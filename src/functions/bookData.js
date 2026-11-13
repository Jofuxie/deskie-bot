// src/functions/bookData.js
const axios = require('axios');
const { searchGoogleBooks } = require('./googleBooks');

function truncate(text, max = 500) {
  if (!text) return 'No description available.';
  if (text.length <= max) return text;
  return `${text.slice(0, max - 3)}...`;
}

function buildOpenLibraryWorkUrl(workKey) {
  if (!workKey) return null;
  return `https://openlibrary.org${workKey}`;
}

function buildOpenLibraryCoverUrl({ coverId, isbn }) {
  if (coverId) {
    return `https://covers.openlibrary.org/b/id/${coverId}-L.jpg`;
  }

  if (isbn) {
    return `https://covers.openlibrary.org/b/isbn/${isbn}-L.jpg`;
  }

  return null;
}

function buildGoodreadsSearchLink(title, authors = []) {
  const authorText = authors.length ? ` ${authors[0]}` : '';
  const query = `${title}${authorText}`.trim();
  return `https://www.goodreads.com/search?q=${encodeURIComponent(query)}`;
}

function getPageCountFromEditions(doc) {
  if (!doc || !doc.editions || !Array.isArray(doc.editions.docs)) {
    return null;
  }

  for (const edition of doc.editions.docs) {
    if (Number.isFinite(edition.number_of_pages_median)) {
      return edition.number_of_pages_median;
    }

    if (Number.isFinite(edition.number_of_pages)) {
      return edition.number_of_pages;
    }
  }

  return null;
}

function normalizeOpenLibraryDoc(doc) {
  const title = doc.title || 'Unknown Title';
  const authors = Array.isArray(doc.author_name) && doc.author_name.length
    ? doc.author_name
    : ['Unknown Author'];

  const isbn = Array.isArray(doc.isbn) && doc.isbn.length
    ? doc.isbn[0]
    : null;

  const coverId = doc.cover_i || null;
  const openLibraryLink = buildOpenLibraryWorkUrl(doc.key);
  const coverUrl = buildOpenLibraryCoverUrl({ coverId, isbn });
  const totalPages = Number.isFinite(doc.number_of_pages_median)
    ? doc.number_of_pages_median
    : getPageCountFromEditions(doc);

  return {
    openLibraryKey: doc.key || null,
    title,
    subtitle: doc.subtitle || null,
    authors,
    publishedYear: doc.first_publish_year ? String(doc.first_publish_year) : 'Unknown',
    publisher: Array.isArray(doc.publisher) && doc.publisher.length
      ? doc.publisher[0]
      : 'Unknown',
    language: Array.isArray(doc.language) && doc.language.length
      ? doc.language.join(', ')
      : 'Unknown',
    isbn,
    totalPages,
    coverUrl,
    // Covers looked up by ISBN alone are often blank, so Google's cover wins over those.
    hasCoverId: Boolean(coverId),
    openLibraryLink,
    googleBooksLink: null,
    goodreadsLink: buildGoodreadsSearchLink(title, authors),
    editionCount: doc.edition_count || 0,
    ratingsAverage: typeof doc.ratings_average === 'number' ? doc.ratings_average : null,
    ratingsCount: typeof doc.ratings_count === 'number' ? doc.ratings_count : null,
    wantToReadCount: typeof doc.want_to_read_count === 'number' ? doc.want_to_read_count : null,
    alreadyReadCount: typeof doc.already_read_count === 'number' ? doc.already_read_count : null,
    currentlyReadingCount: typeof doc.currently_reading_count === 'number' ? doc.currently_reading_count : null,
    subject: Array.isArray(doc.subject) && doc.subject.length
      ? doc.subject.slice(0, 5)
      : [],
    description: truncate(
      Array.isArray(doc.subject) && doc.subject.length
        ? `Subjects: ${doc.subject.slice(0, 8).join(', ')}`
        : 'No description available.'
    ),
  };
}

// Pass a string for a general search, or { title, author } for a targeted one.
async function searchBooks(query, limit = 5, { timeout = 15000 } = {}) {
  const searchParams = typeof query === 'string'
    ? { q: query }
    : { title: query.title, ...(query.author ? { author: query.author } : {}) };

  const response = await axios.get('https://openlibrary.org/search.json', {
    params: {
      ...searchParams,
      limit,
      fields: [
        'key',
        'title',
        'subtitle',
        'author_name',
        'first_publish_year',
        'publisher',
        'language',
        'isbn',
        'cover_i',
        'edition_count',
        'ratings_average',
        'ratings_count',
        'want_to_read_count',
        'already_read_count',
        'currently_reading_count',
        'subject',
        'number_of_pages_median',
        'editions',
      ].join(','),
    },
    timeout,
  });

  const docs = response.data?.docs || [];
  return docs.map(normalizeOpenLibraryDoc);
}

function simplify(text = '') {
  return String(text)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Checks that the Google result is the same book Open Library found,
// so we never mix one book's details into another.
function isSameBook(openLibraryBook, googleBook) {
  const a = simplify(openLibraryBook.title);
  const b = simplify(googleBook.title);
  if (!a || !b) return false;

  const titlesMatch = a === b || a.startsWith(b) || b.startsWith(a);
  if (!titlesMatch) return false;

  // Compare by surname, checked against every part of the other names,
  // since some records write authors as "YANG. SHUANG-ZI".
  const olAuthor = simplify(openLibraryBook.authors?.[0] || '').split(' ').pop();
  const googleNameParts = (googleBook.authors || []).flatMap(name => simplify(name).split(' '));
  const knownAuthors = olAuthor && olAuthor !== 'author'
    && googleNameParts.some(part => part && part !== 'unknown' && part !== 'author');

  return !knownAuthors || googleNameParts.includes(olAuthor);
}

// Fills the gaps in an Open Library result with Google Books details.
function mergeBookDetails(openLibraryBook, googleBook) {
  if (!googleBook || !isSameBook(openLibraryBook, googleBook)) return openLibraryBook;

  const merged = { ...openLibraryBook, googleBooksLink: googleBook.googleBooksLink };

  // Open Library's search only gives a list of subjects, not a real summary.
  if (googleBook.description) merged.description = googleBook.description;
  if (!Number.isFinite(merged.totalPages) && googleBook.totalPages) merged.totalPages = googleBook.totalPages;
  if ((!merged.coverUrl || !merged.hasCoverId) && googleBook.coverUrl) merged.coverUrl = googleBook.coverUrl;
  if ((!merged.publisher || merged.publisher === 'Unknown') && googleBook.publisher !== 'Unknown') merged.publisher = googleBook.publisher;
  if (!merged.isbn && googleBook.isbn) merged.isbn = googleBook.isbn;
  if (!merged.subject?.length && googleBook.subject?.length) merged.subject = googleBook.subject;

  return merged;
}

const hasPages = book => Number.isFinite(book?.totalPages) && book.totalPages > 0;
const isEnglish = book => ['en', 'eng', 'Unknown'].some(code => String(book.language || 'Unknown').includes(code));

// Many editions have no page count, so look across other editions of the
// same book (Open Library first, then English Google editions, then any).
async function findPageCount(book, { timeout = 8000 } = {}) {
  const title = book?.title;
  if (!title || title === 'Unknown Title') return null;

  const author = book.authors?.[0] && book.authors[0] !== 'Unknown Author' ? book.authors[0] : null;
  const lastName = author ? author.split(/\s+/).pop() : null;
  const googleQuery = `intitle:"${title}"${lastName ? ` inauthor:"${lastName}"` : ''}`;

  const [openLibrary, google] = await Promise.allSettled([
    searchBooks({ title, author }, 5, { timeout }),
    searchGoogleBooks(googleQuery, 15, { timeout }),
  ]);

  const sameEditions = results => (results.status === 'fulfilled' ? results.value : [])
    .filter(candidate => hasPages(candidate) && isSameBook(book, candidate));

  const googleEditions = sameEditions(google);
  const pick = sameEditions(openLibrary)[0]
    || googleEditions.find(isEnglish)
    || googleEditions[0];

  return pick ? pick.totalPages : null;
}

// Searches Open Library and Google Books together. Open Library leads;
// Google Books fills in missing details, or stands in when Open Library
// finds nothing or is down.
async function getBestBookMatch(query) {
  const [openLibrary, google] = await Promise.allSettled([
    searchBooks(query, 1),
    searchGoogleBooks(query, 5),
  ]);

  const openLibraryBook = openLibrary.status === 'fulfilled' ? openLibrary.value[0] || null : null;
  const googleBooks = google.status === 'fulfilled' ? google.value : [];

  if (google.status === 'rejected') {
    console.error('Google Books search failed:', google.reason?.message || google.reason);
  }

  let book = null;

  if (openLibraryBook) {
    const sameBook = googleBooks.find(candidate => isSameBook(openLibraryBook, candidate));
    book = mergeBookDetails(openLibraryBook, sameBook);
  } else if (googleBooks.length) {
    // Prefer an English edition when Google is the only source.
    const googleBook = googleBooks.find(isEnglish) || googleBooks[0];

    // Open Library may still have it under the exact title (a general search
    // can miss it), with a cleaner title, author and cover.
    const retry = await searchBooks({ title: googleBook.title }, 3, { timeout: 8000 }).catch(() => []);
    const openLibraryMatch = retry.find(candidate => isSameBook(candidate, googleBook));

    book = openLibraryMatch ? mergeBookDetails(openLibraryMatch, googleBook) : googleBook;
  } else if (openLibrary.status === 'rejected') {
    // Both failed: surface the Open Library error like before.
    throw openLibrary.reason;
  }

  if (book && !hasPages(book)) {
    const pages = await findPageCount(book).catch(() => null);
    if (pages) book = { ...book, totalPages: pages };
  }

  return book;
}

function toAutocompleteChoices(results) {
  return results.map(book => {
    const author = book.authors?.[0] || 'Unknown Author';
    const year =
      book.publishedYear && book.publishedYear !== 'Unknown' ? ` (${book.publishedYear})` : '';

    return {
      name: `${book.title} — ${author}${year}`.slice(0, 100),
      value: `${book.title} ${author}`.trim().slice(0, 100),
    };
  });
}

async function searchBooksForAutocomplete(query) {
  if (!query || !query.trim()) return [];

  let results = [];

  try {
    results = await searchBooks(query, 6);
  } catch (error) {
    console.error('Autocomplete book search failed:', error.message || error);
  }

  if (results.length) return toAutocompleteChoices(results);

  // Discord only waits 3 seconds for suggestions, so keep the backup search short.
  try {
    return toAutocompleteChoices(await searchGoogleBooks(query, 6, { timeout: 2000 }));
  } catch (error) {
    console.error('Autocomplete Google Books search failed:', error.message || error);
    return [];
  }
}

module.exports = {
  searchBooks,
  getBestBookMatch,
  findPageCount,
  searchBooksForAutocomplete,
  isSameBook,
  mergeBookDetails,
};