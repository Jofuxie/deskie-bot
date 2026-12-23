const { getTbrCollection, getReadingProgressLogCollection } = require('./mongo');
const { usesPercent, estimatePage } = require('./readingProgress');

// Pages-read records only need to cover the current year's stats, so each one
// expires after ~13 months (MongoDB deletes it automatically via a TTL index).
const PROGRESS_LOG_KEEP_DAYS = 400;

// Records pages read since the last update, for "pages turned" stats.
// Never blocks the reading flow: a logging failure is only printed.
async function logPagesRead({ guildId, userId, entryId, fromPage, toPage }) {
  const pages = (Number(toPage) || 0) - (Number(fromPage) || 0);
  if (pages <= 0) return;

  try {
    const collection = await getReadingProgressLogCollection();
    const at = new Date();

    await collection.insertOne({
      guildId,
      userId,
      entryId,
      pages,
      at,
      expireAt: new Date(at.getTime() + PROGRESS_LOG_KEEP_DAYS * 24 * 60 * 60 * 1000),
    });
  } catch (error) {
    console.error('Failed to log pages read:', error);
  }
}

function makeEntryId() {
  return `tbr_${Date.now()}_${Math.floor(Math.random() * 100000)}`;
}

function normalizeText(text = '') {
  return String(text).trim().toLowerCase();
}

function pickBookFields(book = {}) {
  return {
    title: book.title || 'Unknown Title',
    authors: Array.isArray(book.authors) && book.authors.length
      ? book.authors
      : ['Unknown Author'],
    publishedYear: book.publishedYear || null,
    publisher: book.publisher || null,
    description: book.description || null,
    coverUrl: book.coverUrl || null,
    openLibraryLink: book.openLibraryLink || null,
    googleBooksLink: book.googleBooksLink || null,
    goodreadsLink: book.goodreadsLink || null,
    totalPages: Number.isFinite(book.totalPages) ? book.totalPages : null,
  };
}

function getStateLabel(state) {
  if (state === 'reading') return 'current reads';
  if (state === 'finished') return 'finished books';
  return 'TBR';
}

function parseFinishedDate(dateInput) {
  if (!dateInput) {
    return {
      ok: true,
      iso: new Date().toISOString(),
    };
  }

  const trimmed = String(dateInput).trim();

  if (!/^\d{2}-\d{2}-\d{4}$/.test(trimmed)) {
    return {
      ok: false,
      reason: 'invalid_format',
    };
  }

  const [month, day, year] = trimmed.split('-').map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));

  if (Number.isNaN(parsed.getTime())) {
    return {
      ok: false,
      reason: 'invalid_date',
    };
  }

  const utcYear = parsed.getUTCFullYear();
  const utcMonth = parsed.getUTCMonth() + 1;
  const utcDay = parsed.getUTCDate();

  if (utcYear !== year || utcMonth !== month || utcDay !== day) {
    return {
      ok: false,
      reason: 'invalid_date',
    };
  }

  return {
    ok: true,
    iso: parsed.toISOString(),
  };
}

function isValidRating(value) {
  const numericRating = Number(value);
  return Number.isFinite(numericRating)
    && numericRating >= 0.5
    && numericRating <= 5
    && numericRating % 0.5 === 0;
}

async function getUserEntryById(guildId, userId, entryId) {
  const collection = await getTbrCollection();
  return collection.findOne({ guildId, userId, id: entryId });
}

async function findExistingExactEntry(guildId, userId, title, { excludeId = null } = {}) {
  const collection = await getTbrCollection();
  const entries = await collection.find({ guildId, userId }).toArray();
  const normalizedTitle = normalizeText(title);

  const exactMatches = entries.filter((entry) => {
    if (excludeId && entry.id === excludeId) return false;
    return normalizeText(entry.book?.title) === normalizedTitle;
  });

  if (!exactMatches.length) return null;

  const priority = { reading: 0, tbr: 1, finished: 2 };
  exactMatches.sort((a, b) => {
    const aPriority = priority[a.state] ?? 99;
    const bPriority = priority[b.state] ?? 99;
    return aPriority - bPriority;
  });

  return exactMatches[0];
}

