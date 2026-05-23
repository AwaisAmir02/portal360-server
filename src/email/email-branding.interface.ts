/**
 * Resolved branding context used to render all outgoing emails.
 * Produced by {@link BrandingService} and consumed by {@link EmailService} template wrappers.
 */
export interface EmailBranding {
  /** Display name of the organization (tradingName ?? name ?? 'Portal360'). */
  organizationName: string;

  /** Absolute HTTPS URL to the organization logo, or null when none is configured. */
  organizationLogoUrl: string | null;

  /**
   * Hex colour used for CTA buttons and accent elements.
   * Falls back to Portal 360 indigo (#4f46e5) when no tenant branding exists.
   */
  primaryColor: string;

  /** Single-line footer attribution text rendered at the bottom of every email. */
  footerLine: string;

  /**
   * True when a real tenant record was found and used.
   * False indicates Portal 360 platform defaults are in use.
   */
  isCustom: boolean;
}
