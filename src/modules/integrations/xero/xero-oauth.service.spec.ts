import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { XeroOAuthService } from './xero-oauth.service';

const mockConfig = (overrides: Record<string, string> = {}) => ({
  get: jest.fn((key: string) => {
    const map: Record<string, string> = {
      'integrations.xero.clientId': 'test-client-id',
      'integrations.xero.clientSecret': 'test-client-secret',
      'integrations.xero.redirectUri': 'https://example.com/callback',
      ...overrides,
    };
    return map[key];
  }),
});

describe('XeroOAuthService', () => {
  let service: XeroOAuthService;
  let configService: ReturnType<typeof mockConfig>;

  beforeEach(async () => {
    configService = mockConfig();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        XeroOAuthService,
        { provide: ConfigService, useValue: configService },
      ],
    }).compile();
    service = module.get<XeroOAuthService>(XeroOAuthService);
  });

  describe('generatePkce', () => {
    it('returns a codeVerifier and codeChallenge', () => {
      const { codeVerifier, codeChallenge } = service.generatePkce();
      expect(typeof codeVerifier).toBe('string');
      expect(codeVerifier.length).toBeGreaterThan(43);
      expect(typeof codeChallenge).toBe('string');
      expect(codeChallenge.length).toBeGreaterThan(0);
    });

    it('produces unique pairs on each call', () => {
      const a = service.generatePkce();
      const b = service.generatePkce();
      expect(a.codeVerifier).not.toBe(b.codeVerifier);
      expect(a.codeChallenge).not.toBe(b.codeChallenge);
    });
  });

  describe('exchangeCodeForTokens', () => {
    it('returns tokens on success', async () => {
      const mockTokens = {
        access_token: 'access_abc',
        refresh_token: 'refresh_xyz',
        expires_in: 1800,
      };
      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: jest.fn().mockResolvedValue(mockTokens),
      } as unknown as Response);

      const result = await service.exchangeCodeForTokens('auth-code', 'verifier');
      expect(result.access_token).toBe('access_abc');
      expect(result.refresh_token).toBe('refresh_xyz');
      expect(result.expires_in).toBe(1800);
    });

    it('throws when Xero returns 400', async () => {
      global.fetch = jest.fn().mockResolvedValue({
        ok: false,
        status: 400,
        json: jest.fn().mockResolvedValue({
          error: 'invalid_grant',
          error_description: 'Authorization code expired',
        }),
      } as unknown as Response);

      await expect(
        service.exchangeCodeForTokens('bad-code', 'verifier'),
      ).rejects.toThrow('Authorization code expired');
    });
  });

  describe('buildAuthorizeUrl', () => {
    it('includes required OAuth params', () => {
      const url = service.buildAuthorizeUrl('state-token', 'challenge-abc');
      expect(url).toContain('response_type=code');
      expect(url).toContain('client_id=test-client-id');
      expect(url).toContain('state=state-token');
      expect(url).toContain('code_challenge=challenge-abc');
      expect(url).toContain('code_challenge_method=S256');
    });
  });
});