async function addTbrEntry({ guildId, userId, username, visibility, book }) {
  const existing = await findExistingExactEntry(guildId, userId, book.title);

  if (existing) {
    return {
      status: 'already_exists',
      existingState: existing.state,
      stateLabel: getStateLabel(existing.state),
      entry: existing,
    };
  }

  const collection = await getTbrCollection();
  const cleanedBook = pickBookFields(book);

  const entry = {
    id: makeEntryId(),
    guildId,
    userId,
    username,
    visibility,
    state: 'tbr',
    addedAt: new Date().toISOString(),
    startedAt: null,
    finishedAt: null,
    currentPage: null,
    totalPages: cleanedBook.totalPages,
    rating: null,
    reviewText: null,
    book: cleanedBook,
  };

  await collection.insertOne(entry);

  return {
    status: 'added',
    entry,
  };
}

async function getUserEntries(
  guildId,
  userId,
  {
    includePrivate = false,
    state = null,
  } = {}
) {
  const collection = await getTbrCollection();

  const query = includePrivate
    ? { guildId, userId }
    : { guildId, userId, visibility: 'public' };

  if (state) {
    query.state = state;
  }

  return collection.find(query).sort({ addedAt: 1 }).toArray();
}

async function getPublicGuildEntries(guildId, { state = 'tbr' } = {}) {
  const collection = await getTbrCollection();

  const query = { guildId, visibility: 'public' };
  if (state) {
    query.state = state;
  }

  return collection.find(query).toArray();
}

async function removeUserEntry(guildId, userId, entryId) {
  const collection = await getTbrCollection();

  const result = await collection.deleteOne({
    guildId,
    userId,
    id: entryId,
    state: 'tbr',
  });

  return result.deletedCount > 0;
}

async function findUserEntriesByTitle(
  guildId,
  userId,
  query,
  { state = null, includePrivate = true } = {}
) {
  const entries = await getUserEntries(guildId, userId, {
    includePrivate,
    state,
  });

  const normalizedQuery = normalizeText(query);
  if (!normalizedQuery) return [];

  const exactMatches = entries.filter((entry) => {
    const title = normalizeText(entry.book?.title);
    return title === normalizedQuery;
  });

  if (exactMatches.length) return exactMatches;

  return entries.filter((entry) => {
    const title = normalizeText(entry.book?.title);
    return title.includes(normalizedQuery);
  });
}

async function removeUserEntryByTitle(guildId, userId, query) {
  const matches = await findUserEntriesByTitle(guildId, userId, query, {
    state: 'tbr',
    includePrivate: true,
  });

  if (!matches.length) {
    return { status: 'not_found' };
  }

  if (matches.length > 1) {
    return {
      status: 'multiple_matches',
      matches,
    };
  }

  const target = matches[0];
  const removed = await removeUserEntry(guildId, userId, target.id);

  if (!removed) {
    return { status: 'not_found' };
  }

  return {
    status: 'removed',
    entry: target,
  };
}

async function getRandomPublicEntry(guildId) {
  const publicEntries = await getPublicGuildEntries(guildId, { state: 'tbr' });
  if (!publicEntries.length) return null;

  const randomIndex = Math.floor(Math.random() * publicEntries.length);
  return publicEntries[randomIndex];
}

async function countUserReadingEntries(guildId, userId) {
  const collection = await getTbrCollection();
  return collection.countDocuments({
    guildId,
    userId,
    state: 'reading',
  });
}

