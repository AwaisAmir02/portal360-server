/** Values stored on User.signupAuthProvider */
export const SIGNUP_AUTH_PROVIDER = {
  GOOGLE: 'GOOGLE',
  XERO: 'XERO',
  EMAIL: 'EMAIL',
} as const;

export type SignupAuthProvider =
  (typeof SIGNUP_AUTH_PROVIDER)[keyof typeof SIGNUP_AUTH_PROVIDER];

export function normalizeSignupAuthProvider(
  raw?: string | null,
): SignupAuthProvider | null {
  const v = raw?.trim().toUpperCase();
  if (v === SIGNUP_AUTH_PROVIDER.GOOGLE) return SIGNUP_AUTH_PROVIDER.GOOGLE;
  if (v === SIGNUP_AUTH_PROVIDER.XERO) return SIGNUP_AUTH_PROVIDER.XERO;
  if (v === SIGNUP_AUTH_PROVIDER.EMAIL) return SIGNUP_AUTH_PROVIDER.EMAIL;
  return null;
}

export function accountExistsMessage(
  provider: SignupAuthProvider,
): string {
  if (provider === SIGNUP_AUTH_PROVIDER.GOOGLE) {
    return 'This email is already linked to Google sign-in. Use Continue with Google on the sign-in page.';
  }
  if (provider === SIGNUP_AUTH_PROVIDER.EMAIL) {
    return 'This email is already registered. Sign in with your email and password.';
  }
  if (provider === SIGNUP_AUTH_PROVIDER.XERO) {
    return 'This email is already linked to Xero sign-in. Use Continue with Xero to sign in.';
  }
  return 'This email is already registered. Sign in with your existing method.';
}
