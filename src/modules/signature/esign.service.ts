import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
  GoneException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { v4 as uuidv4 } from 'uuid';

import { PrismaService } from '../../prisma/prisma.service';
import { ESignStorageService, CONTAINER_ORIGINAL, CONTAINER_SIGNED } from './esign-storage.service';
import { ESignEmailService } from './esign-email.service';
import { ESignPdfService } from './esign-pdf.service';
import {
  CreateDocumentDto,
  ListDocumentsQueryDto,
  SubmitSignatureDto,
} from './dto/esign.dto';


function makeDocumentId(): string {
  const year = new Date().getFullYear();
  const rand = Math.random().toString(36).substr(2, 6).toUpperCase();
  return `DOC-${year}-${rand}`;
}

function buildSigningUrl(token: string): string {
  const base = process.env.FRONTEND_URL || 'https://portal360.app';
  return `${base}/esign/sign/${token}`;
}

@Injectable()
export class ESignService {
  private readonly logger = new Logger(ESignService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly storage: ESignStorageService,
    private readonly email: ESignEmailService,
    private readonly pdf: ESignPdfService,
  ) {}


  private generateSignerToken(payload: {
    documentId: string;
    signerEmail: string;
    clientId: string;
  }): string {
    return this.jwtService.sign(
      {
        signerTokenId: uuidv4(),
        ...payload,
        type: 'esign_signer',
      },
      { expiresIn: '30d', secret: process.env.JWT_ACCESS_SECRET },
    );
  }

  private async addAudit(
    documentId: string,
    action: string,
    actor: string,
    details = '',
    actorIp = '',
  ) {
    await this.prisma.eSignAuditEvent.create({
      data: {
        documentId,
        action: action as any,
        actor,
        actorIp,
        details,
        timestamp: new Date(),
      },
    });
  }

  async createDocument(
    dto: CreateDocumentDto,
    file: Express.Multer.File,
    userId: string,
    clientId: string,
  ) {
    if (!file) throw new BadRequestException('PDF file is required');
    if (!dto.title) throw new BadRequestException('Title is required');
    if (!dto.signers?.length) throw new BadRequestException('At least one signer is required');

    const { blobName } = await this.storage.uploadOriginalPdf(
      file.buffer,
      `${dto.title.replace(/\s+/g, '_')}_original.pdf`,
    );

    const expiresAt = dto.expiryDays
      ? new Date(Date.now() + dto.expiryDays * 24 * 60 * 60 * 1000)
      : null;

    const docId = makeDocumentId();

    const doc = await this.prisma.eSignDocument.create({
      data: {
        documentId: docId,
        title: dto.title,
        description: dto.description ?? '',
        status: 'DRAFT',
        createdById: userId,
        clientId,
        originalPdfBlobName: blobName,
        originalPdfSize: file.size,
        signingOrder: dto.signingOrder ?? false,
        expiresAt,
        fields: {
          create: (dto.fields ?? []).map((f) => ({
            fieldId: f.fieldId ?? uuidv4(),
            label: f.label,
            type: (f.type?.toUpperCase() ?? 'SIGNATURE') as any,
            required: f.required ?? true,
            assignedTo: f.assignedTo ?? null,
            page: f.position?.page ?? 1,
            x: f.position?.x ?? null,
            y: f.position?.y ?? null,
            width: f.position?.width ?? null,
            height: f.position?.height ?? null,
          })),
        },
        signers: {
          create: dto.signers.map((s, i) => {
            const signerEmail = s.email.toLowerCase().trim();
            const token = this.generateSignerToken({
              documentId: docId,
              signerEmail,
              clientId,
            });
            return {
              name: s.name,
              email: signerEmail,
              role: s.role ?? 'signer',
              order: s.order ?? i + 1,
              status: 'PENDING',
              token,
              tokenExpiry: expiresAt,
            };
          }),
        },
      },
    });

    await this.addAudit(doc.id, 'DOCUMENT_CREATED', userId, `Title: ${dto.title}`);

    return {
      _id: doc.id,
      documentId: doc.documentId,
      title: doc.title,
      status: doc.status,
    };
  }