async function startReadingEntry(guildId, userId, query) {
  const matches = await findUserEntriesByTitle(guildId, userId, query, {
    state: 'tbr',
    includePrivate: true,
  });

  if (!matches.length) {
    return { status: 'not_found' };
  }

  if (matches.length > 1) {
    return {
      status: 'multiple_matches',
      matches,
    };
  }

  const target = matches[0];

  const duplicate = await findExistingExactEntry(
    guildId,
    userId,
    target.book?.title,
    { excludeId: target.id }
  );

  if (duplicate?.state === 'reading') {
    return {
      status: 'already_in_reading',
      entry: duplicate,
    };
  }

  if (duplicate?.state === 'finished') {
    return {
      status: 'already_finished',
      entry: duplicate,
    };
  }

  const readingCount = await countUserReadingEntries(guildId, userId);
  if (readingCount >= 3) {
    return { status: 'limit_reached' };
  }

  const collection = await getTbrCollection();
  const startedAt = new Date().toISOString();

  const result = await collection.findOneAndUpdate(
    {
      guildId,
      userId,
      id: target.id,
      state: 'tbr',
    },
    {
      $set: {
        state: 'reading',
        startedAt,
        currentPage: 0,
        progressPercent: null,
        totalPages: target.totalPages ?? target.book?.totalPages ?? null,
      },
    },
    { returnDocument: 'after' }
  );

  if (!result) {
    return { status: 'not_found' };
  }

  return {
    status: 'started',
    entry: result,
  };
}

async function getUserReadingEntries(guildId, userId, { includePrivate = true } = {}) {
  return getUserEntries(guildId, userId, {
    includePrivate,
    state: 'reading',
  });
}

// Works out where the reader is once a page count is known or changes.
// Percentage readers keep their percentage; their page estimate follows it.
function getPageForNewTotal(entry, totalPages) {
  if (entry.state === 'finished') return totalPages;
  if (entry.state === 'reading' && usesPercent(entry)) return estimatePage(entry.progressPercent, totalPages);
  return entry.currentPage ?? null;
}

async function saveTotalPages(entry, totalPages, extraFilter = {}) {
  const collection = await getTbrCollection();
  const currentPage = getPageForNewTotal(entry, totalPages);

  const result = await collection.findOneAndUpdate(
    { guildId: entry.guildId, userId: entry.userId, id: entry.id, state: entry.state, ...extraFilter },
    { $set: { totalPages, currentPage, 'book.totalPages': totalPages } },
    { returnDocument: 'after' }
  );

  // Pages read by percentage can only be counted once the page count is known.
  // Correcting a known count isn't new reading, so it isn't logged.
  if (result && entry.state === 'reading' && usesPercent(entry) && !entry.totalPages) {
    await logPagesRead({
      guildId: entry.guildId,
      userId: entry.userId,
      entryId: entry.id,
      fromPage: entry.currentPage,
      toPage: currentPage,
    });
  }

  return result;
}

// Saves a page count found after the book was added. Only fills it in when
// it's still missing, so it never overwrites a total someone set themselves.
async function fillMissingTotalPages(guildId, userId, entryId, totalPages) {
  if (!Number.isFinite(totalPages) || totalPages <= 0) return null;

  const entry = await getUserEntryById(guildId, userId, entryId);
  if (!entry || entry.totalPages) return null;

  return saveTotalPages(entry, totalPages, { totalPages: null });
}

// Lets a reader set the page count of their own copy, on any shelf.
async function setEntryTotalPages(guildId, userId, query, totalPages) {
  const matches = await findUserEntriesByTitle(guildId, userId, query, { includePrivate: true });

  if (!matches.length) {
    return { status: 'not_found' };
  }

  if (matches.length > 1) {
    return {
      status: 'multiple_matches',
      matches,
    };
  }

  const target = matches[0];

  if (target.state === 'reading' && !usesPercent(target) && (target.currentPage ?? 0) > totalPages) {
    return {
      status: 'below_current_page',
      entry: target,
    };
  }

  const result = await saveTotalPages(target, totalPages);

  if (!result) {
    return { status: 'not_found' };
  }

  return {
    status: 'updated',
    entry: result,
    previousTotal: target.totalPages ?? target.book?.totalPages ?? null,
  };
}

