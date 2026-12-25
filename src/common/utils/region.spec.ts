import { regionOf } from './region';

describe('where someone is', () => {
  it('uses the account country, then the phone, the time zone and the address', () => {
    expect(regionOf({ country: 'in' })).toBe('IN');
    expect(regionOf({ country: 'UK' })).toBe('GB');
    expect(regionOf({ phone: '+971 50 123 4567' })).toBe('AE');
    expect(regionOf({ phone: '98765 43210' })).toBe('IN');
    expect(regionOf({ phone: '+447700900123' })).toBe('GB');
    expect(regionOf({ timezone: 'Asia/Dubai' })).toBe('AE');
    expect(regionOf({ address: '14 Harley Street, London' })).toBe('GB');
    expect(regionOf({ country: 'US', phone: '+919876543210' })).toBe('US');
  });
  it('says nothing rather than guess', () => {
    expect(regionOf({})).toBeNull();
    expect(regionOf({ phone: '12345' })).toBeNull();
  });
});
