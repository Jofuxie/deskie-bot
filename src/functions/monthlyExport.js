// src/functions/monthlyExport.js
// Builds one Markdown file with everything the Monthly Wrap-Up design needs:
// the totals, the reading sessions, and every public finished book with its
// cover, reader, avatar, rating and full review.
const { getMonthRange, getPeriodStats, getFinishedInMonth } = require('./readingStats');
const { getSessionsInRange, formatDuration } = require('./readingSessions');

const MEMBER_FETCH_LIMIT = 100; // Discord's limit for fetching members by ID
const AVATAR_OPTIONS = { extension: 'png', forceStatic: true, size: 256 };

function formatDate(date, options = {}) {
  return new Date(date).toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'Asia/Manila',
    ...options,
  });
}

function formatNumber(value) {
  return Number(value || 0).toLocaleString('en-US');
}

function oneLine(text) {
  return String(text).replace(/\s+/g, ' ').trim();
}

// The largest version of a cover, over https, so it stays sharp in a design.
function getLargeCover(url) {
  if (!url) return null;
  return url
    .replace(/^http:/, 'https:')
    .replace(/(covers\.openlibrary\.org\/.+)-[SM]\.jpg/, '$1-L.jpg');
}

// Display name and avatar per reader. People who left the server still resolve
// through their Discord account.
async function getReaders(guild, entries) {
  const usernames = new Map(entries.map(entry => [entry.userId, entry.username]));
  const ids = [...usernames.keys()];
  const readers = new Map();

  for (let i = 0; i < ids.length; i += MEMBER_FETCH_LIMIT) {
    const members = await guild.members
      .fetch({ user: ids.slice(i, i + MEMBER_FETCH_LIMIT) })
      .catch(error => {
        console.error('[Monthly Export] Could not fetch members:', error);
        return new Map();
      });

    for (const member of members.values()) {
      readers.set(member.id, { name: member.displayName, avatarUrl: member.displayAvatarURL(AVATAR_OPTIONS) });
    }
  }

  for (const id of ids.filter(userId => !readers.has(userId))) {
    const user = await guild.client.users.fetch(id).catch(() => null);
    readers.set(id, {
      name: user?.displayName || usernames.get(id) || 'Unknown reader',
      avatarUrl: user?.displayAvatarURL(AVATAR_OPTIONS) || null,
    });
  }

  return readers;
}

function hasRating(entry) {
  return entry.rating !== null && entry.rating !== undefined;
}

function formatBook(entry, number, reader) {
  const book = entry.book || {};
  const pages = entry.totalPages ?? book.totalPages;

  const lines = [
    `### ${number}. ${oneLine(book.title || 'Unknown Title')}`,
    `- Author: ${oneLine((book.authors || ['Unknown Author']).join(', '))}`,
    `- Reader: ${oneLine(reader.name)}`,
    `- Rating: ${hasRating(entry) ? `${entry.rating} / 5` : 'not rated'}`,
    `- Finished: ${formatDate(entry.finishedAt)}`,
    `- Pages: ${Number.isFinite(pages) ? pages : 'unknown'}`,
    `- Cover image: ${getLargeCover(book.coverUrl) || 'none saved'}`,
    `- Reader avatar: ${reader.avatarUrl || 'none'}`,
  ];

  const review = entry.reviewText?.trim();
  if (review) {
    lines.push('- Review:', '', ...review.split(/\r?\n/).map(line => `  > ${line}`.trimEnd()));
  } else {
    lines.push('- Review: none written');
  }

  return lines.join('\n');
}

function formatSession(session) {
  const readers = session.readerCount;
  return `- ${formatDate(session.startedAt, { weekday: 'long' })}: ${formatDuration(session.occupiedMs)}, ${readers} ${readers === 1 ? 'reader' : 'readers'}`;
}

async function buildMonthlyExport(guild, year, monthIndex) {
  const { start, end, label } = getMonthRange(year, monthIndex);
  const [stats, books, sessions] = await Promise.all([
    getPeriodStats(guild.id, start, end),
    getFinishedInMonth(guild.id, year, monthIndex),
    getSessionsInRange(guild.id, start, end),
  ]);
  const readers = await getReaders(guild, books);

  const summary = {
    label,
    booksFinished: stats.booksFinished,
    booksListed: books.length,
    reviews: books.filter(entry => entry.reviewText?.trim()).length,
    unrated: books.filter(entry => !hasRating(entry)).length,
    missingCovers: books.filter(entry => !entry.book?.coverUrl).length,
    isOngoing: end > new Date(),
  };
  const privateCount = stats.booksFinished - books.length;

  const lines = [
    `# Monthly Wrap-Up data: ${label}`,
    '',
    `Exported from Deskie on ${formatDate(new Date())}. Dates are in Manila time.`,
  ];

  if (summary.isOngoing) {
    lines.push('', `**${label} was not over yet when this was exported, so the numbers can still change.**`);
  }

  lines.push(
    '',
    '## Totals',
    `- Sessions (silent book reading): ${stats.sessionCount}`,
    `- Hours spent reading together: ${formatDuration(stats.occupiedMs)} (about ${Math.round(stats.occupiedMs / 3600000)} hours)`,
    `- Books finished by members: ${formatNumber(stats.booksFinished)}`,
    `- Pages turned: ${formatNumber(stats.pagesTurned)} (logged progress updates)`,
    `- Pages in finished books: ${formatNumber(stats.pagesInFinished)}` +
      (stats.missingPageCounts ? ` (${stats.missingPageCounts} without a page count)` : ''),
    `- Members who finished a book: ${stats.readers}`,
    `- Average rating: ${stats.averageRating !== null ? `${stats.averageRating.toFixed(1)} / 5 from ${stats.ratingCount} ratings` : 'no ratings'}`,
    '',
    '## Reading sessions',
    ...(sessions.length ? sessions.map(formatSession) : ['No sessions were tracked this month.']),
    '',
    `## Books finished (${books.length})`,
    'Oldest first. A book appears once for each member who finished it.'
  );

  if (privateCount > 0) {
    lines.push(`${privateCount} more ${privateCount === 1 ? 'is' : 'are'} private: counted in the totals, but not listed here.`);
  }

  books.forEach((entry, index) => {
    lines.push('', formatBook(entry, index + 1, readers.get(entry.userId)));
  });

  return { content: `${lines.join('\n')}\n`, summary };
}

module.exports = { buildMonthlyExport };