// Progress is either a page or a percentage. totalPages (optional) lets the
// reader set or correct the book's page count at the same time.
async function updateReadingProgress(guildId, userId, query, { page = null, percent = null, totalPages: newTotal = null }) {
  const matches = await findUserEntriesByTitle(guildId, userId, query, {
    state: 'reading',
    includePrivate: true,
  });

  if (!matches.length) {
    return { status: 'not_found' };
  }

  if (matches.length > 1) {
    return {
      status: 'multiple_matches',
      matches,
    };
  }

  const target = matches[0];
  const totalPages = newTotal ?? target.totalPages ?? target.book?.totalPages ?? null;
  const byPercent = percent !== null;
  let currentPage = page;

  if (byPercent) {
    // Without a page count, keep the last known page until one is found.
    currentPage = totalPages ? estimatePage(percent, totalPages) : target.currentPage ?? 0;
  } else if (totalPages && page > totalPages) {
    return {
      status: 'page_exceeds_total',
      totalPages,
    };
  }

  const collection = await getTbrCollection();

  const result = await collection.findOneAndUpdate(
    {
      guildId,
      userId,
      id: target.id,
      state: 'reading',
    },
    {
      $set: {
        currentPage,
        progressPercent: byPercent ? percent : null,
        totalPages,
        ...(totalPages ? { 'book.totalPages': totalPages } : {}),
      },
    },
    { returnDocument: 'after' }
  );

  if (!result) {
    return { status: 'not_found' };
  }

  await logPagesRead({
    guildId,
    userId,
    entryId: target.id,
    fromPage: target.currentPage,
    toPage: currentPage,
  });

  return {
    status: 'updated',
    entry: result,
  };
}

async function markReadingEntryFinishedNowById(guildId, userId, entryId) {
  const existing = await getUserEntryById(guildId, userId, entryId);

  if (!existing) {
    return { status: 'not_found' };
  }

  if (existing.state === 'finished') {
    return {
      status: 'already_finished',
      entry: existing,
    };
  }

  if (existing.state !== 'reading') {
    return { status: 'not_reading' };
  }

  const collection = await getTbrCollection();
  const finishedAt = new Date().toISOString();
  const totalPages = existing.totalPages ?? existing.book?.totalPages ?? null;

  const result = await collection.findOneAndUpdate(
    {
      guildId,
      userId,
      id: entryId,
      state: 'reading',
    },
    {
      $set: {
        state: 'finished',
        finishedAt,
        rating: null,
        reviewText: null,
        currentPage: totalPages ?? existing.currentPage ?? null,
        totalPages,
      },
    },
    { returnDocument: 'after' }
  );

  if (!result) {
    return { status: 'not_found' };
  }

  await logPagesRead({
    guildId,
    userId,
    entryId,
    fromPage: existing.currentPage,
    toPage: totalPages,
  });

  return {
    status: 'finished_now',
    entry: result,
  };
}

async function updateFinishedReviewById(guildId, userId, entryId, {
  rating,
  reviewText,
  finishedDateInput = null,
} = {}) {
  const existing = await getUserEntryById(guildId, userId, entryId);

  if (!existing || existing.state !== 'finished') {
    return { status: 'not_found' };
  }

  const update = {};

  if (rating !== undefined) {
    if (!isValidRating(rating)) {
      return { status: 'invalid_rating' };
    }
    update.rating = Number(rating);
  }

  if (reviewText !== undefined) {
    const cleanedReview = String(reviewText || '').trim();
    update.reviewText = cleanedReview || null;
  }

  if (finishedDateInput) {
    const parsedDate = parseFinishedDate(finishedDateInput);
    if (!parsedDate.ok) {
      return { status: 'invalid_finished_date' };
    }
    update.finishedAt = parsedDate.iso;
  }

  if (!Object.keys(update).length) {
    return {
      status: 'no_changes',
      entry: existing,
    };
  }

  const collection = await getTbrCollection();
  const result = await collection.findOneAndUpdate(
    {
      guildId,
      userId,
      id: entryId,
      state: 'finished',
    },
    {
      $set: update,
    },
    { returnDocument: 'after' }
  );

  if (!result) {
    return { status: 'not_found' };
  }

  return {
    status: 'updated',
    entry: result,
  };
}

