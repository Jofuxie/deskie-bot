const {
  SlashCommandBuilder,
  EmbedBuilder,
  MessageFlags,
} = require('discord.js');

const { getReaderStatsData } = require('../functions/tbrStore');
const { getReadingPercent } = require('../functions/readingProgress');
const {
  getMonthRange,
  getYearRange,
  getUserFinishedInRange,
  getCurrentManilaMonth,
} = require('../functions/readingStats');
const { startReactionPager, PREVIOUS, NEXT } = require('../functions/reactionPager');
const { MONTHS, MONTH_CHOICES } = require('../data/months');
const { sendLog } = require('../functions/discordLogger');

const BOOKS_PER_PAGE = 8;

const AFFIRMATION_BUCKETS = {
  active_and_finished: [
    '🌿 You’ve been keeping your reading nook warm and steadyyy. Bit by bit, page by page, you’re making your way through stories, and that really counts hehe.',
    '☕ You’re doing such a lovely job balancing current reads and finished books. Slow and steady is still progress, and Deskie is proud of youuu.',
    '🧸 Your shelf feels alive right now — some books are in your hands, some are already behind you, and that’s such a cozy rhythm to have.',
  ],
  many_tbr_few_finished: [
    '📚 Your TBR is full of possibilities hehe — no rush though. Stories wait for us in their own time, and you’re allowed to read gently.',
    '🌸 You’ve got a lot of little adventures waiting on your shelf, and that’s honestly excitinggg. One page at a time is more than enough.',
    '☁️ A tall TBR doesn’t mean pressure, okayyy? It just means your future self has plenty of lovely stories to wander into whenever you’re ready.',
  ],
  finished_a_lot: [
    '✨ You’ve been doing amazinggg. Your little library is growing with stories you’ve actually lived through, not just collected.',
    '🏆 Your reading nook has been busy in the best way. So many books finished, so many worlds visited — that’s such a lovely thing.',
    '🌟 You’ve really been making your way through your shelf, and it showsss. Deskie hopes you’re proud of your cozy little streak.',
  ],
  no_progress_yet: [
    '🧸 Your reading nook is a little quiet right now, and that’s okay. The next book will be there when you’re readyyy.',
    '🌙 Even resting counts. Stories are patient, and your shelf will still be here when you feel like easing back in.',
    '☕ No pressure, no rush — just a soft little reminder that books can wait for you kindly until the right mood comes along.',
  ],
};

function pickRandom(array) {
  if (!array?.length) return '';
  return array[Math.floor(Math.random() * array.length)];
}

function buildRatingDisplay(rating) {
  const numeric = Number(rating) || 0;
  const fullStars = Math.floor(numeric);
  const starText = '⭐'.repeat(Math.max(0, fullStars));
  return `${starText || '⭐'} · **${numeric}/5**`;
}

function chooseAffirmation(stats) {
  const { currentReads, tbr, finished } = stats;

  if (currentReads === 0 && finished === 0) {
    return pickRandom(AFFIRMATION_BUCKETS.no_progress_yet);
  }

  if (finished >= 5) {
    return pickRandom(AFFIRMATION_BUCKETS.finished_a_lot);
  }

  if (currentReads > 0 && finished > 0) {
    return pickRandom(AFFIRMATION_BUCKETS.active_and_finished);
  }

  if (tbr >= 5 && finished <= 2) {
    return pickRandom(AFFIRMATION_BUCKETS.many_tbr_few_finished);
  }

  return pickRandom(AFFIRMATION_BUCKETS.active_and_finished);
}

function getProgressLabel(entry) {
  const percent = getReadingPercent(entry);

  if (percent >= 85) return `🔹 Almost done! (${percent}%)`;
  if (percent >= 35) return `🔸 Getting there! (${percent}%)`;
  return `🔺 Just started! (${percent}%)`;
}

function formatCurrentReads(entries) {
  if (!entries.length) return 'No public current reads right now.';
  return entries
    .slice(0, 3)
    .map((entry, index) => {
      const title = entry.book?.title || 'Unknown Title';
      return `**${index + 1}.** ${title} | ${getProgressLabel(entry)}`;
    })
    .join('\n');
}

