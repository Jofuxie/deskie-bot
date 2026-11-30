// src/commands/roll.js
const { SlashCommandBuilder, EmbedBuilder, MessageFlags } = require('discord.js');
const { DND_DICE, parseNotation, describeTerm, rollTerms, formatParts } = require('../functions/dice');
const { checkCooldown } = require('../functions/cooldown');

const MODE_LABELS = {
  advantage: 'with advantage',
  disadvantage: 'with disadvantage',
};

// Builds dice terms from the simple options (dice, count, modifier, mode).
function buildTermsFromOptions({ sides, count, modifier, mode }) {
  const terms = [];

  if (sides === 20 && mode) {
    // Advantage/disadvantage: roll 2d20, keep the highest or lowest.
    terms.push({ type: 'dice', sign: 1, count: 2, sides: 20, keep: { type: mode === 'advantage' ? 'h' : 'l', amount: 1 } });
  } else {
    terms.push({ type: 'dice', sign: 1, count, sides, keep: null });
  }

  if (modifier) terms.push({ type: 'number', sign: modifier < 0 ? -1 : 1, value: Math.abs(modifier) });
  return terms;
}

// A natural 20 or 1 only counts for a single d20 roll (advantage included).
function getNaturalResult(parts) {
  const diceParts = parts.filter(part => part.rolls);
  if (diceParts.length !== 1) return null;

  const [part] = diceParts;
  const kept = part.rolls.filter(roll => roll.kept);
  if (part.term.sides !== 20 || kept.length !== 1) return null;

  if (kept[0].value === 20) return { text: '✨ **Natural 20!** ✨', color: 0x57F287 };
  if (kept[0].value === 1) return { text: '💀 **Natural 1...** 💀', color: 0xED4245 };
  return null;
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('roll')
    .setDescription('Roll dice for D&D and other games: d4, d6, d8, d10, d12, d20, d100.')
    .addIntegerOption(option =>
      option
        .setName('dice')
        .setDescription('Which die to roll (defaults to d20)')
        .addChoices(...DND_DICE.map(sides => ({ name: `d${sides}`, value: sides })))
    )
    .addIntegerOption(option =>
      option
        .setName('count')
        .setDescription('How many dice to roll (defaults to 1)')
        .setMinValue(1)
        .setMaxValue(100)
    )
    .addIntegerOption(option =>
      option
        .setName('modifier')
        .setDescription('Number to add or subtract, like 3 or -1')
        .setMinValue(-100)
        .setMaxValue(100)
    )
    .addStringOption(option =>
      option
        .setName('mode')
        .setDescription('Advantage or disadvantage (d20 only)')
        .addChoices(
          { name: 'Advantage (roll 2, keep higher)', value: 'advantage' },
          { name: 'Disadvantage (roll 2, keep lower)', value: 'disadvantage' }
        )
    )
    .addStringOption(option =>
      option
        .setName('notation')
        .setDescription('Or type dice yourself, like 2d6+1d4+3 or 4d6kh3 (overrides the other options)')
        .setMaxLength(100)
    )
    .addStringOption(option =>
      option
        .setName('reason')
        .setDescription('What the roll is for, like "Fireball damage" or "Stealth check"')
        .setMaxLength(100)
    ),

  async execute(interaction) {
    const remaining = checkCooldown('roll', interaction.user.id, 2);
    if (remaining > 0) {
      return interaction.reply({
        content: `⏳ The dice are still tumbling! Try again in ${remaining}s.`,
        flags: MessageFlags.Ephemeral,
      });
    }

    const notation = interaction.options.getString('notation');
    const reason = interaction.options.getString('reason');
    const sides = interaction.options.getInteger('dice') ?? 20;
    const count = interaction.options.getInteger('count') ?? 1;
    const modifier = interaction.options.getInteger('modifier') ?? 0;
    const mode = interaction.options.getString('mode');

    let terms;
    if (notation) {
      const parsed = parseNotation(notation);
      if (parsed.error) {
        return interaction.reply({ content: `❌ ${parsed.error}`, flags: MessageFlags.Ephemeral });
      }
      terms = parsed.terms;
    } else {
      terms = buildTermsFromOptions({ sides, count, modifier, mode });
    }

    const { total, parts } = rollTerms(terms);
    const natural = getNaturalResult(parts);

    const modeText = !notation && sides === 20 && mode ? ` ${MODE_LABELS[mode]}` : '';
    const rolled = terms
      .map((term, index) => {
        const sign = term.sign < 0 ? '-' : '+';
        // With advantage, show "1d20 with advantage" rather than "2d20kh1".
        const text = index === 0 && modeText ? '1d20' : describeTerm(term);
        return `${index === 0 ? (term.sign < 0 ? '-' : '') : sign}${text}`;
      })
      .join('');
    // Advantage only applies to d20, so say so if it was picked for another die.
    const modeIgnored = !notation && mode && sides !== 20;

    const lines = [
      formatParts(parts),
      `## 🎲 ${total}`,
    ];
    if (natural) lines.push(natural.text);
    if (modeIgnored) lines.push('*Advantage/disadvantage only works with a d20, so it was skipped.*');

    const embed = new EmbedBuilder()
      .setColor(natural?.color ?? 0xA78B6D)
      .setAuthor({
        name: `${interaction.member?.displayName || interaction.user.username} rolled ${rolled}${modeText}`,
        iconURL: interaction.user.displayAvatarURL(),
      })
      .setDescription(lines.join('\n').slice(0, 4096));

    if (reason) embed.setTitle(reason);

    return interaction.reply({ embeds: [embed] });
  },
};
