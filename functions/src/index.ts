import * as crypto from 'crypto';
import * as admin from 'firebase-admin';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { onRequest } from 'firebase-functions/v2/https';
import * as nodemailer from 'nodemailer';

if (!admin.apps.length) {
  admin.initializeApp();
}

const db = admin.firestore();

const OTP_COLLECTION = 'emailOtps';
const USERS_COLLECTION = 'users';
const OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes
const OTP_COOLDOWN_MS = 60 * 1000; // 60 seconds
const OTP_MAX_ATTEMPTS = 5;

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface OtpDocument {
  email: string;
  otpHash: string;
  salt: string;
  expiresAt: Timestamp;
  attempts: number;
  maxAttempts: number;
  lastSentAt: Timestamp;
}

function normalizeEmail(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
}

function hashOtp(otp: string, salt: string): string {
  return crypto.createHmac('sha256', salt).update(otp).digest('hex');
}

function constantTimeHexEquals(a: string, b: string): boolean {
  try {
    const bufA = Buffer.from(a, 'hex');
    const bufB = Buffer.from(b, 'hex');
    if (bufA.length === 0 || bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
  } catch {
    return false;
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function sendOtpEmail(toEmail: string, fullName: string, otpCode: string): Promise<void> {
  const safeName = escapeHtml(fullName || 'there');
  const fromAddress = process.env.MAIL_FROM || 'ProcrastiStop <no-reply@procrastistop.app>';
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

  const smtpHost = process.env.SMTP_HOST?.trim();
  const smtpUser = process.env.SMTP_USER?.trim();
  const smtpPass = process.env.SMTP_PASS?.trim();
  if (smtpHost && smtpUser && smtpPass) {
    const port = Number(process.env.SMTP_PORT || '465');
    const secure = process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : port === 465;
    const transporter = nodemailer.createTransport({
      host: smtpHost,
      port,
      secure,
      auth: {
        user: smtpUser,
        pass: smtpPass,
      },
    });
    await transporter.sendMail({
      from: fromAddress,
      to: toEmail,
      subject,
      text: textBody,
      html: htmlBody,
    });
    return;
  }

  const configError = new Error(
    'SMTP email delivery is not configured. Set SMTP_HOST, SMTP_USER, and SMTP_PASS.',
  );
  (configError as Error & { code?: string }).code = 'MAIL_NOT_CONFIGURED';
  throw configError;
}

export const requestEmailOtp = onRequest(
  {
    region: 'us-central1',
    cors: true,
    maxInstances: 10,
  },
  async (req, res) => {
    if (req.method !== 'POST') {
      res.status(405).json({ error: 'Method not allowed.' });
      return;
    }

    const email = normalizeEmail(req.body?.email);
    const fullName = typeof req.body?.fullName === 'string' ? req.body.fullName.trim() : '';

    if (!EMAIL_REGEX.test(email)) {
      res.status(400).json({ error: 'Enter a valid email address.' });
      return;
    }
    if (!fullName) {
      res.status(400).json({ error: 'Full name is required.' });
      return;
    }

    // Prevent issuing OTP for an already-registered email
    try {
      await admin.auth().getUserByEmail(email);
      res.status(409).json({
        error: 'An account with this email already exists. Please sign in instead.',
      });
      return;
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code;
      if (code && code !== 'auth/user-not-found') {
        res.status(500).json({ error: 'Unable to validate account availability.' });
        return;
      }
    }

    const otpRef = db.collection(OTP_COLLECTION).doc(email);
    const nowMs = Date.now();

    const existingSnap = await otpRef.get();
    if (existingSnap.exists) {
      const existing = existingSnap.data() as Partial<OtpDocument>;
      const lastSentMs = existing.lastSentAt?.toMillis?.() ?? 0;
      const elapsed = nowMs - lastSentMs;
      if (elapsed < OTP_COOLDOWN_MS) {
        const retryAfterSeconds = Math.max(1, Math.ceil((OTP_COOLDOWN_MS - elapsed) / 1000));
        res.status(429).json({
          error: `Please wait ${retryAfterSeconds}s before requesting another code.`,
          retryAfterSeconds,
        });
        return;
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
      await sendOtpEmail(email, fullName, otpCode);
    } catch (err: unknown) {
      await otpRef.delete().catch(() => undefined);
      const code = (err as { code?: string })?.code;
      if (code === 'MAIL_NOT_CONFIGURED') {
        res.status(503).json({
          error:
            'SMTP email delivery is not configured on the backend. Add SMTP_HOST, SMTP_USER, and SMTP_PASS.',
        });
        return;
      }
      res.status(502).json({
        error: 'Unable to send verification email right now. Please try again shortly.',
      });
      return;
    }

    res.status(200).json({
      ok: true,
      expiresInSeconds: OTP_TTL_MS / 1000,
      cooldownSeconds: OTP_COOLDOWN_MS / 1000,
    });
  },
);

export const verifyEmailOtpAndCreateAccount = onRequest(
  {
    region: 'us-central1',
    cors: true,
    maxInstances: 10,
  },
  async (req, res) => {
    if (req.method !== 'POST') {
      res.status(405).json({ error: 'Method not allowed.' });
      return;
    }

    const email = normalizeEmail(req.body?.email);
    const otp = typeof req.body?.otp === 'string' ? req.body.otp.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const fullName = typeof req.body?.fullName === 'string' ? req.body.fullName.trim() : '';
    const acceptedTerms = req.body?.acceptedTerms === true;

    if (!acceptedTerms) {
      res.status(400).json({ error: 'You must agree to the Terms & Conditions to continue.' });
      return;
    }
    if (!EMAIL_REGEX.test(email)) {
      res.status(400).json({ error: 'Enter a valid email address.' });
      return;
    }
    if (!fullName) {
      res.status(400).json({ error: 'Full name is required.' });
      return;
    }
    if (password.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters.' });
      return;
    }
    if (!/^\d{6}$/.test(otp)) {
      res.status(400).json({ error: 'Enter the 6-digit verification code sent to your email.' });
      return;
    }

    const otpRef = db.collection(OTP_COLLECTION).doc(email);
    type TxOutcome =
      | { status: 'missing' }
      | { status: 'expired' }
      | { status: 'locked' }
      | { status: 'invalid'; remainingAttempts: number }
      | { status: 'verified' };

    const outcome: TxOutcome = await db.runTransaction(async (tx) => {
      const snap = await tx.get(otpRef);
      if (!snap.exists) {
        return { status: 'missing' };
      }

      const data = snap.data() as OtpDocument;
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

      // Immediately delete OTP document on successful match
      tx.delete(otpRef);
      return { status: 'verified' };
    });

    if (outcome.status === 'missing') {
      res.status(400).json({ error: 'No active verification code found. Request a new code.' });
      return;
    }
    if (outcome.status === 'expired') {
      res.status(400).json({ error: 'Verification code expired. Request a new code.' });
      return;
    }
    if (outcome.status === 'locked') {
      res.status(429).json({
        error: 'Too many failed attempts. Please request a new 6-digit verification code.',
      });
      return;
    }
    if (outcome.status === 'invalid') {
      res.status(400).json({
        error: `Incorrect verification code. ${outcome.remainingAttempts} attempt${outcome.remainingAttempts === 1 ? '' : 's'} remaining.`,
        remainingAttempts: outcome.remainingAttempts,
      });
      return;
    }

    // Create verified Firebase Auth user & Firestore user profile (never storing plaintext password)
    let createdUid: string | null = null;
    try {
      const userRecord = await admin.auth().createUser({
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

      res.status(201).json({
        ok: true,
        uid: userRecord.uid,
        email,
        displayName: fullName,
        emailVerified: true,
      });
    } catch (err: unknown) {
      if (createdUid) {
        await admin.auth().deleteUser(createdUid).catch(() => undefined);
      }
      const code = (err as { code?: string })?.code;
      if (code === 'auth/email-already-exists') {
        res.status(409).json({
          error: 'An account with this email already exists. Please sign in instead.',
        });
        return;
      }
      res.status(500).json({
        error: 'Unable to finalize account creation. Please try again.',
      });
    }
  },
);