function formatTbrSection(entries, count) {
  if (!entries.length) {
    return 'No TBR books added yet.';
  }

  const preview = entries
    .slice(0, 2)
    .map((entry, index, array) => {
      const title = entry.book?.title || 'Unknown Title';
      const authors = entry.book?.authors?.join(', ') || 'Unknown Author';
      const line = index === array.length - 1 ? '└' : '├';
      return `${line} **${index + 1}.** ${title}, by ${authors}`;
    })
    .join('\n');

  return [
    `**${count}** *books in the pile*`,
    preview,
  ].join('\n');
}

function formatFinishedSection(entries, count) {
  if (!entries.length) {
    return 'No finished books yet.';
  }

  const previewEntries = entries.slice(0, 2);
  const indent = ' '; // figure space for cleaner visual alignment

  const preview = previewEntries
    .map((entry, index) => {
      const title = entry.book?.title || 'Unknown Title';
      const authors = entry.book?.authors?.join(', ') || 'Unknown Author';
      const rating = entry.rating ? buildRatingDisplay(entry.rating) : 'No rating yet';
      const isOnly = previewEntries.length === 1;
      const isLast = index === previewEntries.length - 1;

      const titleLine = isOnly
        ? `╙ **${title}**, by ${authors}`
        : isLast
          ? `╙ **${title}**, by ${authors}`
          : `╟ **${title}**, by ${authors}`;

      const ratingLine = isOnly
        ? `${indent}╰ *Personal Rating:* ${rating}`
        : isLast
          ? `${indent}╰ *Personal Rating:* ${rating}`
          : `║╰ *Personal Rating:* ${rating}`;

      return [titleLine, ratingLine].join('\n');
    })
    .join('\n');

  return [
    `**${count}** *books completed, hooray!*`,
    preview,
  ].join('\n');
}

function buildReaderStatsEmbed(targetUser, statsData) {
  const {
    currentReadsPreview,
    tbrPreview,
    finishedEntries,
    latestFinished,
    counts,
  } = statsData;

  const affirmation = chooseAffirmation(counts);

  const embed = new EmbedBuilder()
    .setTitle(`📚 ${targetUser.username}'s Library Card ~`)
    .setColor(0xA78B6D)
    .setFooter({ text: 'Add a month or year to see the books finished back then' })
    .setTimestamp();

  const coverEntry =
    currentReadsPreview[0] ||
    latestFinished ||
    tbrPreview[0] ||
    null;

  if (coverEntry?.book?.coverUrl) {
    embed.setThumbnail(coverEntry.book.coverUrl);
  }

  embed.addFields(
    {
      name: '📖 Current Reads',
      value: formatCurrentReads(currentReadsPreview),
      inline: false,
    },
    {
      name: '🪵 To Be Read',
      value: formatTbrSection(tbrPreview, counts.tbr),
      inline: false,
    },
    {
      name: '✨ Finished Books',
      value: formatFinishedSection(finishedEntries, counts.finished),
      inline: false,
    },
    {
      name: '\u200B',
      value: `*${affirmation}*\n— Deskie 🧸💗`,
      inline: false,
    }
  );

  return embed;
}

function truncate(text, max) {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function countBooks(count) {
  return `**${count}** ${count === 1 ? 'book' : 'books'}`;
}

function summarizeFinished(entries) {
  const ratings = entries.map(entry => entry.rating).filter(Number.isFinite);
  const pages = entries.reduce((sum, entry) => sum + (entry.totalPages ?? entry.book?.totalPages ?? 0), 0);

  return [
    `📚 ${countBooks(entries.length)} finished`,
    pages ? `📖 **${pages.toLocaleString('en-US')}** pages` : null,
    ratings.length
      ? `⭐ **${(ratings.reduce((sum, rating) => sum + rating, 0) / ratings.length).toFixed(1)}** average`
      : null,
  ].filter(Boolean).join(' · ');
}

function formatMonthEntry(entry, number) {
  const title = truncate(entry.book?.title || 'Unknown Title', 100);
  const author = truncate(entry.book?.authors?.join(', ') || 'Unknown Author', 80);
  const totalPages = entry.totalPages ?? entry.book?.totalPages;
  const day = new Date(entry.finishedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'Asia/Manila' });

  const details = [
    `Finished ${day}`,
    entry.rating ? `⭐ ${entry.rating}/5` : 'No rating yet',
    totalPages ? `${totalPages} pages` : null,
  ].filter(Boolean).join(' · ');

  return `**${number}. ${title}**, by ${author}\n╰ ${details}`;
}