async function updateFinishedReviewByTitle(guildId, userId, query, options = {}) {
  const matches = await findUserEntriesByTitle(guildId, userId, query, {
    state: 'finished',
    includePrivate: true,
  });

  if (!matches.length) {
    return { status: 'not_found' };
  }

  if (matches.length > 1) {
    return {
      status: 'multiple_matches',
      matches,
    };
  }

  return updateFinishedReviewById(guildId, userId, matches[0].id, options);
}

async function finalizeEntryToFinished(entry, rating, finishedDateInput = null, reviewText = null) {
  if (!isValidRating(rating)) {
    return { status: 'invalid_rating' };
  }

  const parsedDate = parseFinishedDate(finishedDateInput);
  if (!parsedDate.ok) {
    return { status: 'invalid_finished_date' };
  }

  const collection = await getTbrCollection();
  const totalPages = entry.totalPages ?? entry.book?.totalPages ?? null;

  const result = await collection.findOneAndUpdate(
    {
      guildId: entry.guildId,
      userId: entry.userId,
      id: entry.id,
      state: entry.state,
    },
    {
      $set: {
        state: 'finished',
        finishedAt: parsedDate.iso,
        rating: Number(rating),
        reviewText: reviewText ? String(reviewText).trim() || null : null,
        currentPage: totalPages ?? entry.currentPage ?? null,
        totalPages,
      },
    },
    { returnDocument: 'after' }
  );

  if (!result) {
    return { status: 'not_found' };
  }

  // Only a book that was being read counts as pages turned now; a TBR book
  // logged as finished was read at some earlier, unknown time.
  if (entry.state === 'reading') {
    await logPagesRead({
      guildId: entry.guildId,
      userId: entry.userId,
      entryId: entry.id,
      fromPage: entry.currentPage,
      toPage: totalPages,
    });
  }

  return {
    status: 'finished',
    entry: result,
  };
}

async function finishReadingEntry(guildId, userId, query, rating, finishedDateInput = null) {
  const matches = await findUserEntriesByTitle(guildId, userId, query, {
    state: 'reading',
    includePrivate: true,
  });

  if (!matches.length) {
    return { status: 'not_found' };
  }

  if (matches.length > 1) {
    return {
      status: 'multiple_matches',
      matches,
    };
  }

  return finalizeEntryToFinished(matches[0], rating, finishedDateInput);
}

async function returnReadingEntryToTbr(guildId, userId, query) {
  const matches = await findUserEntriesByTitle(guildId, userId, query, {
    state: 'reading',
    includePrivate: true,
  });

  if (!matches.length) {
    return { status: 'not_found' };
  }

  if (matches.length > 1) {
    return {
      status: 'multiple_matches',
      matches,
    };
  }

  const target = matches[0];
  const collection = await getTbrCollection();

  const result = await collection.findOneAndUpdate(
    {
      guildId,
      userId,
      id: target.id,
      state: 'reading',
    },
    {
      $set: {
        state: 'tbr',
        startedAt: null,
        currentPage: null,
        progressPercent: null,
        finishedAt: null,
        rating: null,
        reviewText: null,
      },
    },
    { returnDocument: 'after' }
  );

  if (!result) {
    return { status: 'not_found' };
  }

  return {
    status: 'returned',
    entry: result,
  };
}

async function getUserFinishedEntries(guildId, userId, { includePrivate = true } = {}) {
  return getUserEntries(guildId, userId, {
    includePrivate,
    state: 'finished',
  });
}

async function createFinishedEntryDirect({
  guildId,
  userId,
  username,
  visibility = 'public',
  book,
  rating,
  finishedDateInput = null,
  reviewText = null,
}) {
  if (!isValidRating(rating)) {
    return { status: 'invalid_rating' };
  }

  const parsedDate = parseFinishedDate(finishedDateInput);
  if (!parsedDate.ok) {
    return { status: 'invalid_finished_date' };
  }

  const cleanedBook = pickBookFields(book);
  const collection = await getTbrCollection();
  const now = new Date().toISOString();

  const entry = {
    id: makeEntryId(),
    guildId,
    userId,
    username,
    visibility,
    state: 'finished',
    addedAt: now,
    startedAt: null,
    finishedAt: parsedDate.iso,
    currentPage: cleanedBook.totalPages ?? null,
    totalPages: cleanedBook.totalPages,
    rating: Number(rating),
    reviewText: reviewText ? String(reviewText).trim() || null : null,
    book: cleanedBook,
  };

  await collection.insertOne(entry);

  return {
    status: 'finished',
    entry,
  };
}

