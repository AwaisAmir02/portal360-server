/**
 * Password rotation helpers shared between auth flows and the user/me responses.
 *
 * - `mustChangePassword` flag forces a change-password modal on next login.
 * - `passwordChangedAt` tracks when the hash was last rotated; when it is
 *   older than `PASSWORD_MAX_AGE_DAYS` the modal also fires.
 *
 * Adjust `PASSWORD_MAX_AGE_DAYS` here to change rotation cadence.
 */

export const PASSWORD_MAX_AGE_DAYS = 90;

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

export type PasswordRotationFields = {
  passwordChangedAt: Date | null;
  mustChangePassword: boolean;
};

/** True when the next request should be blocked behind a change-password modal. */
export function isPasswordRotationDue(user: PasswordRotationFields): boolean {
  if (user.mustChangePassword) return true;
  if (!user.passwordChangedAt) return true;
  const ageMs = Date.now() - new Date(user.passwordChangedAt).getTime();
  return ageMs > PASSWORD_MAX_AGE_DAYS * ONE_DAY_MS;
}

/**
 * Days remaining until the next forced rotation — clamped to 0 when overdue.
 * Useful for surfacing a soft warning to the user.
 */
export function passwordDaysRemaining(user: PasswordRotationFields): number {
  if (user.mustChangePassword || !user.passwordChangedAt) return 0;
  const ageMs = Date.now() - new Date(user.passwordChangedAt).getTime();
  const remainingMs = PASSWORD_MAX_AGE_DAYS * ONE_DAY_MS - ageMs;
  return Math.max(0, Math.ceil(remainingMs / ONE_DAY_MS));
}
