import { Injectable, Logger } from '@nestjs/common';
import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';

@Injectable()
export class ESignPdfService {
  private readonly logger = new Logger(ESignPdfService.name);

  private dataUrlToBuffer(dataUrl: string): Buffer {
    const base64 = dataUrl.replace(/^data:image\/\w+;base64,/, '');
    return Buffer.from(base64, 'base64');
  }


  async embedSignatures(
    pdfBuffer: Buffer,
    signer: {
      name: string;
      email: string;
      signedAt?: Date | null;
      completedFields: Array<{
        fieldId: string;
        type: string;
        value?: string | null;
        signatureDataUrl?: string | null;
        page?: number | null;
        x?: number | null;
        y?: number | null;
        width?: number | null;
        height?: number | null;
      }>;
    },
    fieldDefs: Array<{
      fieldId: string;
      page?: number | null;
      x?: number | null;
      y?: number | null;
      width?: number | null;
      height?: number | null;
    }>,
  ): Promise<Buffer> {
    const pdfDoc = await PDFDocument.load(pdfBuffer);
    const pages  = pdfDoc.getPages();

    const fieldDefMap = new Map(fieldDefs.map((fd) => [fd.fieldId, fd]));

    for (const completedField of signer.completedFields) {
      const def = fieldDefMap.get(completedField.fieldId);
      if (!def) continue;

      const pageIndex = ((def.page ?? 1) - 1);
      const page      = pages[Math.min(pageIndex, pages.length - 1)];
      const { width: pageW, height: pageH } = page.getSize();

      const x = ((def.x ?? 10) / 100) * pageW;
      const y = pageH - ((def.y ?? 80) / 100) * pageH;
      const w = ((def.width ?? 30) / 100) * pageW;
      const h = ((def.height ?? 10) / 100) * pageH;

      if (
        (completedField.type === 'SIGNATURE' || completedField.type === 'INITIALS') &&
        completedField.signatureDataUrl
      ) {
        try {
          const imgBuffer = this.dataUrlToBuffer(completedField.signatureDataUrl);
          const pngImage  = await pdfDoc.embedPng(imgBuffer);
          const imgDims   = pngImage.scaleToFit(w, h);
          page.drawImage(pngImage, {
            x,
            y: y - imgDims.height,
            width: imgDims.width,
            height: imgDims.height,
          });
        } catch (err: any) {
          this.logger.error(`Signature embed failed for ${completedField.fieldId}: ${err.message}`);
        }
      }

      else if (completedField.type === 'TEXT' || completedField.type === 'DATE') {
        const font     = await pdfDoc.embedFont(StandardFonts.Helvetica);
        const fontSize = Math.max(8, Math.min(14, h * 0.6));
        page.drawText(completedField.value ?? '', {
          x: x + 2,
          y: y - fontSize - 2,
          size: fontSize,
          font,
          color: rgb(0.05, 0.1, 0.5),
        });
      }

      else if (completedField.type === 'CHECKBOX' && completedField.value === 'true') {
        const font    = await pdfDoc.embedFont(StandardFonts.Helvetica);
        const boxSize = Math.min(w, h);
        page.drawRectangle({
          x, y: y - boxSize, width: boxSize, height: boxSize,
          borderColor: rgb(0.08, 0.39, 0.92),
          borderWidth: 1,
          color: rgb(0.93, 0.96, 1),
        });
        page.drawText('✓', {
          x: x + 2, y: y - boxSize + 2,
          size: boxSize * 0.75,
          font,
          color: rgb(0.08, 0.39, 0.92),
        });
      }
    }

    const font      = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);
    const firstPage = pages[0];
    const { width: pw } = firstPage.getSize();
    firstPage.drawText(
      `Signed by: ${signer.name} (${signer.email})  |  ${new Date(signer.signedAt ?? Date.now()).toUTCString()}`,
      { x: 40, y: 24, size: 7, font, color: rgb(0.5, 0.5, 0.5), maxWidth: pw - 80 },
    );

    return Buffer.from(await pdfDoc.save());
  }


  async appendAuditPage(
    pdfBuffer: Buffer,
    docRecord: {
      documentId: string;
      title: string;
      completedAt?: Date | null;
      signers: Array<{
        name: string;
        email: string;
        status: string;
        signedAt?: Date | null;
      }>;
      auditTrail: Array<{
        action: string;
        actor?: string | null;
        details?: string | null;
        timestamp: Date;
      }>;
    },
  ): Promise<Buffer> {
    const pdfDoc  = await PDFDocument.load(pdfBuffer);
    const page    = pdfDoc.addPage([595, 842]);
    const { width, height } = page.getSize();
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const font     = await pdfDoc.embedFont(StandardFonts.Helvetica);
    let y = height - 60;

    page.drawText('Document Audit Certificate', {
      x: 40, y, size: 18, font: fontBold, color: rgb(0.08, 0.39, 0.92),
    });
    y -= 28;

    for (const [label, value] of [
      ['Document ID', docRecord.documentId],
      ['Title', docRecord.title],
      ['Completed', new Date(docRecord.completedAt ?? Date.now()).toUTCString()],
    ]) {
      page.drawText(`${label}: ${value}`, { x: 40, y, size: 10, font, color: rgb(0.3, 0.3, 0.3) });
      y -= 18;
    }
    y -= 14;

    page.drawRectangle({ x: 40, y: y - 2, width: width - 80, height: 20, color: rgb(0.08, 0.39, 0.92) });
    page.drawText('Signers', { x: 44, y: y + 2, size: 10, font: fontBold, color: rgb(1, 1, 1) });
    y -= 24;

    for (const signer of docRecord.signers) {
      if (y < 80) break;
      const line = `${signer.name}  |  ${signer.email}  |  ${signer.status.toUpperCase()}  |  ${signer.signedAt ? new Date(signer.signedAt).toUTCString() : '—'}`;
      page.drawText(line, { x: 44, y, size: 8, font, color: rgb(0.15, 0.15, 0.15), maxWidth: width - 88 });
      y -= 16;
    }
    y -= 16;

    page.drawRectangle({ x: 40, y: y - 2, width: width - 80, height: 20, color: rgb(0.08, 0.39, 0.92) });
    page.drawText('Audit Trail', { x: 44, y: y + 2, size: 10, font: fontBold, color: rgb(1, 1, 1) });
    y -= 24;

    for (const event of docRecord.auditTrail) {
      if (y < 60) break;
      const line = `[${new Date(event.timestamp).toUTCString()}]  ${event.action}  —  ${event.actor ?? 'system'}  ${event.details ? '| ' + event.details : ''}`;
      page.drawText(line, { x: 44, y, size: 7.5, font, color: rgb(0.2, 0.2, 0.2), maxWidth: width - 88 });
      y -= 14;
    }

    page.drawText('This certificate is electronically generated and legally binding.', {
      x: 40, y: 36, size: 8, font, color: rgb(0.5, 0.5, 0.5),
    });

    return Buffer.from(await pdfDoc.save());
  }
}
