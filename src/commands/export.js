// src/commands/export.js
const { SlashCommandBuilder, AttachmentBuilder, MessageFlags } = require('discord.js');
const { isAdmin } = require('../functions/adminCheck');
const { buildMonthlyExport } = require('../functions/monthlyExport');
const { getCurrentManilaMonth, getMonthRange } = require('../functions/readingStats');
const { sendLog } = require('../functions/discordLogger');
const { MONTHS, MONTH_CHOICES } = require('../data/months');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('export')
    .setDescription('Download a month’s stats and reviews as a file for the Monthly Wrap-Up (admin only).')
    .addIntegerOption(option =>
      option
        .setName('month')
        .setDescription('Which month (defaults to this month)')
        .addChoices(...MONTH_CHOICES)
    )
    .addIntegerOption(option =>
      option
        .setName('year')
        .setDescription('Which year (defaults to this year)')
        .setMinValue(2020)
        .setMaxValue(2100)
    )
    .setDMPermission(false),

  async execute(interaction) {
    if (!isAdmin(interaction.member)) {
      return interaction.reply({
        content: '❌ Only admins can export the monthly wrap-up.',
        flags: MessageFlags.Ephemeral,
      });
    }

    const current = getCurrentManilaMonth();
    const month = interaction.options.getInteger('month');
    const monthIndex = month ? month - 1 : current.monthIndex;
    const year = interaction.options.getInteger('year') ?? current.year;

    const { start, label } = getMonthRange(year, monthIndex);
    if (start > new Date()) {
      return interaction.reply({
        content: `📭 **${label}** hasn’t started yet, so there’s nothing to export.`,
        flags: MessageFlags.Ephemeral,
      });
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    try {
      const { content, summary } = await buildMonthlyExport(interaction.guild, year, monthIndex);
      const file = new AttachmentBuilder(Buffer.from(content, 'utf8'), {
        name: `deskie-wrap-up-${year}-${String(monthIndex + 1).padStart(2, '0')}-${MONTHS[monthIndex].toLowerCase()}.md`,
      });

      const lines = [
        `📦 Here’s the **${label}** wrap-up file~ Download it and attach it to your Claude chat.`,
        `📚 **${summary.booksListed}** books listed · 📝 **${summary.reviews}** written reviews`,
      ];
      const privateCount = summary.booksFinished - summary.booksListed;
      if (privateCount > 0) lines.push(`🔒 ${privateCount} private, counted in the totals but not listed`);
      if (summary.unrated) lines.push(`⭐ ${summary.unrated} without a rating`);
      if (summary.missingCovers) lines.push(`🖼️ ${summary.missingCovers} without a cover image`);
      if (summary.isOngoing) lines.push(`⏳ ${label} isn’t over yet, so export again once it ends for the final numbers.`);

      return await interaction.editReply({ content: lines.join('\n'), files: [file] });
    } catch (error) {
      console.error('export command error:', error);

      await sendLog(interaction.client, {
        title: '❌ Export Command Error',
        color: 0xED4245,
        description: `\`\`\`${error?.stack || error}\`\`\``,
      });

      return interaction.editReply({ content: '❌ Something went wrong while building the export.' }).catch(() => null);
    }
  },
};
