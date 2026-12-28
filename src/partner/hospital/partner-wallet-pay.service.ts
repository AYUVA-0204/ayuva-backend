import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { randomInt } from 'node:crypto';
import { AuditLogService } from '../../audit-log/audit-log.service';
import { AuditAction } from '../../audit-log/schemas/audit-log.schema';
import { openIntake } from '../../core/profile/intake-qr';
import { intakeSecret } from '../../core/profile/intake-secret';
import { User, UserDocument, UserRole } from '../../core/users/schemas/user.schema';
import { maskEmail, MailService } from '../../mail/mail.service';
import { PartnerActor } from '../rbac/partner-perm.guard';
import { PartnerBillPaymentsService } from './partner-bill-payments.service';
import { DeskPaymentMethod } from './schemas/bill-payment.schema';
import {
  PartnerWalletCharge,
  PartnerWalletChargeDocument,
  WalletChargeStatus,
} from './schemas/wallet-charge.schema';

const REASON_TEXT: Record<string, string> = {
  malformed: 'That isn’t an AYUVA QR code.',
  tampered:
    'This code couldn’t be verified. Ask the patient to open a fresh one in the app.',
  expired:
    'This QR has expired (it lasts 10 minutes). Ask the patient to open a fresh one.',
};

const OTP_TTL_MS = 10 * 60_000;
const MAX_ATTEMPTS = 5;
const money = (v: number) => Math.round(v * 100) / 100;

/**
 * Care Pay by QR: the desk scans the patient's Emergency/Intake QR to start a
 * charge, a one-time code is emailed to the patient's registered address, and
 * only once the patient reads that code back to the desk is their Medical
 * Wallet debited — the QR alone never moves money.
 */
@Injectable()
export class PartnerWalletPayService {
  constructor(
    @InjectModel(PartnerWalletCharge.name)
    private readonly chargeModel: Model<PartnerWalletChargeDocument>,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    private readonly billPayments: PartnerBillPaymentsService,
    private readonly mail: MailService,
    private readonly audit: AuditLogService,
  ) {}

  /** Step 1 — scan the patient's QR, check the wallet can cover it, and email the code. */
  async start(
    actor: PartnerActor,
    dto: { code: string; amount: number; description?: string },
  ) {
    const opened = openIntake(dto.code, intakeSecret());
    if (!opened.ok) throw new BadRequestException(REASON_TEXT[opened.reason]);
    const p = opened.payload;
    if (!Types.ObjectId.isValid(p.uid))
      throw new BadRequestException(REASON_TEXT.malformed);

    const patient = await this.userModel
      .findOne({ _id: p.uid, role: UserRole.PATIENT })
      .select('fullName email medicalWalletBalance')
      .exec();
    if (!patient)
      throw new NotFoundException('This patient account no longer exists');

    const amount = money(dto.amount);
    const balance = patient.medicalWalletBalance ?? 0;
    if (balance < amount)
      throw new BadRequestException(
        `The patient’s Medical Wallet only holds ₹${balance} — this charge needs ₹${amount}`,
      );

    const otpCode = randomInt(100000, 1000000).toString();
    const otpExpiresAt = new Date(Date.now() + OTP_TTL_MS);
    const charge = await this.chargeModel.create({
      providerId: actor.provider._id,
      patientId: patient._id,
      patientName: patient.fullName,
      amount,
      description: dto.description?.trim() || undefined,
      otpCode,
      otpExpiresAt,
      requestedByName: actor.member.fullName,
    });
    await this.mail.sendWalletChargeOtp(
      patient.email,
      otpCode,
      amount,
      actor.provider.name,
    );
    await this.audit.record({
      actorId: actor.userId,
      action: AuditAction.PARTNER_WALLET_CHARGE_REQUEST,
      targetType: 'PartnerWalletCharge',
      targetId: charge.id,
      metadata: {
        providerId: actor.provider.id,
        patientId: patient.id,
        amount,
      },
      ipAddress: actor.ip,
    });
    return {
      requestId: charge.id,
      patientName: patient.fullName,
      maskedEmail: maskEmail(patient.email),
      amount,
      expiresAt: otpExpiresAt.toISOString(),
    };
  }

  /** Step 2 — the patient reads the emailed code back; only then does the wallet move. */
  async confirm(actor: PartnerActor, id: string, otp: string) {
    if (!Types.ObjectId.isValid(id))
      throw new NotFoundException('Charge request not found');
    const charge = await this.chargeModel.findOne({
      _id: id,
      providerId: actor.provider._id,
    });
    if (!charge) throw new NotFoundException('Charge request not found');
    if (charge.status !== WalletChargeStatus.PENDING)
      throw new BadRequestException(
        'This charge was already settled, expired, or cancelled',
      );
    if (charge.otpExpiresAt.getTime() < Date.now()) {
      charge.status = WalletChargeStatus.EXPIRED;
      await charge.save();
      throw new BadRequestException('This code has expired — start the charge again');
    }
    if (charge.otpCode !== otp.trim()) {
      charge.attempts += 1;
      if (charge.attempts >= MAX_ATTEMPTS) charge.status = WalletChargeStatus.EXPIRED;
      await charge.save();
      throw new BadRequestException(
        charge.status === WalletChargeStatus.EXPIRED
          ? 'Too many wrong codes — start the charge again'
          : 'Incorrect code',
      );
    }

    // Claimed first, so one code confirmed twice at once can't take the money twice.
    const claimed = await this.chargeModel.updateOne(
      { _id: charge._id, status: WalletChargeStatus.PENDING },
      {
        $set: { status: WalletChargeStatus.VERIFIED, verifiedAt: new Date() },
      },
    );
    if (!claimed.modifiedCount)
      throw new BadRequestException(
        'This charge was already settled, expired, or cancelled',
      );
    const payment = await this.billPayments
      .create(
        actor,
        {
          patientId: charge.patientId.toString(),
          description: charge.description,
          parts: [
            { method: DeskPaymentMethod.AYUVA_CARE_PAY, amount: charge.amount },
          ],
        },
        { walletApproved: true },
      )
      .catch(async (err) => {
        // No receipt (e.g. the balance has dropped since). The code is used up: the desk starts again.
        await this.chargeModel.updateOne(
          { _id: charge._id },
          {
            $set: { status: WalletChargeStatus.EXPIRED },
            $unset: { verifiedAt: '' },
          },
        );
        throw err;
      });
    await this.chargeModel.updateOne(
      { _id: charge._id },
      { $set: { paymentId: new Types.ObjectId(payment.id) } },
    );

    await this.audit.record({
      actorId: actor.userId,
      action: AuditAction.PARTNER_WALLET_CHARGE_CONFIRM,
      targetType: 'PartnerWalletCharge',
      targetId: charge.id,
      metadata: {
        providerId: actor.provider.id,
        patientId: charge.patientId.toString(),
        amount: charge.amount,
        paymentId: payment.id,
      },
      ipAddress: actor.ip,
    });
    return payment;
  }
}