  async sendDocument(docDbId: string, userId: string, message?: string) {
    const doc = await this.prisma.eSignDocument.findUnique({
      where: { id: docDbId },
      include: { signers: true, createdBy: true },
    });
    if (!doc) throw new NotFoundException('Document not found');
    if (doc.status !== 'DRAFT') throw new BadRequestException('Only draft documents can be sent');
    if (!doc.signers.length) throw new BadRequestException('No signers defined');

    const senderName  = `${doc.createdBy.firstName ?? ''} ${doc.createdBy.lastName ?? ''}`.trim();
    const firstOrder  = doc.signingOrder ? Math.min(...doc.signers.map((s) => s.order)) : null;
    let emailsSent    = 0;

    for (const signer of doc.signers) {
      if (doc.signingOrder && signer.order !== firstOrder) continue;
      const signingUrl = buildSigningUrl(signer.token);

      this.email.sendSigningInvite({
        to: signer.email,
        signerName: signer.name,
        senderName,
        documentTitle: doc.title,
        documentId: doc.documentId,
        signingUrl,
        expiresAt: signer.tokenExpiry,
        message: message ?? '',
      }).catch((err) => this.logger.error(`Email failed for ${signer.email}: ${err.message}`));

      emailsSent++;
    }

    await this.prisma.eSignDocument.update({
      where: { id: doc.id },
      data: { status: 'SENT' },
    });

    await this.addAudit(doc.id, 'DOCUMENT_SENT', userId, `${emailsSent} invites sent`);

    return { message: `Document sent to ${emailsSent} signer(s)` };
  }

  async getPublicSigningInfo(token: string, ip: string) {
    const doc = await this.prisma.eSignDocument.findFirst({
      where: { signers: { some: { token } } },
      include: { signers: { include: { completedFields: true } }, fields: true },
    });
    if (!doc) throw new NotFoundException('Signing link not found or expired');

    const signer = doc.signers.find((s) => s.token === token);
    if (!signer) throw new NotFoundException('Signer not found');

    if (signer.tokenExpiry && signer.tokenExpiry < new Date()) {
      throw new GoneException('This signing link has expired');
    }
    if (signer.status === 'SIGNED') {
      return { alreadySigned: true, message: 'You have already signed this document', signedAt: signer.signedAt };
    }
    if (doc.status === 'VOIDED') {
      throw new GoneException('This document has been voided');
    }

    if (signer.status === 'PENDING') {
      await this.prisma.eSignSigner.update({
        where: { id: signer.id },
        data: { status: 'VIEWED', viewedAt: new Date() },
      });
      if (doc.status === 'SENT') {
        await this.prisma.eSignDocument.update({ where: { id: doc.id }, data: { status: 'IN_PROGRESS' } });
      }
      await this.addAudit(doc.id, 'DOCUMENT_VIEWED', signer.email, '', ip);
    }

    const pdfUrl = await this.storage.generateSasUrl(CONTAINER_ORIGINAL, doc.originalPdfBlobName!, 30);

    return {
      document: {
        documentId: doc.documentId,
        title: doc.title,
        description: doc.description,
        pdfUrl,
        expiresAt: signer.tokenExpiry,
        fields: doc.fields
          .filter((f) => !f.assignedTo || f.assignedTo === signer.email)
          .map((f) => ({
            fieldId: f.fieldId,
            label: f.label,
            type: f.type,
            required: f.required,
            assignedTo: f.assignedTo,
            position: { page: f.page, x: f.x, y: f.y, width: f.width, height: f.height },
          })),
      },
      signer: { name: signer.name, email: signer.email, role: signer.role, status: signer.status },
    };
  }

