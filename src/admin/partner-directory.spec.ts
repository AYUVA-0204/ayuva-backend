import { ProviderStatus } from '../core/providers/schemas/provider.schema';
import { countDirectory } from './partner-directory';

describe('countDirectory', () => {
  it('counts verified and active organisations from both lists, each name once', () => {
    expect(
      countDirectory(
        [
          { name: 'City Hospital', status: 'ACTIVE' },
          { name: 'Lake View', status: 'VERIFIED' },
          { name: 'Old Clinic', status: 'INACTIVE' },
        ],
        [
          { name: ' city hospital ', status: ProviderStatus.ACTIVE },
          { name: 'New Hospital', status: ProviderStatus.UNDER_REVIEW },
          { name: 'Hill Hospital', status: ProviderStatus.VERIFIED },
        ],
      ),
    ).toEqual({ listed: 5, live: 3 });
  });

  it('goes by the partner’s status when both lists have the name, as the directory page does', () => {
    expect(
      countDirectory(
        [{ name: 'City Hospital', status: 'ACTIVE' }],
        [{ name: 'City Hospital', status: ProviderStatus.SUSPENDED }],
      ),
    ).toEqual({ listed: 1, live: 0 });
  });
});
