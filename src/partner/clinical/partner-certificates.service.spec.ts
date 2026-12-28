import { NotFoundException } from '@nestjs/common';
import { Types } from 'mongoose';
import {
  maskName,
  newCertificateId,
  PartnerCertificatesService,
} from './partner-certificates.service';

const chain = (value: unknown) => ({
  select: () => chain(value),
  lean: () => chain(value),
  exec: () => Promise.resolve(value),
});

describe('PartnerCertificatesService', () => {
  it('makes IDs that are easy to read off paper', () => {
    for (let i = 0; i < 200; i++)
      expect(newCertificateId()).toMatch(
        /^MC-[A-HJ-KM-NP-Z2-9]{5}-[A-HJ-KM-NP-Z2-9]{5}$/,
      );
  });

  it('masks the patient name', () => {
    expect(maskName('Ramesh Kumar')).toBe('R***** K****');
    expect(maskName('  A  ')).toBe('A*');
  });

  it('verifies without the condition, and flags a cancelled prescription', async () => {
    const cert = {
      certId: 'MC-ABCDE-FGHJK',
      rxId: new Types.ObjectId(),
      kind: 'sick',
      privacy: 'diagnosis',
      purpose: '',
      patientName: 'Ramesh Kumar',
      doctorName: 'Dr. Asha Rao',
      doctorRegistrationNumber: 'KMC 12345',
      facilityName: 'City Clinic',
      from: new Date('2026-12-01T00:00:00Z'),
      to: new Date('2026-12-03T00:00:00Z'),
      days: 3,
      resumeOn: new Date('2026-12-04T00:00:00Z'),
      issuedAt: new Date('2026-12-01T10:00:00Z'),
    };
    let rxStatus = 'signed';
    const service = new PartnerCertificatesService(
      { findOne: () => chain(cert) } as never,
      { findById: () => chain({ status: rxStatus }) } as never,
      { get: () => 'https://example.test' } as never,
    );
    const out = await service.verify('mc-abcde-fghjk');
    expect(out).toMatchObject({
      status: 'valid',
      patient: 'R***** K****',
      from: '2026-12-01',
      to: '2026-12-03',
      resumeOn: '2026-12-04',
    });
    expect(JSON.stringify(out)).not.toMatch(/diagnos/i);
    rxStatus = 'cancelled';
    expect((await service.verify(cert.certId)).status).toBe('cancelled');
    await expect(service.verify('not-an-id')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(service.verifyUrl(cert.certId)).toBe(
      'https://example.test/verify/MC-ABCDE-FGHJK',
    );
  });
});
