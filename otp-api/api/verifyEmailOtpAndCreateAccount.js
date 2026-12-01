const { getFirebaseAdmin } = require('../lib/firebaseAdmin');
const {
  OTP_COLLECTION,
  USERS_COLLECTION,
  OTP_MAX_ATTEMPTS,
  EMAIL_REGEX,
  setCorsHeaders,
  normalizeEmail,
  hashOtp,
  constantTimeHexEquals,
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
    const otp = typeof body.otp === 'string' ? body.otp.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : '';
    const acceptedTerms = body.acceptedTerms === true;

    if (!acceptedTerms) {
      return res.status(400).json({ error: 'You must agree to the Terms & Conditions to continue.' });
    }
    if (!EMAIL_REGEX.test(email)) {
      return res.status(400).json({ error: 'Enter a valid email address.' });
    }
    if (!fullName) {
      return res.status(400).json({ error: 'Full name is required.' });
    }
    if (password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    }
    if (!/^\d{6}$/.test(otp)) {
      return res.status(400).json({ error: 'Enter the 6-digit verification code sent to your email.' });
    }

    const { auth, db, FieldValue } = getFirebaseAdmin();
    const otpRef = db.collection(OTP_COLLECTION).doc(email);

    const outcome = await db.runTransaction(async (tx) => {
      const snap = await tx.get(otpRef);
      if (!snap.exists) {
        return { status: 'missing' };
      }

      const data = snap.data() || {};
      const nowMs = Date.now();
      const maxAttempts = data.maxAttempts || OTP_MAX_ATTEMPTS;

      if (!data.expiresAt || data.expiresAt.toMillis() < nowMs) {
        tx.delete(otpRef);
        return { status: 'expired' };
      }

      if ((data.attempts || 0) >= maxAttempts) {
        tx.delete(otpRef);
        return { status: 'locked' };
      }

      const candidateHash = hashOtp(otp, data.salt);
      const isMatch = constantTimeHexEquals(candidateHash, data.otpHash);

      if (!isMatch) {
        const nextAttempts = (data.attempts || 0) + 1;
        if (nextAttempts >= maxAttempts) {
          tx.delete(otpRef);
          return { status: 'locked' };
        }
        tx.update(otpRef, { attempts: nextAttempts });
        return { status: 'invalid', remainingAttempts: maxAttempts - nextAttempts };
      }

      // Immediately delete OTP document on successful verification
      tx.delete(otpRef);
      return { status: 'verified' };
    });

    if (outcome.status === 'missing') {
      return res.status(400).json({ error: 'No active verification code found. Request a new code.' });
    }
    if (outcome.status === 'expired') {
      return res.status(400).json({ error: 'Verification code expired. Request a new code.' });
    }
    if (outcome.status === 'locked') {
      return res.status(429).json({
        error: 'Too many failed attempts. Please request a new 6-digit verification code.',
      });
    }
    if (outcome.status === 'invalid') {
      return res.status(400).json({
        error: `Incorrect verification code. ${outcome.remainingAttempts} attempt${outcome.remainingAttempts === 1 ? '' : 's'} remaining.`,
        remainingAttempts: outcome.remainingAttempts,
      });
    }

    // Create verified Firebase Auth user & Firestore profile (never storing plaintext password)
    let createdUid = null;
    try {
      const userRecord = await auth.createUser({
        email,
        password,
        displayName: fullName,
        emailVerified: true,
      });
      createdUid = userRecord.uid;

      await db.collection(USERS_COLLECTION).doc(userRecord.uid).set({
        displayName: fullName,
        email,
        role: 'user',
        emailVerified: true,
        acceptedTermsAt: FieldValue.serverTimestamp(),
        blockedAppPackages: [],
        createdAt: FieldValue.serverTimestamp(),
        lastLoginAt: FieldValue.serverTimestamp(),
      });

      return res.status(201).json({
        ok: true,
        uid: userRecord.uid,
        email,
        displayName: fullName,
        emailVerified: true,
      });
    } catch (err) {
      if (createdUid) {
        await auth.deleteUser(createdUid).catch(() => undefined);
      }
      if (err && err.code === 'auth/email-already-exists') {
        return res.status(409).json({
          error: 'An account with this email already exists. Please sign in instead.',
        });
      }
      return res.status(500).json({
        error: 'Unable to finalize account creation. Please try again.',
      });
    }
  } catch (err) {
    return res.status(500).json({
      error: err instanceof Error ? err.message : 'Unable to verify code right now.',
    });
  }
};
