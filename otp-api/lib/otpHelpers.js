const crypto = require('crypto');
const nodemailer = require('nodemailer');

const OTP_COLLECTION = 'emailOtps';
const USERS_COLLECTION = 'users';
const OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes
const OTP_COOLDOWN_MS = 60 * 1000; // 60 seconds
const OTP_MAX_ATTEMPTS = 5;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept');
}

function normalizeEmail(raw) {
  return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
}

function hashOtp(otp, salt) {
  return crypto.createHmac('sha256', salt).update(otp).digest('hex');
}

function constantTimeHexEquals(a, b) {
  try {
    const bufA = Buffer.from(a, 'hex');
    const bufB = Buffer.from(b, 'hex');
    if (bufA.length === 0 || bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
  } catch {
    return false;
  }
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function sendOtpEmailViaSmtp(toEmail, fullName, otpCode) {
  const smtpHost = process.env.SMTP_HOST?.trim();
  const smtpUser = process.env.SMTP_USER?.trim();
  const smtpPass = process.env.SMTP_PASS?.replace(/\s+/g, '').trim();

  if (!smtpHost || !smtpUser || !smtpPass) {
    const configError = new Error(
      'SMTP email delivery is not configured. Set SMTP_HOST, SMTP_USER, and SMTP_PASS in Vercel Environment Variables.',
    );
    configError.code = 'MAIL_NOT_CONFIGURED';
    throw configError;
  }

  const port = Number(process.env.SMTP_PORT || '465');
  // Port 465 always requires implicit TLS (secure: true); port 587 uses STARTTLS (secure: false)
  const secure =
    port === 465
      ? true
      : process.env.SMTP_SECURE
        ? process.env.SMTP_SECURE === 'true'
        : false;
  const fromAddress =
    process.env.MAIL_FROM?.trim() ||
    process.env.SMTP_FROM?.trim() ||
    `ProcrastiStop <${smtpUser}>`;
  const safeName = escapeHtml(fullName || 'there');

  const transporter = nodemailer.createTransport({
    host: smtpHost,
    port,
    secure,
    auth: {
      user: smtpUser,
      pass: smtpPass,
    },
  });

  const subject = 'Your ProcrastiStop verification code';
  const textBody = [
    `Hi ${fullName || 'there'},`,
    '',
    `Your 6-digit ProcrastiStop verification code is: ${otpCode}`,
    '',
    'This code expires in 10 minutes and allows up to 5 verification attempts.',
    'If you did not request a ProcrastiStop account, you can safely ignore this email.',
  ].join('\n');

  const htmlBody = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #071b18; color: #f3f7f4; padding: 32px 20px;">
      <div style="max-width: 480px; margin: 0 auto; background: #0d2b24; border: 1px solid rgba(255,255,255,0.12); border-radius: 18px; padding: 28px;">
        <p style="margin: 0 0 8px; color: #55dda0; font-size: 12px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase;">
          ProcrastiStop Verification
        </p>
        <h1 style="margin: 0 0 12px; font-size: 22px; color: #ffffff;">Verify your email address</h1>
        <p style="margin: 0 0 20px; font-size: 14px; line-height: 1.5; color: #c7d9d0;">
          Hi ${safeName}, enter the 6-digit code below in the ProcrastiStop app to finish creating your account.
        </p>
        <div style="background: rgba(85,221,160,0.12); border: 1px solid rgba(85,221,160,0.35); border-radius: 14px; padding: 18px; text-align: center; margin-bottom: 20px;">
          <span style="font-size: 32px; font-weight: 800; letter-spacing: 8px; color: #ffffff;">${otpCode}</span>
        </div>
        <p style="margin: 0; font-size: 12px; line-height: 1.5; color: #90aba0;">
          This code expires in 10 minutes. Never share this code with anyone.
        </p>
      </div>
    </div>
  `;

  await transporter.sendMail({
    from: fromAddress,
    to: toEmail,
    subject,
    text: textBody,
    html: htmlBody,
  });
}

module.exports = {
  OTP_COLLECTION,
  USERS_COLLECTION,
  OTP_TTL_MS,
  OTP_COOLDOWN_MS,
  OTP_MAX_ATTEMPTS,
  EMAIL_REGEX,
  setCorsHeaders,
  normalizeEmail,
  hashOtp,
  constantTimeHexEquals,
  sendOtpEmailViaSmtp,
};
