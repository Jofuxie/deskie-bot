// src/commands/help.js
const { SlashCommandBuilder, EmbedBuilder, MessageFlags } = require('discord.js');

const CATEGORIES = [
  {
    name: '📚 Reading Companion',
    commands: ['tbr', 'reading', 'bookreview', 'bookpick', 'librarycard', 'leaderboard', 'reviews', 'goal'],
  },
  {
    name: '🎬 Movie Night',
    commands: ['movie'],
  },
  {
    name: '🎲 Games',
    commands: ['roll'],
  },
  {
    name: '🧸 Focus & Utility',
    commands: ['pomodoro', 'remindme', 'help'],
  },
  {
    name: '🛠️ Admin Tools',
    commands: ['announce', 'bookclubwelcome', 'dailyquote', 'digest', 'export', 'movienight', 'prompt', 'reactionrole', 'readingsession', 'refreshvcchat', 'say', 'saymodal', 'stats', 'wipechannel'],
  },
];

const FIELD_MAX_LENGTH = 1024; // Discord's limit per embed field

// Splits a long section over several fields so it never passes Discord's limit.
function buildFields(name, lines) {
  const values = [];

  for (const line of lines) {
    const last = values.length - 1;
    if (last >= 0 && values[last].length + line.length + 1 <= FIELD_MAX_LENGTH) {
      values[last] += `\n${line}`;
    } else {
      values.push(line);
    }
  }

  return values.map((value, index) => ({
    name: index ? `${name} (continued)` : name,
    value,
    inline: false,
  }));
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('help')
    .setDescription('See everything Deskie can do.'),

  async execute(interaction) {
    const commands = interaction.client.commands;

    const embed = new EmbedBuilder()
      .setTitle('🧸 Deskie — Command Guide')
      .setColor(0xA78B6D)
      .setDescription('Here’s everything I can help you with around here~')
      .setTimestamp();

    const seen = new Set();

    for (const category of CATEGORIES) {
      const lines = category.commands
        .map(name => {
          const command = commands.get(name);
          if (!command) return null;
          seen.add(name);
          return `**/${command.data.name}** — ${command.data.description}`;
        })
        .filter(Boolean);

      if (lines.length) {
        embed.addFields(...buildFields(category.name, lines));
      }
    }

    const uncategorized = [...commands.values()].filter(
      command => !seen.has(command.data.name)
    );

    if (uncategorized.length) {
      embed.addFields(...buildFields(
        '✨ More',
        uncategorized.map(command => `**/${command.data.name}** — ${command.data.description}`)
      ));
    }

    await interaction.reply({
      embeds: [embed],
      flags: MessageFlags.Ephemeral,
    });
  },
};
