import { mapJsonToXeroInvoiceMapped } from './xero-invoice.mapper';

describe('mapJsonToXeroInvoiceMapped', () => {
  it('maps a typical Xero invoice JSON', () => {
    const payload = {
      InvoiceID: 'inv-1',
      InvoiceNumber: 'INV-001',
      Status: 'AUTHORISED',
      Total: 120.5,
      CurrencyCode: 'AUD',
      Contact: {
        ContactID: 'c1',
        Name: 'Acme Pty Ltd',
        EmailAddress: 'a@acme.test',
      },
    };
    const m = mapJsonToXeroInvoiceMapped(payload, 'inv-1');
    expect(m).toBeDefined();
    expect(m!.invoiceId).toBe('inv-1');
    expect(m!.invoiceNumber).toBe('INV-001');
    expect(m!.total).toBe(120.5);
    expect(m!.contact?.name).toBe('Acme Pty Ltd');
  });

  it('returns null for non-object payload', () => {
    expect(mapJsonToXeroInvoiceMapped(null, 'x')).toBeNull();
  });
});
