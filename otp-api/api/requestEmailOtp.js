const crypto = require('crypto');
const { getFirebaseAdmin } = require('../lib/firebaseAdmin');
const {
  OTP_COLLECTION,
  OTP_TTL_MS,
  OTP_COOLDOWN_MS,
  OTP_MAX_ATTEMPTS,
  EMAIL_REGEX,
  setCorsHeaders,
  normalizeEmail,
  hashOtp,
  sendOtpEmailViaSmtp,
} = require('../lib/otpHelpers');

module.exports = async function handler(req, res) {
  setCorsHeaders(res);

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed.' });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    const email = normalizeEmail(body.email);
    const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : '';

    if (!EMAIL_REGEX.test(email)) {
      return res.status(400).json({ error: 'Enter a valid email address.' });
    }
    if (!fullName) {
      return res.status(400).json({ error: 'Full name is required.' });
    }

    const { auth, db, FieldValue, Timestamp } = getFirebaseAdmin();

    // Prevent issuing OTP for an already-registered email
    try {
      await auth.getUserByEmail(email);
      return res.status(409).json({
        error: 'An account with this email already exists. Please sign in instead.',
      });
    } catch (err) {
      if (err && err.code && err.code !== 'auth/user-not-found') {
        return res.status(500).json({ error: 'Unable to validate account availability.' });
      }
    }

    const otpRef = db.collection(OTP_COLLECTION).doc(email);
    const nowMs = Date.now();
    const existingSnap = await otpRef.get();

    if (existingSnap.exists) {
      const existing = existingSnap.data() || {};
      const lastSentMs = existing.lastSentAt?.toMillis?.() ?? 0;
      const elapsed = nowMs - lastSentMs;
      if (elapsed < OTP_COOLDOWN_MS) {
        const retryAfterSeconds = Math.max(1, Math.ceil((OTP_COOLDOWN_MS - elapsed) / 1000));
        return res.status(429).json({
          error: `Please wait ${retryAfterSeconds}s before requesting another code.`,
          retryAfterSeconds,
        });
      }
    }

    const otpCode = crypto.randomInt(100000, 1000000).toString();
    const salt = crypto.randomBytes(16).toString('hex');
    const otpHash = hashOtp(otpCode, salt);

    await otpRef.set({
      email,
      otpHash,
      salt,
      expiresAt: Timestamp.fromMillis(nowMs + OTP_TTL_MS),
      attempts: 0,
      maxAttempts: OTP_MAX_ATTEMPTS,
      createdAt: FieldValue.serverTimestamp(),
      lastSentAt: Timestamp.fromMillis(nowMs),
    });

    try {
      await sendOtpEmailViaSmtp(email, fullName, otpCode);
    } catch (err) {
      await otpRef.delete().catch(() => undefined);
      if (err && err.code === 'MAIL_NOT_CONFIGURED') {
        return res.status(503).json({
          error:
            'SMTP email delivery is not configured on the server. Add SMTP_HOST, SMTP_USER, and SMTP_PASS in Vercel Environment Variables.',
        });
      }
      return res.status(502).json({
        error: 'Unable to send verification email right now. Check your SMTP settings and try again.',
      });
    }

    return res.status(200).json({
      ok: true,
      expiresInSeconds: OTP_TTL_MS / 1000,
      cooldownSeconds: OTP_COOLDOWN_MS / 1000,
    });
  } catch (err) {
    return res.status(500).json({
      error: err instanceof Error ? err.message : 'Unable to send verification code.',
    });
  }
};
