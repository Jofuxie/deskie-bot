const {
  SlashCommandBuilder,
  EmbedBuilder,
  MessageFlags,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
} = require('discord.js');

const {
  startReadingEntry,
  getUserReadingEntries,
  updateReadingProgress,
  returnReadingEntryToTbr,
  fillMissingTotalPages,
  setEntryTotalPages,
} = require('../functions/tbrStore');
const { usesPercent, getReadingPercent, isReadingComplete } = require('../functions/readingProgress');
const { findPageCount } = require('../functions/bookData');
const { sendLog } = require('../functions/discordLogger');

function formatPageLine(entry) {
  const currentPage = entry.currentPage ?? 0;

  if (usesPercent(entry)) {
    return entry.totalPages
      ? `*Around page ${currentPage} / ${entry.totalPages}*`
      : '*Tracking by percentage*';
  }

  if (!entry.totalPages) {
    return `*Page ${currentPage} / Unknown* · set it with \`/reading pages\``;
  }

  return `*Page ${currentPage} / ${entry.totalPages}*`;
}

// When a book has no page count, look again across other editions after
// replying (so Discord's 3-second limit isn't a problem), then update the card.
async function fillPageCountAfterReply(interaction, entry, buildEmbed) {
  if (entry.totalPages) return;

  try {
    const pages = await findPageCount(entry.book);
    // A found total below the reader's current page is the wrong edition.
    if (!pages || (!usesPercent(entry) && pages < (entry.currentPage ?? 0))) return;

    const updated = await fillMissingTotalPages(interaction.guildId, entry.userId, entry.id, pages);
    if (updated) await interaction.editReply({ embeds: [buildEmbed(updated)] });
  } catch (error) {
    console.error('Page count lookup failed:', error.message || error);
  }
}

function buildProgressBar(percent, size = 10) {
  const filled = Math.round((percent / 100) * size);
  const empty = size - filled;

  return `${'🟫'.repeat(filled)}${'⬜'.repeat(empty)}`;
}

function getProgressStatus(entry) {
  const percent = getReadingPercent(entry);

  if (percent >= 85) {
    return {
      icon: '🔹',
      percent,
    };
  }

  if (percent >= 35) {
    return {
      icon: '🔸',
      percent,
    };
  }

  return {
    icon: '🔺',
    percent,
  };
}

function buildReadingEntryText(entry, index) {
  const authors = entry.book?.authors?.join(', ') || 'Unknown Author';
  const title = entry.book?.title || 'Unknown Title';
  const status = getProgressStatus(entry);

  return [
    `**${index}. ${title}** — by ${authors}`,
    `${status.icon} Reading Progress ~`,
    `${buildProgressBar(status.percent)} **${status.percent}%**`,
    formatPageLine(entry),
  ].join('\n');
}

function buildReadingViewEmbed(user, entries) {
  const embed = new EmbedBuilder()
    .setTitle(`📚 ${user.username}'s Current Reads`)
    .setColor(0xA78B6D)
    .setTimestamp();

  if (!entries.length) {
    embed.setDescription('No public active reads found for this user.');
    return embed;
  }

  embed.setDescription(
    entries
      .slice(0, 3)
      .map((entry, index) => buildReadingEntryText(entry, index + 1))
      .join('\n\n')
  );

  embed.setFooter({ text: `${entries.length} / 3 active reads` });
  return embed;
}

function buildStartedEmbed(entry) {
  const authors = entry.book?.authors?.join(', ') || 'Unknown Author';
  const status = getProgressStatus(entry);

  return new EmbedBuilder()
    .setTitle(`📖 Started Reading: ${entry.book?.title || 'Unknown Title'}`)
    .setColor(0xA78B6D)
    .setDescription([
      `by ${authors}`,
      `${status.icon} Reading Progress ~`,
      `${buildProgressBar(status.percent)} **${status.percent}%**`,
      formatPageLine(entry),
    ].join('\n'))
    .setThumbnail(entry.book?.coverUrl || null)
    .setTimestamp();
}

function buildProgressUpdatedEmbed(entry) {
  const authors = entry.book?.authors?.join(', ') || 'Unknown Author';
  const status = getProgressStatus(entry);

  return new EmbedBuilder()
    .setTitle(`📘 Progress Updated: ${entry.book?.title || 'Unknown Title'}`)
    .setColor(0xA78B6D)
    .setDescription([
      `by ${authors}`,
      `${status.icon} Reading Progress ~`,
      `${buildProgressBar(status.percent)} **${status.percent}%**`,
      formatPageLine(entry),
    ].join('\n'))
    .setThumbnail(entry.book?.coverUrl || null)
    .setTimestamp();
}

