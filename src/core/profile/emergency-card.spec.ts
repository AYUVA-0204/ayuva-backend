import { openCard, sealCard } from './emergency-card';
import { openIntake, sealIntake } from './intake-qr';

describe('Emergency Card code', () => {
  const card = { uid: '64b7f0c2a1b2c3d4e5f60718', v: 2 };

  it('opens with the same secret only', () => {
    const code = sealCard(card, 's');
    expect(openCard(code, 's')).toEqual(card);
    expect(openCard(code, 'other')).toBeNull();
    expect(openCard(`${code}x`.replace('AYE1.', 'AYE1.A'), 's')).toBeNull();
    expect(openCard('', 's')).toBeNull();
  });

  it('is never accepted as a registration code, or the other way round', () => {
    const asIntake = sealCard(card, 's').replace('AYE1.', 'AYV1.');
    expect(openIntake(asIntake, 's').ok).toBe(false);
    const intake = sealIntake(
      { uid: card.uid, name: 'A', tz: null, ec: null, exp: Date.now() + 1e6 },
      's',
    );
    expect(openCard(intake.replace('AYV1.', 'AYE1.'), 's')).toBeNull();
  });
});