  async submitSignature(token: string, dto: SubmitSignatureDto, ip: string, userAgent: string) {
    const doc = await this.prisma.eSignDocument.findFirst({
      where: { signers: { some: { token } } },
      include: {
        signers: { include: { completedFields: true }, orderBy: { order: 'asc' } },
        fields: true,
        createdBy: { select: { id: true, email: true, firstName: true, lastName: true } },
        auditTrail: true,
      },
    });
    if (!doc) throw new NotFoundException('Signing link not found');

    const signer = doc.signers.find((s) => s.token === token);
    if (!signer) throw new NotFoundException('Signer not found');
    if (signer.status === 'SIGNED') throw new BadRequestException('Already signed');
    if (signer.tokenExpiry && signer.tokenExpiry < new Date()) throw new GoneException('Link expired');
    if (doc.status === 'VOIDED') throw new GoneException('Document voided');

    const requiredFieldIds = doc.fields
      .filter((f) => f.required && (!f.assignedTo || f.assignedTo === signer.email))
      .map((f) => f.fieldId);
    const submittedIds = dto.fields.map((f) => f.fieldId);
    const missing = requiredFieldIds.filter((id) => !submittedIds.includes(id));
    if (missing.length) {
      throw new BadRequestException(`Missing required fields: ${missing.join(', ')}`);
    }

    await this.prisma.eSignSigner.update({
      where: { id: signer.id },
      data: {
        status: 'SIGNED',
        signedAt: new Date(),
        ipAddress: ip,
        userAgent,
        completedFields: {
          create: dto.fields.map((f) => ({
            fieldId: f.fieldId,
            type: f.type.toUpperCase(),
            value: f.value ?? '',
            signatureDataUrl: f.signatureDataUrl ?? '',
            page: f.page ?? null,
            x: f.x ?? null,
            y: f.y ?? null,
            width: f.width ?? null,
            height: f.height ?? null,
            appliedAt: new Date(),
          })),
        },
      },
    });

    await this.addAudit(doc.id, 'DOCUMENT_SIGNED', signer.email, `Fields: ${dto.fields.length}`, ip);

    const updatedSigners = await this.prisma.eSignSigner.findMany({
      where: { documentId: doc.id },
      include: { completedFields: true },
    });
    const allSigned = updatedSigners.every((s) => s.status === 'SIGNED');

    if (allSigned) {
      await this.prisma.eSignDocument.update({ where: { id: doc.id }, data: { status: 'COMPLETED', completedAt: new Date() } });
      await this.addAudit(doc.id, 'DOCUMENT_COMPLETED', signer.email, 'All signers completed', ip);
      await this._generateSignedPdf(doc, updatedSigners);
    } else {
      await this.prisma.eSignDocument.update({ where: { id: doc.id }, data: { status: 'IN_PROGRESS' } });

      if (doc.signingOrder) {
        const nextSigner = updatedSigners
          .filter((s) => s.status === 'PENDING')
          .sort((a, b) => a.order - b.order)[0];

        if (nextSigner) {
          const creator = doc.createdBy;
          const senderName = `${creator.firstName ?? ''} ${creator.lastName ?? ''}`.trim() || 'Document Sender';
          const signingUrl = buildSigningUrl(nextSigner.token);

          this.email.sendSigningInvite({
            to: nextSigner.email,
            signerName: nextSigner.name,
            senderName,
            documentTitle: doc.title,
            documentId: doc.documentId,
            signingUrl,
            expiresAt: nextSigner.tokenExpiry,
            message: '',
          }).catch((err) => this.logger.error(`Next signer email failed: ${err.message}`));

          await this.addAudit(doc.id, 'NEXT_SIGNER_INVITED', nextSigner.email, `Order: ${nextSigner.order}`);
        }
      }
    }

    return { message: 'Signature submitted successfully', documentId: doc.documentId };
  }

