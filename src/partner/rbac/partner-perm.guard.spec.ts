import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  PartnerPermGuard,
  RequireAnyPerm,
  RequirePerm,
} from './partner-perm.guard';
import {
  OrgType,
  Perm,
  StaffRole,
  permissionsFor,
} from './partner-permissions';

class Routes {
  @RequireAnyPerm(Perm.RECORDS_VIEW, Perm.TELEMETRY_RECORD)
  vitals() {}

  @RequirePerm(Perm.RECORDS_VIEW)
  file() {}

  @RequirePerm(Perm.APPOINTMENTS_VIEW, Perm.CLINICAL_WRITE)
  both() {}

  open() {}
}

const allows = (
  route: keyof Routes,
  role: StaffRole,
  org: OrgType = OrgType.HOSPITAL,
) => {
  const request = { user: { sub: 'u1' }, headers: {}, socket: {} };
  const guard = new PartnerPermGuard(new Reflector(), {
    requireLiveContext: () =>
      Promise.resolve({ role, permissions: permissionsFor(org, role) }),
  } as never);
  return guard
    .canActivate({
      // eslint-disable-next-line @typescript-eslint/unbound-method
      getHandler: () => Routes.prototype[route],
      getClass: () => Routes,
      switchToHttp: () => ({ getRequest: () => request }),
    } as never)
    .catch((e: unknown) => {
      if (e instanceof ForbiddenException) return false;
      throw e;
    });
};

describe('PartnerPermGuard', () => {
  it('lets anyone who reads the record or charts vitals take visit vitals', async () => {
    expect(await allows('vitals', StaffRole.NURSE)).toBe(true);
    expect(await allows('vitals', StaffRole.DOCTOR)).toBe(true);
    // Charts vitals, but doesn't read the record.
    expect(await allows('vitals', StaffRole.ADMIN)).toBe(true);
    expect(await allows('file', StaffRole.ADMIN)).toBe(false);
    expect(await allows('vitals', StaffRole.NURSE, OrgType.CLINIC)).toBe(true);
  });

  it('keeps the front desk, billing, stores and pharmacy out of visit vitals', async () => {
    for (const role of [
      StaffRole.RECEPTIONIST,
      StaffRole.BILLING,
      StaffRole.TECHNICIAN,
      StaffRole.PHARMACIST,
    ])
      expect(await allows('vitals', role)).toBe(false);
  });

  it('still needs every permission a route lists', async () => {
    expect(await allows('both', StaffRole.DOCTOR)).toBe(true);
    expect(await allows('both', StaffRole.NURSE)).toBe(false);
  });

  it('opens a route without a listed permission to any live member', async () => {
    expect(await allows('open', StaffRole.PHARMACIST)).toBe(true);
  });
});
