'use strict';

const isProd = process.env.NODE_ENV === 'production';
const APP_NAME = process.env.APP_NAME || 'E-comus';

// Brevo transactional email API: https://developers.brevo.com/reference/sendtransacemail
// The sender address must be a verified sender (or on a verified domain) in your Brevo account.
const BREVO_URL = 'https://api.brevo.com/v3/smtp/email';
const BREVO_API_KEY = process.env.BREVO_API_KEY;
const SENDER = {
  name: process.env.MAIL_FROM_NAME || APP_NAME,
  email: process.env.MAIL_FROM_EMAIL || 'no-reply@example.com',
};

const escape = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const layout = (title, body) => `<!DOCTYPE html>
<html><body style="margin:0;padding:24px;background:#f4f4f5;font-family:Arial,Helvetica,sans-serif;color:#18181b">
  <table role="presentation" width="100%" style="max-width:480px;margin:0 auto;background:#ffffff;border-radius:8px">
    <tr><td style="padding:32px">
      <h1 style="margin:0 0 16px;font-size:20px">${escape(title)}</h1>
      ${body}
      <p style="margin:24px 0 0;font-size:12px;color:#71717a">If you did not request this, you can ignore this email.</p>
    </td></tr>
  </table>
</body></html>`;

const send = async ({ to, subject, text, html }) => {
  if (!BREVO_API_KEY) {
    if (isProd) {
      console.warn(`[mailer] BREVO_API_KEY is not set: "${subject}" was not sent.`);
      return;
    }
    // Development without Brevo: print the email so the flow can be tested locally.
    console.log(`[mailer] To: ${to}\n[mailer] Subject: ${subject}\n${text}\n`);
    return;
  }

  // A mail outage must not fail the request (responses are identical either way); log it instead.
  try {
    const res = await fetch(BREVO_URL, {
      method: 'POST',
      headers: { 'api-key': BREVO_API_KEY, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ sender: SENDER, to: [{ email: to }], subject, htmlContent: html, textContent: text }),
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) {
      const detail = await res.json().catch(() => ({}));
      console.error(`[mailer] Brevo rejected "${subject}": ${res.status} ${detail.code || ''} ${detail.message || ''}`);
    }
  } catch (err) {
    console.error(`[mailer] Could not reach Brevo for "${subject}":`, err.message);
  }
};

/**
 * Verification code email. The code sits alone in a large monospace block with
 * `user-select: all`, so one click/tap selects exactly the 6 digits to copy and paste.
 */
const sendVerificationCode = (email, code, minutes) => send({
  to: email,
  subject: `${APP_NAME} verification code: ${code}`,
  text: `Your ${APP_NAME} verification code is:\n\n${code}\n\nIt expires in ${minutes} minutes.`,
  html: layout('Verify your email', `
      <p style="margin:0 0 16px">Copy this code and paste it in the app. It expires in ${minutes} minutes.</p>
      <div style="margin:0 0 8px;padding:16px;border:1px dashed #a1a1aa;border-radius:6px;background:#fafafa;text-align:center">
        <span style="font-family:'Courier New',monospace;font-size:32px;font-weight:bold;letter-spacing:6px;user-select:all;-webkit-user-select:all">${escape(code)}</span>
      </div>
      <p style="margin:0;font-size:12px;color:#71717a">Tap or click the code once to select it.</p>`),
});

/** Sent instead of a code when someone tries to register an email that already has an account. */
const sendAlreadyRegistered = (email) => send({
  to: email,
  subject: `${APP_NAME}: sign-up attempt`,
  text: `Someone tried to create a ${APP_NAME} account with this email, but you already have one. Log in, or use "Forgot password" if you need to.`,
  html: layout('You already have an account', `
      <p style="margin:0">Someone tried to create an account with this email, but you already have one.
      Log in, or use "Forgot password" if you need to.</p>`),
});

const sendPasswordResetEmail = (email, resetToken) => {
  const base = process.env.PASSWORD_RESET_URL || `${process.env.CLIENT_URL || 'http://localhost:5173'}/reset-password`;
  const link = `${base}?token=${encodeURIComponent(resetToken)}`;
  return send({
    to: email,
    subject: `${APP_NAME}: reset your password`,
    text: `Reset your password with this link:\n\n${link}\n\nIt can be used once.`,
    html: layout('Reset your password', `
      <p style="margin:0 0 16px">Click the button to choose a new password. The link can be used once.</p>
      <p style="margin:0"><a href="${escape(link)}" style="display:inline-block;padding:12px 20px;background:#18181b;color:#ffffff;border-radius:6px;text-decoration:none">Reset password</a></p>`),
  });
};

module.exports = { sendVerificationCode, sendAlreadyRegistered, sendPasswordResetEmail, mailConfigured: Boolean(BREVO_API_KEY) };