  private async _generateSignedPdf(
    doc: any,
    signers: any[],
  ) {
    try {
      const originalBuffer = await this.storage.downloadBlob(CONTAINER_ORIGINAL, doc.originalPdfBlobName);
      let pdfBuffer = originalBuffer;

      for (const s of signers) {
        if (s.completedFields?.length) {
          pdfBuffer = await this.pdf.embedSignatures(pdfBuffer, {
            name: s.name,
            email: s.email,
            signedAt: s.signedAt,
            completedFields: s.completedFields,
          }, doc.fields);
        }
      }

      const auditTrail = await this.prisma.eSignAuditEvent.findMany({
        where: { documentId: doc.id },
        orderBy: { timestamp: 'asc' },
      });

      pdfBuffer = await this.pdf.appendAuditPage(pdfBuffer, {
        documentId: doc.documentId,
        title: doc.title,
        completedAt: new Date(),
        signers: signers.map((s) => ({ name: s.name, email: s.email, status: s.status, signedAt: s.signedAt })),
        auditTrail,
      });

      const signedFileName  = `${doc.documentId}_signed.pdf`;
      const { blobName: signedBlobName } = await this.storage.uploadSignedPdf(pdfBuffer, signedFileName);

      await this.prisma.eSignDocument.update({
        where: { id: doc.id },
        data: { signedPdfBlobName: signedBlobName, signedPdfGeneratedAt: new Date() },
      });

      const creator = await this.prisma.user.findUnique({ where: { id: doc.createdById } });
      if (creator) {
        const downloadUrl = await this.storage.generateSasUrl(CONTAINER_SIGNED, signedBlobName, 60 * 24);
        this.email.sendDocumentCompleted({
          to: creator.email,
          recipientName: `${creator.firstName ?? ''} ${creator.lastName ?? ''}`.trim(),
          documentTitle: doc.title,
          documentId: doc.documentId,
          completedAt: new Date(),
          downloadUrl,
        }).catch((err) => this.logger.error(`Completion email failed: ${err.message}`));

        for (const s of signers) {
          this.email.sendSigningConfirmation({
            to: s.email,
            signerName: s.name,
            documentTitle: doc.title,
            documentId: doc.documentId,
            signedAt: s.signedAt,
          }).catch((err) => this.logger.error(`Confirmation email failed for ${s.email}: ${err.message}`));
        }
      }
    } catch (err: any) {
      this.logger.error(`Signed PDF generation failed: ${err.message}`);
    }
  }

  async declineDocument(token: string, reason: string, ip: string) {
    const doc = await this.prisma.eSignDocument.findFirst({
      where: { signers: { some: { token } } },
      include: { signers: true, createdBy: { select: { email: true, firstName: true, lastName: true } } },
    });
    if (!doc) throw new NotFoundException('Document not found');

    const signer = doc.signers.find((s) => s.token === token);
    if (!signer || signer.status === 'SIGNED') throw new BadRequestException('Cannot decline');

    await this.prisma.eSignSigner.update({
      where: { id: signer.id },
      data: { status: 'DECLINED', declinedAt: new Date(), declineReason: reason ?? '' },
    });

    await this.prisma.eSignDocument.update({ where: { id: doc.id }, data: { status: 'DECLINED' } });

    await this.addAudit(doc.id, 'DOCUMENT_DECLINED', signer.email, reason ?? 'No reason given', ip);

    const creator = doc.createdBy;
    if (creator) {
      this.email.sendDocumentDeclined({
        to: creator.email,
        recipientName: `${creator.firstName ?? ''} ${creator.lastName ?? ''}`.trim(),
        signerName: signer.name,
        documentTitle: doc.title,
        documentId: doc.documentId,
        declineReason: reason,
      }).catch((err) => this.logger.error(`Decline email failed: ${err.message}`));
    }

    return { message: 'Document declined' };
  }

