import type { AnalysisRecord } from './analysisObjects';

export function isAutomaticAnalysis(record: AnalysisRecord): boolean {
  if (record.origin) return record.origin === 'automatic';
  // Legacy discovery records have deterministic IDs. Preserve custom notes as user work.
  return /^analysis:(discovered|executive):/.test(record.id)
    && /^(数据概况：|自动发现的探索起点|指标口径：)/.test(record.note);
}