async function logFinishedBook({
  guildId,
  userId,
  username,
  query,
  rating,
  visibility = 'public',
  book = null,
  finishedDateInput = null,
  reviewText = null,
}) {
  if (!isValidRating(rating)) {
    return { status: 'invalid_rating' };
  }

  const parsedDate = parseFinishedDate(finishedDateInput);
  if (!parsedDate.ok) {
    return { status: 'invalid_finished_date' };
  }

  const readingMatches = await findUserEntriesByTitle(guildId, userId, query, {
    state: 'reading',
    includePrivate: true,
  });

  if (readingMatches.length > 1) {
    return {
      status: 'multiple_matches',
      matches: readingMatches,
    };
  }

  if (readingMatches.length === 1) {
    return finalizeEntryToFinished(readingMatches[0], rating, finishedDateInput, reviewText);
  }

  const tbrMatches = await findUserEntriesByTitle(guildId, userId, query, {
    state: 'tbr',
    includePrivate: true,
  });

  if (tbrMatches.length > 1) {
    return {
      status: 'multiple_matches',
      matches: tbrMatches,
    };
  }

  if (tbrMatches.length === 1) {
    return finalizeEntryToFinished(tbrMatches[0], rating, finishedDateInput, reviewText);
  }

  const finishedMatches = await findUserEntriesByTitle(guildId, userId, query, {
    state: 'finished',
    includePrivate: true,
  });

  if (finishedMatches.length > 1) {
    return {
      status: 'multiple_matches',
      matches: finishedMatches,
    };
  }

  if (finishedMatches.length === 1) {
    return {
      status: 'already_finished',
      entry: finishedMatches[0],
    };
  }

  if (!book) {
    return { status: 'not_found' };
  }

  const exactExisting = await findExistingExactEntry(guildId, userId, book.title);

  if (exactExisting?.state === 'finished') {
    return {
      status: 'already_finished',
      entry: exactExisting,
    };
  }

  if (exactExisting?.state === 'reading' || exactExisting?.state === 'tbr') {
    return finalizeEntryToFinished(exactExisting, rating, finishedDateInput, reviewText);
  }

  return createFinishedEntryDirect({
    guildId,
    userId,
    username,
    visibility,
    book,
    rating,
    finishedDateInput,
    reviewText,
  });
}

async function autocompleteUserEntryTitles(guildId, userId, query, { states = null } = {}) {
  const collection = await getTbrCollection();

  const filterQuery = { guildId, userId };
  if (states) {
    filterQuery.state = { $in: states };
  }

  const entries = await collection.find(filterQuery).toArray();
  const normalizedQuery = normalizeText(query);

  const filtered = normalizedQuery
    ? entries.filter(entry => normalizeText(entry.book?.title).includes(normalizedQuery))
    : entries;

  return filtered.slice(0, 25).map(entry => {
    const title = entry.book?.title || 'Unknown Title';
    const author = entry.book?.authors?.[0] || 'Unknown Author';

    return {
      name: `${title} — ${author}`.slice(0, 100),
      value: title.slice(0, 100),
    };
  });
}