  async listDocuments(query: ListDocumentsQueryDto, userId: string) {
    const { page = 1, limit = 20, status, search } = query;
    const skip = (page - 1) * limit;

    const where: any = { createdById: userId, isDeleted: false };
    if (status) where.status = status.toUpperCase();
    if (search) {
      where.OR = [
        { title: { contains: search, mode: 'insensitive' } },
        { documentId: { contains: search, mode: 'insensitive' } },
      ];
    }

    const [docs, total] = await Promise.all([
      this.prisma.eSignDocument.findMany({
        where,
        select: {
          id: true, documentId: true, title: true, status: true,
          completedAt: true, createdAt: true, expiresAt: true,
          signers: { select: { status: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.eSignDocument.count({ where }),
    ]);

    const enriched = docs.map((d) => ({
      ...d,
      signerCount:    d.signers.length,
      signedCount:    d.signers.filter((s) => s.status === 'SIGNED').length,
      pendingCount:   d.signers.filter((s) => s.status === 'PENDING').length,
      completionPct:  Math.round(
        (d.signers.filter((s) => s.status === 'SIGNED').length / Math.max(d.signers.length, 1)) * 100,
      ),
    }));

    return { documents: enriched, total, page, totalPages: Math.ceil(total / limit) };
  }

  async getDocument(id: string) {
    const doc = await this.prisma.eSignDocument.findUnique({
      where: { id },
      include: { fields: true, signers: { include: { completedFields: true } }, auditTrail: true },
    });
    if (!doc) throw new NotFoundException('Document not found');

    let pdfUrl: string | null = null;
    if (doc.originalPdfBlobName) {
      pdfUrl = await this.storage.generateSasUrl(CONTAINER_ORIGINAL, doc.originalPdfBlobName, 60);
    }

    let signedPdfUrl: string | null = null;
    if (doc.signedPdfBlobName) {
      signedPdfUrl = await this.storage.generateSasUrl(CONTAINER_SIGNED, doc.signedPdfBlobName, 60).catch(() => null);
    }

    return { ...doc, pdfUrl, signedPdfUrl };
  }

  async voidDocument(id: string, userId: string, userEmail: string, firstName: string, lastName: string, reason?: string) {
    const doc = await this.prisma.eSignDocument.findUnique({
      where: { id },
      include: { signers: true },
    });
    if (!doc) throw new NotFoundException('Document not found');
    if (['COMPLETED', 'VOIDED'].includes(doc.status)) {
      throw new BadRequestException(`Cannot void a ${doc.status.toLowerCase()} document`);
    }

    await this.prisma.eSignDocument.update({
      where: { id },
      data: { status: 'VOIDED', voidedAt: new Date(), voidedById: userId, voidReason: reason ?? '' },
    });

    await this.addAudit(id, 'DOCUMENT_VOIDED', userEmail, reason ?? '');

    const voidedByName = `${firstName} ${lastName}`.trim();
    for (const signer of doc.signers) {
      this.email.sendDocumentVoided({
        to: signer.email,
        recipientName: signer.name,
        documentTitle: doc.title,
        documentId: doc.documentId,
        voidedByName,
        voidReason: reason,
      }).catch(() => {});
    }

    return { message: 'Document voided' };
  }

  async sendReminder(id: string, userId: string, senderName: string) {
    const doc = await this.prisma.eSignDocument.findUnique({
      where: { id },
      include: { signers: true },
    });
    if (!doc) throw new NotFoundException('Document not found');

    const pendingSigners = doc.signers.filter((s) => s.status !== 'SIGNED' && s.status !== 'DECLINED');
    let sent = 0;

    for (const signer of pendingSigners) {
      this.email.sendSigningReminder({
        to: signer.email,
        signerName: signer.name,
        senderName,
        documentTitle: doc.title,
        documentId: doc.documentId,
        signingUrl: buildSigningUrl(signer.token),
        expiresAt: signer.tokenExpiry,
      }).catch((err) => this.logger.error(`Reminder failed: ${err.message}`));
      sent++;
    }

    await this.prisma.eSignDocument.update({ where: { id }, data: { lastReminderSent: new Date() } });
    await this.addAudit(id, 'REMINDER_SENT', userId, `${sent} reminder(s) sent`);

    return { message: `Reminder sent to ${sent} signer(s)` };
  }

  async downloadSignedPdf(id: string): Promise<{ buffer: Buffer; documentId: string }> {
    const doc = await this.prisma.eSignDocument.findUnique({ where: { id } });
    if (!doc) throw new NotFoundException('Document not found');
    if (!doc.signedPdfBlobName) throw new NotFoundException('Signed PDF not yet available');

    const buffer = await this.storage.downloadBlob(CONTAINER_SIGNED, doc.signedPdfBlobName);
    return { buffer, documentId: doc.documentId };
  }
}
