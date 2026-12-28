import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { DrugCheckDto } from './dto/vault.dto';
import { PartnerVaultService } from './partner-vault.service';

const vault = new PartnerVaultService(
  null as never,
  null as never,
  null as never,
  null as never,
);

describe('drug checker in the vault (no patient)', () => {
  it('warns about a serious pair, brand or generic, and says what each was read as', () => {
    const r = vault.drugCheck({ medicines: ['Eliquis 5 mg', ' Clopilet 75 '] });
    expect(r.medicines).toEqual([
      { name: 'Eliquis 5 mg', ingredients: ['apixaban'] },
      { name: 'Clopilet 75', ingredients: ['clopidogrel'] },
    ]);
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]).toMatchObject({ kind: 'interaction', lines: [0, 1] });
    expect(r.unrecognised).toEqual([]);
  });

  it('says which medicines it does not know instead of calling them safe', () => {
    const r = vault.drugCheck({ medicines: ['Paracetamol', 'Zzzomab'] });
    expect(r.warnings).toEqual([]);
    expect(r.unrecognised).toEqual([1]);
    expect(r.note).toMatch(/doesn't mean a combination is safe/);
  });

  it('flags the same medicine under two brands', () => {
    const r = vault.drugCheck({ medicines: ['Dolo 650', 'Crocin'] });
    expect(r.warnings.map((w) => w.kind)).toEqual(['duplicate']);
  });

  it('offers generic and brand names for typing', () => {
    expect(vault.drugNames()).toEqual(
      expect.arrayContaining(['apixaban', 'ecosprin', 'warfarin']),
    );
  });

  it.each([
    [['Warfarin'], false],
    [['Warfarin', 'Aspirin'], true],
    [['Warfarin', ''], false],
    [Array.from({ length: 13 }, (_, i) => `Drug ${i}`), false],
  ])('needs two to twelve names: %j', async (medicines, ok) => {
    const errors = await validate(plainToInstance(DrugCheckDto, { medicines }));
    expect(errors.length === 0).toBe(ok);
  });
});