async function getGuildLeaderboard(guildId, { period = 'all', limit = 10 } = {}) {
  const collection = await getTbrCollection();

  const match = {
    guildId,
    state: 'finished',
    visibility: 'public',
  };

  const now = new Date();

  if (period === 'month') {
    match.finishedAt = {
      $gte: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString(),
    };
  } else if (period === 'year') {
    match.finishedAt = {
      $gte: new Date(Date.UTC(now.getUTCFullYear(), 0, 1)).toISOString(),
    };
  }

  const results = await collection.aggregate([
    { $match: match },
    {
      $group: {
        _id: '$userId',
        username: { $last: '$username' },
        count: { $sum: 1 },
      },
    },
    { $sort: { count: -1 } },
    { $limit: limit },
  ]).toArray();

  return results.map(row => ({
    userId: row._id,
    username: row.username,
    count: row.count,
  }));
}

async function getMonthlyDigestData(guildId, { year, month }) {
  const collection = await getTbrCollection();

  const startIso = new Date(Date.UTC(year, month - 1, 1)).toISOString();
  const endIso = new Date(
    Date.UTC(month === 12 ? year + 1 : year, month === 12 ? 0 : month, 1)
  ).toISOString();

  const finishedPublic = await collection
    .find({
      guildId,
      state: 'finished',
      visibility: 'public',
      finishedAt: { $gte: startIso, $lt: endIso },
    })
    .toArray();

  const leaderboardMap = new Map();
  for (const entry of finishedPublic) {
    const current = leaderboardMap.get(entry.userId) || {
      userId: entry.userId,
      username: entry.username,
      count: 0,
    };
    current.count += 1;
    leaderboardMap.set(entry.userId, current);
  }

  const leaderboard = [...leaderboardMap.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);

  const withReviews = finishedPublic.filter(
    entry => entry.reviewText && entry.reviewText.trim()
  );
  const spotlight = withReviews.length
    ? withReviews[Math.floor(Math.random() * withReviews.length)]
    : null;

  const activeEntries = await collection
    .find({
      guildId,
      $or: [
        { addedAt: { $gte: startIso, $lt: endIso } },
        { startedAt: { $gte: startIso, $lt: endIso } },
        { finishedAt: { $gte: startIso, $lt: endIso } },
      ],
    })
    .toArray();

  const activeReaderCount = new Set(activeEntries.map(entry => entry.userId)).size;

  return {
    totalFinishedPublic: finishedPublic.length,
    leaderboard,
    spotlight,
    activeReaderCount,
  };
}

async function getReaderStatsData(guildId, userId, { includePrivate = false } = {}) {
  const [currentReads, tbrEntries, finishedEntries] = await Promise.all([
    getUserReadingEntries(guildId, userId, { includePrivate }),
    getUserEntries(guildId, userId, { includePrivate, state: 'tbr' }),
    getUserFinishedEntries(guildId, userId, { includePrivate }),
  ]);

  const sortedFinished = [...finishedEntries].sort((a, b) => {
    const aTime = a.finishedAt ? new Date(a.finishedAt).getTime() : 0;
    const bTime = b.finishedAt ? new Date(b.finishedAt).getTime() : 0;
    return bTime - aTime;
  });

  return {
    currentReads,
    tbrEntries,
    finishedEntries: sortedFinished,
    currentReadsPreview: currentReads.slice(0, 3),
    tbrPreview: tbrEntries.slice(0, 2),
    latestFinished: sortedFinished[0] || null,
    counts: {
      currentReads: currentReads.length,
      tbr: tbrEntries.length,
      finished: sortedFinished.length,
    },
  };
}

module.exports = {
  addTbrEntry,
  getUserEntries,
  getPublicGuildEntries,
  removeUserEntry,
  removeUserEntryByTitle,
  findUserEntriesByTitle,
  getRandomPublicEntry,
  countUserReadingEntries,
  startReadingEntry,
  getUserReadingEntries,
  updateReadingProgress,
  fillMissingTotalPages,
  setEntryTotalPages,
  finishReadingEntry,
  returnReadingEntryToTbr,
  getUserFinishedEntries,
  getReaderStatsData,
  getGuildLeaderboard,
  autocompleteUserEntryTitles,
  getMonthlyDigestData,
  findExistingExactEntry,
  getUserEntryById,
  markReadingEntryFinishedNowById,
  updateFinishedReviewById,
  updateFinishedReviewByTitle,
  logFinishedBook,
};
