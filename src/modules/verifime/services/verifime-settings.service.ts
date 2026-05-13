import { Injectable } from '@nestjs/common';
import { VerifimeFrequency } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { VerifimeService } from './verifime.service';
import type { AuthenticatedUser } from '../../../common/interfaces/authenticated-user.interface';
import type { UpsertSettingsDto } from '../dto/settings.dto';

const FREQUENCY_MAP: Record<string, VerifimeFrequency> = {
  one_time: VerifimeFrequency.ONE_TIME,
  yearly: VerifimeFrequency.YEARLY,
  every_2_years: VerifimeFrequency.EVERY_2_YEARS,
};

@Injectable()
export class VerifimeSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly core: VerifimeService,
  ) {}

  async getSettings(actor: AuthenticatedUser) {
    const clientId = this.core.requireClientId(actor);
    const settings = await this.prisma.verifimeSettings.findUnique({ where: { clientId } });
    if (!settings) {
      return {
        verificationFrequency: 'yearly',
        autoRunChecks: false,
        defaultChecks: [],
        favoriteChecks: [],
      };
    }
    return {
      ...settings,
      verificationFrequency: settings.verificationFrequency.toLowerCase(),
    };
  }

  async upsertSettings(actor: AuthenticatedUser, dto: UpsertSettingsDto) {
    const clientId = this.core.requireClientId(actor);
    await this.core.requireActiveConnection(clientId);

    const freq = dto.verificationFrequency
      ? FREQUENCY_MAP[dto.verificationFrequency] ?? VerifimeFrequency.YEARLY
      : undefined;

    const settings = await this.prisma.verifimeSettings.upsert({
      where: { clientId },
      create: {
        clientId,
        userId: actor.userId,
        verificationFrequency: freq ?? VerifimeFrequency.YEARLY,
        autoRunChecks: dto.autoRunChecks ?? false,
        defaultChecks: dto.defaultChecks ?? [],
        favoriteChecks: dto.favoriteChecks ?? [],
      },
      update: {
        ...(freq !== undefined ? { verificationFrequency: freq } : {}),
        ...(dto.autoRunChecks !== undefined ? { autoRunChecks: dto.autoRunChecks } : {}),
        ...(dto.defaultChecks !== undefined ? { defaultChecks: dto.defaultChecks } : {}),
        ...(dto.favoriteChecks !== undefined ? { favoriteChecks: dto.favoriteChecks } : {}),
      },
    });

    return { ...settings, verificationFrequency: settings.verificationFrequency.toLowerCase() };
  }
}
