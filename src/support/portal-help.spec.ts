import { OrgType, Perm } from '../partner/rbac/partner-permissions';
import { portalAnswer, PORTAL_UNKNOWN } from './portal-help';

const ALL = Object.values(Perm);
const hospital = { orgType: OrgType.HOSPITAL, permissions: ALL };
const clinic = { orgType: OrgType.CLINIC, permissions: ALL };
const lab = { orgType: OrgType.DIAGNOSTIC, permissions: ALL };

describe('portal help bot', () => {
  it.each([
    [hospital, 'How do I admit a patient?', '/partner/wards'],
    [hospital, 'how to discharge someone', '/partner/wards'],
    [hospital, 'where is the blood bank', '/partner/blood-bank'],
    [hospital, 'how do I register a new patient', '/partner/patients'],
    [hospital, 'send the receipt on whatsapp', '/partner/billing'],
    [hospital, 'How do I void a wrong receipt?', '/partner/billing'],
    [hospital, 'change room charges', '/partner/settings?tab=Service prices'],
    [clinic, 'take a payment', '/partner/billing'],
    [clinic, 'block a date next week', '/partner/settings?tab=Availability'],
    [clinic, 'upload my signature', '/partner/settings?tab=Prescription pad'],
    [lab, 'how do I release a report', '/partner/lab/reports'],
    [lab, 'update test price', '/partner/lab/catalog'],
    [lab, 'scan a vial', '/partner/lab/samples'],
    [lab, 'invite a technician to my staff', '/partner/staff'],
  ])('%#: %s', (who, text, to) => {
    const a = portalAnswer(text, who);
    expect(a.handoff).toBeNull();
    expect(a.links).toEqual([to]);
  });

  it('answers only with what this kind of organisation has', () => {
    // No wards or theatre in a clinic or a lab.
    expect(portalAnswer('how do I admit someone', clinic).reply).toBe(
      PORTAL_UNKNOWN,
    );
    expect(portalAnswer('book an operation theatre', lab).links).not.toContain(
      '/partner/ot',
    );
    expect(portalAnswer('issue a refund', clinic).reply).not.toContain('Void');
  });

  it('says when a role can’t open the screen, and gives no link to it', () => {
    const nurse = { orgType: OrgType.HOSPITAL, permissions: [Perm.WARDS_VIEW] };
    const a = portalAnswer('how do I invite staff', nurse);
    expect(a.links).toEqual([]);
    expect(a.reply).toMatch(/Your role can’t open that screen/);
  });

  it('hands over what it can’t fix, and whoever asks for a person', () => {
    expect(
      portalAnswer('our payout has not been received', hospital).handoff,
    ).toMatchObject({
      reason: 'billing',
    });
    expect(portalAnswer('when do payouts come', hospital).handoff).toBeNull();
    expect(
      portalAnswer(
        'payment failed but money deducted from the patient',
        hospital,
      ).handoff,
    ).toMatchObject({ reason: 'billing' });
    expect(portalAnswer('talk to an agent', clinic).handoff).toMatchObject({
      reason: 'asked',
    });
    expect(
      portalAnswer('still not working', lab, 'the report is not opening')
        .handoff,
    ).toMatchObject({
      reason: 'vault',
    });
  });

  it('admits it doesn’t know', () => {
    expect(portalAnswer('what is the weather', hospital)).toEqual({
      reply: PORTAL_UNKNOWN,
      links: [],
      handoff: null,
    });
  });
});
