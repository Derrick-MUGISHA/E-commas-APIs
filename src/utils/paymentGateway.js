'use strict';

/**
 * Dummy card payment gateway. It behaves like a real one (card checks, declines, a
 * payment reference) but moves no money. Swap `charge` for a real provider later.
 *
 * Test cards (any future expiry, any CVC):
 *   4242 4242 4242 4242  -> succeeds (any other valid card number also succeeds)
 *   4000 0000 0000 0002  -> declined: card_declined
 *   4000 0000 0000 9995  -> declined: insufficient_funds
 *   4000 0000 0000 0069  -> declined: expired_card
 *   4000 0000 0000 0127  -> declined: incorrect_cvc
 */
const crypto = require('crypto');

const DECLINES = {
  '4000000000000002': 'card_declined',
  '4000000000009995': 'insufficient_funds',
  '4000000000000069': 'expired_card',
  '4000000000000127': 'incorrect_cvc',
};

const DECLINE_MESSAGES = {
  card_declined: 'Your card was declined.',
  insufficient_funds: 'Your card has insufficient funds.',
  expired_card: 'Your card has expired.',
  incorrect_cvc: "Your card's security code is incorrect.",
};

const luhn = (digits) => {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
};

const brandOf = (n) => {
  if (/^4/.test(n)) return 'visa';
  if (/^(5[1-5]|2(2[2-9]|[3-6]\d|7[01]|720))/.test(n)) return 'mastercard';
  if (/^3[47]/.test(n)) return 'amex';
  if (/^(6011|65|64[4-9])/.test(n)) return 'discover';
  return 'unknown';
};

/** Returns an error message for a malformed card, or null if it can be charged. */
const validateCard = ({ number, expMonth, expYear, cvc }) => {
  const n = String(number).replace(/\D/g, '');
  if (n.length < 12 || n.length > 19 || !luhn(n)) return 'Card number is invalid.';
  const year = expYear < 100 ? 2000 + expYear : expYear;
  const now = new Date();
  if (year < now.getFullYear() || (year === now.getFullYear() && expMonth < now.getMonth() + 1)) {
    return 'Card has expired.';
  }
  const cvcLength = brandOf(n) === 'amex' ? 4 : 3;
  if (!new RegExp(`^\\d{${cvcLength}}$`).test(String(cvc))) return `CVC must be ${cvcLength} digits.`;
  return null;
};

/** "Charges" a validated card. Never logs or returns the full number or CVC. */
const charge = async ({ card }) => {
  const n = String(card.number).replace(/\D/g, '');
  const failureCode = DECLINES[n] || null;
  return {
    reference: `pay_${crypto.randomBytes(12).toString('hex')}`,
    succeeded: !failureCode,
    failureCode,
    failureMessage: failureCode ? DECLINE_MESSAGES[failureCode] : null,
    cardBrand: brandOf(n),
    cardLast4: n.slice(-4),
  };
};

module.exports = { validateCard, charge };
