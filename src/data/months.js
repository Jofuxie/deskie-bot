// src/data/months.js
const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

// Slash command choices, numbered 1-12.
const MONTH_CHOICES = MONTHS.map((name, index) => ({ name, value: index + 1 }));

module.exports = { MONTHS, MONTH_CHOICES };
