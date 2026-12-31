import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Types } from 'mongoose';
import { ProvidersService } from './providers.service';
import { ProviderStatus } from './schemas/provider.schema';

function buildService() {
  const providerModel = {
    find: jest.fn(),
    findOne: jest.fn(),
    updateOne: jest.fn(),
  };
  const slotModel = {
    find: jest.fn(),
  };
  const taxonomyModel = {
    find: jest.fn(() => chain([])),
  };
  const memberModel = {
    distinct: jest.fn(() => chain([])),
  };
  const service = new ProvidersService(
    providerModel as any,
    slotModel as any,
    taxonomyModel as any,
    memberModel as any,
  );
  return { service, providerModel, slotModel, taxonomyModel, memberModel };
}

/** Mongoose-style chain: find().select().lean().exec() / find().sort().exec(). */
function chain(result: unknown): Record<string, jest.Mock> {
  const query: Record<string, jest.Mock> = {
    exec: jest.fn().mockResolvedValue(result),
  };
  for (const step of ['select', 'lean', 'sort']) query[step] = jest.fn(() => query);
  return query;
}

const VALID_ID = new Types.ObjectId().toString();

describe('ProvidersService', () => {
  describe('findAll — marketplace category expansion', () => {
    it('widens a search to the category synonyms, mapped services and the providers offering them', async () => {
      const { service, providerModel, taxonomyModel } = buildService();
      const clinicId = new Types.ObjectId();
      taxonomyModel.find.mockReturnValue(
        chain([
          {
            name: 'Cardiology',
            synonyms: ['Cardiologist'],
            mappedServices: [{ serviceText: 'Heart Scan', entityId: clinicId }],
          },
        ]),
      );
      providerModel.find.mockReturnValue(chain([]));

      await service.findAll({ query: 'cardiology' } as any, VALID_ID);

      const filter = providerModel.find.mock.calls[0][0];
      const searchOr = filter.$and[1].$or;
      const specialtyIn = searchOr.find((m: any) => m.specialty?.$in)?.specialty.$in;
      for (const offered of ['Cardiology', 'Cardiologist', 'Heart Scan'])
        expect(specialtyIn.some((r: RegExp) => r.test(offered))).toBe(true);
      expect(searchOr).toContainEqual({ _id: { $in: [clinicId] } });
    });

    /** Which of these specialties a filter on the app's search page finds. */
    async function found(specialty: string, offered: string[]) {
      const t = buildService();
      t.providerModel.find.mockReturnValue(chain([]));
      await t.service.findAll({ specialty } as any, VALID_ID);
      const or = t.providerModel.find.mock.calls[0][0].$and[1].$or;
      const patterns: RegExp[] = or.flatMap((m: any) =>
        m.specialty ? (m.specialty.$in ?? [m.specialty]) : [],
      );
      return {
        ...t,
        or,
        names: offered.filter((o) => patterns.some((p) => p.test(o))),
      };
    }

    it("doesn't take a neurologist for a urologist, or a dentist for ENT", async () => {
      const offered = ['Urology', 'Neurologist', 'ENT', 'Dentist'];
      expect((await found('Urologist', offered)).names).toEqual(['Urology']);
      expect((await found('ENT', offered)).names).toEqual(['ENT']);
    });

    it.each([
      ['ENT', 'Smile Dental', false],
      ['ENT', 'Sound ENT Clinic', true],
      ['care', 'LifeCare Hospital', true],
    ])('a search for %p finds a clinic called %p: %p', async (query, name, yes) => {
      const { service, providerModel } = buildService();
      providerModel.find.mockReturnValue(chain([]));
      await service.findAll({ query } as any, VALID_ID);
      const [byName] = providerModel.find.mock.calls[0][0].$and[1].$or;
      expect(byName.name.test(name)).toBe(yes);
    });

    it('finds hospitals by department and by the specialists on their staff', async () => {
      const hospitalId = new Types.ObjectId();
      const { service, providerModel, memberModel } = buildService();
      providerModel.find.mockReturnValue(chain([]));
      memberModel.distinct.mockReturnValue(chain([hospitalId]));

      await service.findAll({ specialty: 'Cardiologist' } as any, VALID_ID);

      expect(memberModel.distinct).toHaveBeenCalledWith('providerId', {
        status: 'active',
        specialization: {
          $in: ['Cardiologist', /(^|[^a-z])Cardiologist/i],
        },
      });
      const or = providerModel.find.mock.calls[0][0].$and[1].$or;
      expect(or).toContainEqual({ _id: { $in: [hospitalId] } });
      const departments = or.find((m: any) => m.departments).departments.$in;
      expect(departments.some((r: RegExp) => r.test('Cardiology'))).toBe(true);
    });

    it('keeps the category chips to that type of provider', async () => {
      const { or, memberModel } = await found('GP', []);
      expect(or).toHaveLength(2);
      expect(memberModel.distinct).not.toHaveBeenCalled();
    });

    it('does not expand very short search text', async () => {
      const { service, providerModel, taxonomyModel } = buildService();
      providerModel.find.mockReturnValue(chain([]));

      await service.findAll({ query: 'ca' } as any, VALID_ID);

      expect(taxonomyModel.find).not.toHaveBeenCalled();
      const filter = providerModel.find.mock.calls[0][0];
      expect(filter.$and[1].$or).toHaveLength(2);
    });
  });

  describe('findOne', () => {
    it('throws NotFoundException for a syntactically invalid id (avoids a Mongoose CastError)', async () => {
      const { service } = buildService();
      await expect(
        service.findOne('not-an-object-id', VALID_ID),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('throws NotFoundException when the provider does not exist or is inactive', async () => {
      const { service, providerModel } = buildService();
      providerModel.findOne.mockResolvedValue(null);

      await expect(service.findOne(VALID_ID, VALID_ID)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(providerModel.findOne).toHaveBeenCalledWith(
        expect.objectContaining({ status: ProviderStatus.ACTIVE }),
      );
    });
  });

  describe('getSlots', () => {
    it('throws NotFoundException when the provider does not exist', async () => {
      const { service, providerModel } = buildService();
      providerModel.findOne.mockResolvedValue(null);

      await expect(
        service.getSlots(VALID_ID, '2026-08-14'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('throws BadRequestException for a malformed date string', async () => {
      const { service, providerModel } = buildService();
      providerModel.findOne.mockResolvedValue({
        id: VALID_ID,
        status: ProviderStatus.ACTIVE,
      });

      await expect(
        service.getSlots(VALID_ID, '14-08-2026'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('returns slots tagged with morning/afternoon period from their time', async () => {
      const { service, providerModel, slotModel } = buildService();
      providerModel.findOne.mockResolvedValue({
        id: VALID_ID,
        status: ProviderStatus.ACTIVE,
      });
      const sortMock = jest.fn().mockReturnValue({
        exec: jest.fn().mockResolvedValue([
          { id: 's1', time: '09:00', durationMin: 30, status: 'open' },
          { id: 's2', time: '14:00', durationMin: 30, status: 'open' },
        ]),
      });
      slotModel.find.mockReturnValue({ sort: sortMock });

      const result = await service.getSlots(VALID_ID, '2099-08-14');

      expect(result).toEqual([
        expect.objectContaining({ id: 's1', period: 'morning' }),
        expect.objectContaining({ id: 's2', period: 'afternoon' }),
      ]);
    });

    it('leaves out times that have already passed', async () => {
      const { service, providerModel, slotModel } = buildService();
      providerModel.findOne.mockResolvedValue({
        id: VALID_ID,
        status: ProviderStatus.ACTIVE,
      });
      slotModel.find.mockReturnValue({
        sort: jest.fn().mockReturnValue({
          exec: jest.fn().mockResolvedValue([
            { id: 'gone', time: '09:00', durationMin: 30, status: 'open' },
          ]),
        }),
      });

      expect(await service.getSlots(VALID_ID, '2020-01-01')).toEqual([]);
    });
  });

  describe('toggleSave', () => {
    it('throws NotFoundException for an inactive provider (cannot save what patients cannot see)', async () => {
      const { service, providerModel } = buildService();
      providerModel.findOne.mockResolvedValue(null);

      await expect(
        service.toggleSave(VALID_ID, VALID_ID),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
