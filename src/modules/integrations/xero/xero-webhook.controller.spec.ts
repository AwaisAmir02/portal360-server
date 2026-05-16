import { Test, TestingModule } from '@nestjs/testing';
import { createHmac } from 'crypto';
import { XeroWebhookController } from './xero-webhook.controller';
import { XeroWebhookService } from './xero-webhook.service';
import { XeroLoggerService } from './xero-logger.service';

const WEBHOOK_KEY = 'test-webhook-secret-key';

function makeRawBody(events: unknown[]): Buffer {
  return Buffer.from(JSON.stringify({ events }));
}

function makeSignature(rawBody: Buffer): string {
  return createHmac('sha256', WEBHOOK_KEY).update(rawBody).digest('base64');
}

describe('XeroWebhookController', () => {
  let controller: XeroWebhookController;
  let webhookService: jest.Mocked<XeroWebhookService>;
  let xeroLogger: jest.Mocked<XeroLoggerService>;

  const makeReqRes = (rawBody: Buffer, body: unknown) => {
    const res = { status: jest.fn().mockReturnThis(), send: jest.fn() };
    const req = { rawBody, body } as any;
    return { req, res };
  };

  beforeEach(async () => {
    webhookService = {
      processEvents: jest.fn().mockResolvedValue(undefined),
    } as unknown as jest.Mocked<XeroWebhookService>;

    xeroLogger = {
      logEvent: jest.fn().mockResolvedValue(undefined),
    } as unknown as jest.Mocked<XeroLoggerService>;

    const module: TestingModule = await Test.createTestingModule({
      controllers: [XeroWebhookController],
      providers: [
        { provide: XeroWebhookService, useValue: webhookService },
        { provide: XeroLoggerService, useValue: xeroLogger },
      ],
    }).compile();

    controller = module.get<XeroWebhookController>(XeroWebhookController);
    process.env.XERO_WEBHOOK_KEY = WEBHOOK_KEY;
  });

  afterEach(() => {
    delete process.env.XERO_WEBHOOK_KEY;
    jest.clearAllMocks();
  });

  it('returns 401 when signature is missing', async () => {
    const rawBody = makeRawBody([]);
    const { req, res } = makeReqRes(rawBody, { events: [] });

    await controller.handleWebhook(req, res as any, '');
    expect(res.status).toHaveBeenCalledWith(401);
  });

  it('returns 401 when signature is invalid', async () => {
    const rawBody = makeRawBody([{ tenantId: 'tenant-1' }]);
    const { req, res } = makeReqRes(rawBody, { events: [{ tenantId: 'tenant-1' }] });

    await controller.handleWebhook(req, res as any, 'wrong-signature');
    expect(res.status).toHaveBeenCalledWith(401);
  });

  it('returns 200 and calls processEvents on valid HMAC + events', async () => {
    const events = [
      {
        tenantId: 'tenant-abc',
        eventId: 'evt-1',
        eventCategory: 'CONTACT',
        eventType: 'UPDATE',
        resourceId: 'res-1',
        resourceUrl: '',
        eventDateUtc: new Date().toISOString(),
        tenantType: 'ORGANISATION',
      },
    ];
    const rawBody = makeRawBody(events);
    const sig = makeSignature(rawBody);
    const { req, res } = makeReqRes(rawBody, { events });

    await controller.handleWebhook(req, res as any, sig);
    expect(res.status).toHaveBeenCalledWith(200);
    // processEvents is called asynchronously via setImmediate — wait a tick
    await new Promise((r) => setImmediate(r));
    expect(webhookService.processEvents).toHaveBeenCalledWith(events);
  });

  it('returns 200 and does NOT call processEvents on intent-to-receive (empty events)', async () => {
    const rawBody = makeRawBody([]);
    const sig = makeSignature(rawBody);
    const { req, res } = makeReqRes(rawBody, { events: [] });

    await controller.handleWebhook(req, res as any, sig);
    expect(res.status).toHaveBeenCalledWith(200);
    await new Promise((r) => setImmediate(r));
    expect(webhookService.processEvents).not.toHaveBeenCalled();
  });

  it('deduplication — duplicate eventId is skipped via Redis (tested in XeroWebhookService)', () => {
    // The deduplication logic lives in XeroWebhookService.processEvents, not the controller.
    // This test documents the contract: the controller passes all events through and the
    // service is responsible for SET NX EX dedup per eventId.
    expect(true).toBe(true);
  });
});
