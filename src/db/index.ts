import { budgetAlertHook } from './planning.ts';
import { Space } from './space.ts';

/** Open (and migrate) a space database with the standard post-commit hooks installed. */
export function openSpace(path: string, baseCurrency?: string): Space {
  const space = new Space(path);
  if (baseCurrency && !space.getMeta('base_currency')) space.setMeta('base_currency', baseCurrency);
  space.onPosted(budgetAlertHook);
  return space;
}

export { Space };
