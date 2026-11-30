// src/functions/dice.js
const { randomInt } = require('crypto');

const DND_DICE = [4, 6, 8, 10, 12, 20, 100];
const MAX_DICE = 100;
const MAX_SIDES = 1000;
const MAX_TERMS = 10;

// crypto.randomInt gives evenly fair rolls (Math.random can lean slightly).
function rollDie(sides) {
  return randomInt(1, sides + 1);
}

// One group of dice, e.g. 4d6 keeping the highest 3.
function rollGroup({ count, sides, keep = null }) {
  const rolls = Array.from({ length: count }, () => ({ value: rollDie(sides), kept: true }));

  if (keep) {
    const order = rolls
      .map((roll, index) => ({ ...roll, index }))
      .sort((a, b) => (keep.type === 'h' ? b.value - a.value : a.value - b.value));
    const keptIndexes = new Set(order.slice(0, keep.amount).map(roll => roll.index));
    rolls.forEach((roll, index) => { roll.kept = keptIndexes.has(index); });
  }

  const total = rolls.filter(roll => roll.kept).reduce((sum, roll) => sum + roll.value, 0);
  return { rolls, total };
}

// Parses notation like "2d6+1d4+3", "d20-1", "4d6kh3", "2d20kl1" or "d%".
function parseNotation(input) {
  // Spaces are fine around + and -, but "3d6 4" shouldn't quietly become "3d64".
  const text = String(input || '').toLowerCase().trim().replace(/\s*([+-])\s*/g, '$1');
  if (!text) return { error: 'Type some dice to roll, like `2d6+3`.' };
  if (/\s/.test(text)) {
    return { error: `I couldn’t read \`${input}\`. Use + or - between parts, like \`3d6+4\`.` };
  }

  const termPattern = /([+-]?)(?:(\d*)d(\d+|%)(?:k([hl])(\d+))?|(\d+))/gy;
  const terms = [];
  let match;
  let position = 0;

  while (position < text.length) {
    termPattern.lastIndex = position;
    match = termPattern.exec(text);

    if (!match || match[0] === '' || (terms.length && !match[1])) {
      return { error: `I couldn’t read \`${input}\`. Try something like \`2d6+3\` or \`4d6kh3\`.` };
    }

    const sign = match[1] === '-' ? -1 : 1;

    if (match[6] !== undefined) {
      terms.push({ type: 'number', sign, value: Number(match[6]) });
    } else {
      const count = match[2] ? Number(match[2]) : 1;
      const sides = match[3] === '%' ? 100 : Number(match[3]);
      const keep = match[4] ? { type: match[4], amount: Number(match[5]) } : null;

      if (count < 1) return { error: 'You need to roll at least 1 die.' };
      if (sides < 2 || sides > MAX_SIDES) return { error: `Dice need between 2 and ${MAX_SIDES} sides.` };
      if (keep && (keep.amount < 1 || keep.amount > count)) {
        return { error: `You can only keep between 1 and ${count} of those dice.` };
      }

      terms.push({ type: 'dice', sign, count, sides, keep });
    }

    position = termPattern.lastIndex;
  }

  if (terms.length > MAX_TERMS) return { error: `That’s a lot of parts! Keep it to ${MAX_TERMS} or fewer.` };

  const diceCount = terms.filter(term => term.type === 'dice').reduce((sum, term) => sum + term.count, 0);
  if (!diceCount) return { error: 'Add at least one die, like `d20` or `2d6`.' };
  if (diceCount > MAX_DICE) return { error: `That’s too many dice at once (max ${MAX_DICE}).` };

  return { terms };
}

function describeTerm(term) {
  if (term.type === 'number') return String(term.value);
  const keep = term.keep ? `k${term.keep.type}${term.keep.amount}` : '';
  return `${term.count}d${term.sides}${keep}`;
}

function rollTerms(terms) {
  let total = 0;
  const parts = [];

  terms.forEach((term, index) => {
    const sign = term.sign < 0 ? '-' : '+';
    const prefix = index === 0 ? (term.sign < 0 ? '-' : '') : ` ${sign} `;

    if (term.type === 'number') {
      total += term.sign * term.value;
      parts.push({ prefix, term, text: String(term.value) });
      return;
    }

    const result = rollGroup(term);
    total += term.sign * result.total;
    parts.push({ prefix, term, rolls: result.rolls, subtotal: result.total });
  });

  return { total, parts };
}

// Shows each die; dropped dice are struck through, max rolls bold.
function formatParts(parts) {
  return parts
    .map(part => {
      if (!part.rolls) return `${part.prefix}${part.text}`;

      const shown = part.rolls.length > 30
        ? `${part.rolls.length} dice → ${part.subtotal}`
        : part.rolls
          .map(roll => {
            if (!roll.kept) return `~~${roll.value}~~`;
            return roll.value === part.term.sides ? `**${roll.value}**` : String(roll.value);
          })
          .join(', ');

      return `${part.prefix}${describeTerm(part.term)} [${shown}]`;
    })
    .join('');
}

module.exports = {
  DND_DICE,
  rollDie,
  rollGroup,
  parseNotation,
  describeTerm,
  rollTerms,
  formatParts,
};