function buildPagesUpdatedEmbed(entry, previousTotal) {
  const status = getProgressStatus(entry);
  const lines = [
    `by ${entry.book?.authors?.join(', ') || 'Unknown Author'}`,
    `📏 **${previousTotal ?? 'Unknown'}** → **${entry.totalPages}** pages`,
  ];

  if (entry.state === 'reading') {
    lines.push(`${buildProgressBar(status.percent)} **${status.percent}%**`, formatPageLine(entry));
  }

  return new EmbedBuilder()
    .setTitle(`📏 Page Count Updated: ${entry.book?.title || 'Unknown Title'}`.slice(0, 256))
    .setColor(0xA78B6D)
    .setDescription(lines.join('\n'))
    .setThumbnail(entry.book?.coverUrl || null)
    .setTimestamp();
}

function buildReturnedToTbrEmbed(entry) {
  const authors = entry.book?.authors?.join(', ') || 'Unknown Author';

  return new EmbedBuilder()
    .setTitle(`📚 Returned to TBR: ${entry.book?.title || 'Unknown Title'}`)
    .setColor(0x5865F2)
    .setDescription(`by ${authors}`)
    .setThumbnail(entry.book?.coverUrl || null)
    .setTimestamp();
}

function buildCompletionButtons(entry, userId) {
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`bookreview_complete_now|${entry.id}|${userId}`)
        .setLabel('Mark Finished & Review')
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(`bookreview_review_later|${entry.id}|${userId}`)
        .setLabel('Review Later')
        .setStyle(ButtonStyle.Secondary)
    ),
  ];
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('reading')
    .setDescription('Manage your current reads.')
    .addSubcommand(subcommand =>
      subcommand
        .setName('start')
        .setDescription('Move a book from your TBR to your current reads.')
        .addStringOption(option =>
          option
            .setName('query')
            .setDescription('Book title from your TBR')
            .setRequired(true)
            .setAutocomplete(true)
        )
    )
    .addSubcommand(subcommand =>
      subcommand
        .setName('view')
        .setDescription('View current reads.')
        .addUserOption(option =>
          option
            .setName('user')
            .setDescription('Whose current reads do you want to view?')
            .setRequired(false)
        )
    )
    .addSubcommand(subcommand =>
      subcommand
        .setName('progress')
        .setDescription('Update progress on one of your current reads.')
        .addStringOption(option =>
          option
            .setName('query')
            .setDescription('Book title from your current reads')
            .setRequired(true)
            .setAutocomplete(true)
        )
        .addIntegerOption(option =>
          option
            .setName('page')
            .setDescription('Current page number')
            .setMinValue(0)
        )
        .addIntegerOption(option =>
          option
            .setName('percent')
            .setDescription('Reading on an e-reader? Enter your percentage instead of a page')
            .setMinValue(0)
            .setMaxValue(100)
        )
        .addIntegerOption(option =>
          option
            .setName('total_pages')
            .setDescription('Total pages in your copy (set it if Deskie shows Unknown or the wrong number)')
            .setMinValue(1)
            .setMaxValue(10000)
        )
    )
    .addSubcommand(subcommand =>
      subcommand
        .setName('pages')
        .setDescription('Change the page count of one of your books to match your copy.')
        .addStringOption(option =>
          option
            .setName('query')
            .setDescription('Book title from your TBR, current reads or finished books')
            .setRequired(true)
            .setAutocomplete(true)
        )
        .addIntegerOption(option =>
          option
            .setName('total_pages')
            .setDescription('Total pages in your copy')
            .setRequired(true)
            .setMinValue(1)
            .setMaxValue(10000)
        )
    )
    .addSubcommand(subcommand =>
      subcommand
        .setName('remove')
        .setDescription('Return one of your current reads back to your TBR.')
        .addStringOption(option =>
          option
            .setName('query')
            .setDescription('Book title from your current reads')
            .setRequired(true)
            .setAutocomplete(true)
        )
    )
    .setDMPermission(false),

  async execute(interaction) {
    const subcommand = interaction.options.getSubcommand();

    if (subcommand === 'start') {
      const query = interaction.options.getString('query', true);

      try {
        const result = await startReadingEntry(
          interaction.guildId,
          interaction.user.id,
          query
        );

        if (result.status === 'not_found') {
          return interaction.reply({
            content: '❌ I could not find that book in your TBR.',
            flags: MessageFlags.Ephemeral,
          });
        }

        if (result.status === 'multiple_matches') {
          const matchList = result.matches
            .slice(0, 10)
            .map((entry, index) => `**${index + 1}.** ${entry.book.title} by ${entry.book.authors?.join(', ') || 'Unknown Author'}`)
            .join('\n');

          return interaction.reply({
            content: `⚠️ I found multiple TBR matches for \`${query}\`.\nPlease be more specific:\n\n${matchList}`,
            flags: MessageFlags.Ephemeral,
          });
        }

        if (result.status === 'already_in_reading') {
          return interaction.reply({
            content: `⚠️ **${result.entry.book.title}** is already in your current reads.`,
            flags: MessageFlags.Ephemeral,
          });
        }

        if (result.status === 'already_finished') {
          return interaction.reply({
            content: `⚠️ **${result.entry.book.title}** is already in your finished books.`,
            flags: MessageFlags.Ephemeral,
          });
        }

        if (result.status === 'limit_reached') {
          return interaction.reply({
            content: '⚠️ You already have 3 active reads. Finish one before starting another.',
            flags: MessageFlags.Ephemeral,
          });
        }

        await interaction.reply({
          embeds: [buildStartedEmbed(result.entry)],
          flags: result.entry.visibility === 'private' ? MessageFlags.Ephemeral : undefined,
        });

        return fillPageCountAfterReply(interaction, result.entry, buildStartedEmbed);
      } catch (error) {
        await sendLog(interaction.client, {
          title: '❌ Reading Start Error',
          color: 0xED4245,
          description: `\`\`\`${error?.stack || error}\`\`\``,
        });

        return interaction.reply({
          content: '❌ Something went wrong while starting that book.',
          flags: MessageFlags.Ephemeral,
        }).catch(() => null);
      }
    }

    if (subcommand === 'view') {
      const targetUser = interaction.options.getUser('user') || interaction.user;

      try {
        const entries = await getUserReadingEntries(
          interaction.guildId,
          targetUser.id,
          { includePrivate: false }
        );

        return interaction.reply({
          embeds: [buildReadingViewEmbed(targetUser, entries)],
        });
      } catch (error) {
        await sendLog(interaction.client, {
          title: '❌ Reading View Error',
          color: 0xED4245,
          description: `\`\`\`${error?.stack || error}\`\`\``,
        });

        return interaction.reply({
          content: '❌ Something went wrong while loading current reads.',
          flags: MessageFlags.Ephemeral,
        }).catch(() => null);
      }
    }

    if (subcommand === 'progress') {
      const query = interaction.options.getString('query', true);
      const page = interaction.options.getInteger('page');
      const percent = interaction.options.getInteger('percent');
      const totalPages = interaction.options.getInteger('total_pages');

      if ((page === null) === (percent === null)) {
        return interaction.reply({
          content: page === null
            ? '❌ Tell me how far you are with `page`, or with `percent` if you use an e-reader. To only change the page count, use `/reading pages`.'
            : '❌ Please use either `page` or `percent`, not both.',
          flags: MessageFlags.Ephemeral,
        });
      }

      try {
        const result = await updateReadingProgress(
          interaction.guildId,
          interaction.user.id,
          query,
          { page, percent, totalPages }
        );

        if (result.status === 'not_found') {
          return interaction.reply({
            content: '❌ I could not find that book in your current reads.',
            flags: MessageFlags.Ephemeral,
          });
        }

        if (result.status === 'multiple_matches') {
          const matchList = result.matches
            .slice(0, 10)
            .map((entry, index) => `**${index + 1}.** ${entry.book.title} by ${entry.book.authors?.join(', ') || 'Unknown Author'}`)
            .join('\n');

          return interaction.reply({
            content: `⚠️ I found multiple current-read matches for \`${query}\`.\nPlease be more specific:\n\n${matchList}`,
            flags: MessageFlags.Ephemeral,
          });
        }

        if (result.status === 'page_exceeds_total') {
          return interaction.reply({
            content: `❌ That page number is higher than the known total pages (${result.totalPages}). If your copy is longer, change it with \`/reading pages\`.`,
            flags: MessageFlags.Ephemeral,
          });
        }

        if (isReadingComplete(result.entry)) {
          return interaction.reply({
            content: `✨ You made it to the end of **${result.entry.book.title}**! Choose how you'd like to log it below.`,
            embeds: [buildProgressUpdatedEmbed(result.entry)],
            components: buildCompletionButtons(result.entry, interaction.user.id),
            flags: result.entry.visibility === 'private' ? MessageFlags.Ephemeral : undefined,
          });
        }

        await interaction.reply({
          embeds: [buildProgressUpdatedEmbed(result.entry)],
          flags: result.entry.visibility === 'private' ? MessageFlags.Ephemeral : undefined,
        });

        return fillPageCountAfterReply(interaction, result.entry, buildProgressUpdatedEmbed);
      } catch (error) {
        await sendLog(interaction.client, {
          title: '❌ Reading Progress Error',
          color: 0xED4245,
          description: `\`\`\`${error?.stack || error}\`\`\``,
        });

        return interaction.reply({
          content: '❌ Something went wrong while updating progress.',
          flags: MessageFlags.Ephemeral,
        }).catch(() => null);
      }
    }

    if (subcommand === 'pages') {
      const query = interaction.options.getString('query', true);
      const totalPages = interaction.options.getInteger('total_pages', true);

      try {
        const result = await setEntryTotalPages(
          interaction.guildId,
          interaction.user.id,
          query,
          totalPages
        );

        if (result.status === 'not_found') {
          return interaction.reply({
            content: '❌ I could not find that book on your shelves.',
            flags: MessageFlags.Ephemeral,
          });
        }

        if (result.status === 'multiple_matches') {
          const matchList = result.matches
            .slice(0, 10)
            .map((entry, index) => `**${index + 1}.** ${entry.book.title} by ${entry.book.authors?.join(', ') || 'Unknown Author'}`)
            .join('\n');

          return interaction.reply({
            content: `⚠️ I found multiple matches for \`${query}\`.\nPlease be more specific:\n\n${matchList}`,
            flags: MessageFlags.Ephemeral,
          });
        }

        if (result.status === 'below_current_page') {
          return interaction.reply({
            content: `❌ You're already on page ${result.entry.currentPage} of **${result.entry.book.title}**, so it can't have only ${totalPages} pages. Update your page with \`/reading progress\` first.`,
            flags: MessageFlags.Ephemeral,
          });
        }

        const isReading = result.entry.state === 'reading';

        // Only the reader needs to see this, so it stays out of the channel.
        return interaction.reply({
          embeds: [buildPagesUpdatedEmbed(result.entry, result.previousTotal)],
          components: isReading && isReadingComplete(result.entry)
            ? buildCompletionButtons(result.entry, interaction.user.id)
            : [],
          flags: MessageFlags.Ephemeral,
        });
      } catch (error) {
        await sendLog(interaction.client, {
          title: '❌ Reading Pages Error',
          color: 0xED4245,
          description: `\`\`\`${error?.stack || error}\`\`\``,
        });

        return interaction.reply({
          content: '❌ Something went wrong while changing the page count.',
          flags: MessageFlags.Ephemeral,
        }).catch(() => null);
      }
    }

    if (subcommand === 'remove') {
      const query = interaction.options.getString('query', true);

      try {
        const result = await returnReadingEntryToTbr(
          interaction.guildId,
          interaction.user.id,
          query
        );

        if (result.status === 'not_found') {
          return interaction.reply({
            content: '❌ I could not find that book in your current reads.',
            flags: MessageFlags.Ephemeral,
          });
        }

        if (result.status === 'multiple_matches') {
          const matchList = result.matches
            .slice(0, 10)
            .map((entry, index) => `**${index + 1}.** ${entry.book.title} by ${entry.book.authors?.join(', ') || 'Unknown Author'}`)
            .join('\n');

          return interaction.reply({
            content: `⚠️ I found multiple current-read matches for \`${query}\`.\nPlease be more specific:\n\n${matchList}`,
            flags: MessageFlags.Ephemeral,
          });
        }

        return interaction.reply({
          embeds: [buildReturnedToTbrEmbed(result.entry)],
          flags: result.entry.visibility === 'private' ? MessageFlags.Ephemeral : undefined,
        });
      } catch (error) {
        await sendLog(interaction.client, {
          title: '❌ Reading Remove Error',
          color: 0xED4245,
          description: `\`\`\`${error?.stack || error}\`\`\``,
        });

        return interaction.reply({
          content: '❌ Something went wrong while returning that book to your TBR.',
          flags: MessageFlags.Ephemeral,
        }).catch(() => null);
      }
    }
  },
};
