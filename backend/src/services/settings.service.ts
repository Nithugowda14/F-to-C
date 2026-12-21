import { BusinessSetting, IBusinessSetting } from '../models/BusinessSetting';
import { cacheDeletePrefix, cacheGet, cacheSet } from '../config/redis';

const CACHE_KEY = 'settings:global';

export async function getBusinessSettings(): Promise<IBusinessSetting> {
  const cached = await cacheGet<IBusinessSetting>(CACHE_KEY);
  if (cached) return cached;

  let settings = await BusinessSetting.findOne({ key: 'global' }).lean();
  if (!settings) {
    const created = await BusinessSetting.create({ key: 'global' });
    settings = created.toObject() as unknown as typeof settings;
  }
  await cacheSet(CACHE_KEY, settings, 60);
  return settings as unknown as IBusinessSetting;
}

export async function invalidateSettingsCache(): Promise<void> {
  await cacheDeletePrefix('settings:');
}
