import { listSemanticEntities } from './memory.ts';
import {
  buildCleanArticleSlug,
  computeWordBudget,
  decimalToBanglaWords,
  integerToBanglaWords,
  normalizeBanglaBroadcastScriptWithEntities,
  normalizeEditorialCategory,
  PORTAL_CATEGORIES,
  toAsciiDigits,
} from './normalizerCore.ts';

export {
  buildCleanArticleSlug,
  computeWordBudget,
  decimalToBanglaWords,
  integerToBanglaWords,
  normalizeEditorialCategory,
  PORTAL_CATEGORIES,
  toAsciiDigits,
};

export function normalizeBanglaBroadcastScript(rawText: string, tenantId?: string) {
  const entities = listSemanticEntities(tenantId);
  return normalizeBanglaBroadcastScriptWithEntities(rawText, entities);
}
