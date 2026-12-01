import { getOtpApiBaseUrl } from './config';

export interface RequestEmailOtpResponse {
  ok: true;
  expiresInSeconds: number;
  cooldownSeconds: number;
}

export interface VerifyEmailOtpPayload {
  email: string;
  otp: string;
  password: string;
  fullName: string;
  acceptedTerms: boolean;
}

export interface VerifyEmailOtpResponse {
  ok: true;
  uid: string;
  email: string;
  displayName: string;
  emailVerified: true;
}

export class OtpServiceError extends Error {
  status: number;
  retryAfterSeconds?: number;
  remainingAttempts?: number;

  constructor(
    message: string,
    status: number,
    meta?: { retryAfterSeconds?: number; remainingAttempts?: number },
  ) {
    super(message);
    this.name = 'OtpServiceError';
    this.status = status;
    this.retryAfterSeconds = meta?.retryAfterSeconds;
    this.remainingAttempts = meta?.remainingAttempts;
  }
}

async function postJson<TResponse>(endpointPath: string, body: Record<string, unknown>): Promise<TResponse> {
  const baseUrl = getOtpApiBaseUrl();
  const url = `${baseUrl}/${endpointPath.replace(/^\/+/, '')}`;

  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(body),
    });
  } catch {
    throw new OtpServiceError(
      'Unable to reach the verification server. Check your internet connection and EXPO_PUBLIC_OTP_API_URL.',
      0,
    );
  }

  let data: Record<string, unknown> = {};
  try {
    data = (await response.json()) as Record<string, unknown>;
  } catch {
    data = {};
  }

  if (!response.ok) {
    const message =
      typeof data.error === 'string' && data.error.trim().length > 0
        ? data.error
        : `Verification request failed (HTTP ${response.status}).`;
    throw new OtpServiceError(message, response.status, {
      retryAfterSeconds:
        typeof data.retryAfterSeconds === 'number' ? data.retryAfterSeconds : undefined,
      remainingAttempts:
        typeof data.remainingAttempts === 'number' ? data.remainingAttempts : undefined,
    });
  }

  return data as unknown as TResponse;
}

export async function requestEmailOtp(
  email: string,
  fullName: string,
): Promise<RequestEmailOtpResponse> {
  return postJson<RequestEmailOtpResponse>('requestEmailOtp', {
    email: email.trim().toLowerCase(),
    fullName: fullName.trim(),
  });
}

export async function verifyEmailOtpAndCreateAccount(
  payload: VerifyEmailOtpPayload,
): Promise<VerifyEmailOtpResponse> {
  return postJson<VerifyEmailOtpResponse>('verifyEmailOtpAndCreateAccount', {
    email: payload.email.trim().toLowerCase(),
    otp: payload.otp.trim(),
    password: payload.password,
    fullName: payload.fullName.trim(),
    acceptedTerms: payload.acceptedTerms === true,
  });
}