// Every book finished in one month, a few per page.
function buildMonthPages(targetUser, entries, label) {
  const pageCount = Math.ceil(entries.length / BOOKS_PER_PAGE);

  return Array.from({ length: pageCount }, (_, page) => {
    const offset = page * BOOKS_PER_PAGE;
    const slice = entries.slice(offset, offset + BOOKS_PER_PAGE);
    const books = slice.map((entry, index) => formatMonthEntry(entry, offset + index + 1)).join('\n\n');

    return new EmbedBuilder()
      .setTitle(`📚 ${targetUser.username}'s Library Card — ${label}`)
      .setColor(0xA78B6D)
      .setDescription(`${summarizeFinished(entries)}\n\n${books}`)
      .setThumbnail(slice.find(entry => entry.book?.coverUrl)?.book.coverUrl || null)
      .setFooter({
        text: pageCount > 1
          ? `Page ${page + 1} of ${pageCount} · React ${PREVIOUS} ${NEXT} to flip pages · Private books are not shown`
          : 'Private books are not shown',
      });
  });
}

// A year at a glance: how many books, and which ones, for each month.
function buildYearEmbed(targetUser, entries, label) {
  const byMonth = MONTHS.map(() => []);
  for (const entry of entries) {
    byMonth[getCurrentManilaMonth(new Date(entry.finishedAt)).monthIndex].push(entry);
  }

  const months = byMonth
    .map((books, index) => {
      if (!books.length) return null;
      const titles = books.map(entry => entry.book?.title || 'Unknown Title').join(', ');
      return `**${MONTHS[index]}** · ${countBooks(books.length)}\n╰ ${truncate(titles, 250)}`;
    })
    .filter(Boolean)
    .join('\n');

  return new EmbedBuilder()
    .setTitle(`📚 ${targetUser.username}'s Library Card — ${label}`)
    .setColor(0xA78B6D)
    .setDescription(`${summarizeFinished(entries)}\n\n${months}`)
    .setFooter({ text: 'Add a month to see its full list · Private books are not shown' });
}

async function replyWithPeriod(interaction, targetUser, month, year) {
  const targetYear = year ?? getCurrentManilaMonth().year;
  const range = month ? getMonthRange(targetYear, month - 1) : getYearRange(targetYear);
  const entries = await getUserFinishedInRange(interaction.guildId, targetUser.id, range);

  if (!entries.length) {
    const yearHint = month && year === null ? ' Add `year` to check a different year.' : '';
    return interaction.reply({
      content: `📭 No public books finished in **${range.label}** on ${targetUser.username}'s library card.${yearHint}`,
      flags: MessageFlags.Ephemeral,
    });
  }

  const pages = month
    ? buildMonthPages(targetUser, entries, range.label)
    : [buildYearEmbed(targetUser, entries, range.label)];

  await interaction.reply({ embeds: [pages[0]] });
  if (pages.length > 1) await startReactionPager(await interaction.fetchReply(), pages);
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('librarycard')
    .setDescription('View your cozy Library Card, or another reader’s.')
    .addUserOption(option =>
      option
        .setName('user')
        .setDescription('Whose library card do you want to view?')
        .setRequired(false)
    )
    .addIntegerOption(option =>
      option
        .setName('month')
        .setDescription('See the books finished in this month')
        .addChoices(...MONTH_CHOICES)
    )
    .addIntegerOption(option =>
      option
        .setName('year')
        .setDescription('Which year (on its own, shows every month of that year)')
        .setMinValue(2020)
        .setMaxValue(2100)
    )
    .setDMPermission(false),

  async execute(interaction) {
    const targetUser = interaction.options.getUser('user') || interaction.user;
    const month = interaction.options.getInteger('month');
    const year = interaction.options.getInteger('year');

    try {
      if (month !== null || year !== null) {
        return await replyWithPeriod(interaction, targetUser, month, year);
      }

      const statsData = await getReaderStatsData(
        interaction.guildId,
        targetUser.id,
        { includePrivate: false }
      );

      const embed = buildReaderStatsEmbed(targetUser, statsData);

      await interaction.reply({
        embeds: [embed],
      });
    } catch (error) {
      await sendLog(interaction.client, {
        title: '❌ Library Card Error',
        color: 0xED4245,
        description: `\`\`\`${error?.stack || error}\`\`\``,
      });

      await interaction.reply({
        content: '❌ Something went wrong while loading that library card.',
        flags: MessageFlags.Ephemeral,
      }).catch(() => null);
    }
  },
};
