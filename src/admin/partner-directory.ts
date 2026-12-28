import { ProviderStatus } from '../core/providers/schemas/provider.schema';

/**
 * Hospitals and labs that signed up through the Partner Portal are providers,
 * not entries in the admin Hospital Directory or Diagnostic Labs collections,
 * so those pages left them out while the Command Center counted them. The
 * directories now list them too, with these helpers.
 */

export type DirectoryStatus = 'PENDING' | 'VERIFIED' | 'REJECTED' | 'SUSPENDED' | 'ACTIVE' | 'INACTIVE';

/** A partner organisation's status in the words the directories use. */
export const DIRECTORY_STATUS: Record<ProviderStatus, DirectoryStatus> = {
  [ProviderStatus.PENDING]: 'PENDING',
  [ProviderStatus.UNDER_REVIEW]: 'PENDING',
  [ProviderStatus.VERIFIED]: 'VERIFIED',
  [ProviderStatus.REJECTED]: 'REJECTED',
  [ProviderStatus.SUSPENDED]: 'SUSPENDED',
  [ProviderStatus.EXPIRED]: 'INACTIVE',
  [ProviderStatus.ACTIVE]: 'ACTIVE',
  [ProviderStatus.INACTIVE]: 'INACTIVE',
};

/** The partner statuses a directory shows as `status`. */
export function partnerStatusesFor(status: string): ProviderStatus[] {
  return (Object.keys(DIRECTORY_STATUS) as ProviderStatus[]).filter(
    (k) => DIRECTORY_STATUS[k] === status,
  );
}

/**
 * Directory entries and partner organisations in one list, by name. Where both
 * have the same name the partner organisation is listed, as the patient lab
 * list does: it is the one patients book with.
 */
export function mergeByName<T extends { name: string }>(directory: T[], partners: T[]): T[] {
  const partnerNames = new Set(partners.map((p) => p.name.trim().toLowerCase()));
  return [
    ...partners,
    ...directory.filter((d) => !partnerNames.has(d.name.trim().toLowerCase())),
  ].sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * How many organisations a directory page lists, and how many of them are live
 * (verified or active).
 */
export function countDirectory(
  directory: { name: string; status: string }[],
  partners: { name: string; status: ProviderStatus }[],
): { listed: number; live: number } {
  const all = mergeByName<{ name: string; status: string }>(
    directory,
    partners.map((p) => ({
      name: p.name,
      status: DIRECTORY_STATUS[p.status] ?? 'PENDING',
    })),
  );
  return {
    listed: all.length,
    live: all.filter((o) => o.status === 'VERIFIED' || o.status === 'ACTIVE')
      .length,
  };
}
