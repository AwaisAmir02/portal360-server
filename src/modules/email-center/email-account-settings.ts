import { BadRequestException } from '@nestjs/common';
import { EmailSyncTimeframe } from '@prisma/client';

export type EmailAccountSettingsInput = {
  syncTimeframe?: EmailSyncTimeframe;
  syncFromDate?: string | Date | null;
  saveAttachments?: boolean;
  orgVisible?: boolean;
  orgVisibleClientMapped?: boolean;
  allowOrgSend?: boolean;
};

export function resolveSyncFromDate(
  timeframe: EmailSyncTimeframe,
  rawCustomDate?: string | Date | null,
): Date | null {
  const now = new Date();
  if (timeframe === EmailSyncTimeframe.FULL) return null;
  if (timeframe === EmailSyncTimeframe.LAST_12_MONTHS) {
    now.setMonth(now.getMonth() - 12);
    return now;
  }
  if (timeframe === EmailSyncTimeframe.LAST_2_YEARS) {
    now.setFullYear(now.getFullYear() - 2);
    return now;
  }
  if (timeframe === EmailSyncTimeframe.LAST_3_YEARS) {
    now.setFullYear(now.getFullYear() - 3);
    return now;
  }

  if (!rawCustomDate) {
    throw new BadRequestException('Custom sync date is required');
  }
  const parsed = rawCustomDate instanceof Date ? rawCustomDate : new Date(rawCustomDate);
  if (Number.isNaN(parsed.getTime())) {
    throw new BadRequestException('Custom sync date is invalid');
  }
  return parsed;
}

export function normalizeEmailAccountSettings(
  input: EmailAccountSettingsInput,
): {
  syncTimeframe: EmailSyncTimeframe;
  syncFromDate: Date | null;
  saveAttachments: boolean;
  orgVisible: boolean;
  orgVisibleClientMapped: boolean;
  allowOrgSend: boolean;
} {
  const syncTimeframe = input.syncTimeframe ?? EmailSyncTimeframe.LAST_12_MONTHS;
  const orgVisible = input.orgVisible ?? false;

  return {
    syncTimeframe,
    syncFromDate: resolveSyncFromDate(syncTimeframe, input.syncFromDate),
    saveAttachments: input.saveAttachments ?? false,
    orgVisible,
    orgVisibleClientMapped: orgVisible ? false : (input.orgVisibleClientMapped ?? false),
    allowOrgSend: input.allowOrgSend ?? false,
  };
}

export function emailAccountSettingsCreateData(
  input: EmailAccountSettingsInput,
): ReturnType<typeof normalizeEmailAccountSettings> {
  return normalizeEmailAccountSettings(input);
}

export function emailAccountSettingsUpdateData(
  input: EmailAccountSettingsInput,
): ReturnType<typeof normalizeEmailAccountSettings> {
  return normalizeEmailAccountSettings(input);
}
