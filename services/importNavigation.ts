export interface ImportedTableRef { catalog: string; schema: string; table: string }

/** Keep the import destination, even if the user selects another table later. */
export async function openImportedTable(ref: ImportedTableRef, mode: 'data' | 'analysis'): Promise<void> {
  const {duckDBService: engine} = await import('./duckdbService');
  let scope = await engine.getCurrentCatalogAndSchema();
  if (scope.catalog !== ref.catalog) scope = await engine.switchAnalysisContext({kind:'database',id:ref.catalog});
  if (scope.schema !== ref.schema) await engine.switchAnalysisContext({kind:'schema',id:ref.schema});
  scope = await engine.getCurrentCatalogAndSchema();
  if (scope.catalog !== ref.catalog || scope.schema !== ref.schema) throw new Error('无法恢复本次导入的数据范围');
  const tables = await engine.getTables();
  if (!tables.includes(ref.table)) throw new Error(`导入表「${ref.table}」已不存在，请重新选择数据`);
  scope = await engine.getCurrentCatalogAndSchema();
  if (scope.catalog !== ref.catalog || scope.schema !== ref.schema) throw new Error('数据范围已切换，请重新打开导入数据');
  const {useAppStore} = await import('../hooks/store/useAppStore');
  const {Tab} = await import('../types');
  const app = useAppStore.getState();
  app.setCurrentDatabase(ref.catalog); app.setTables(tables); app.setCurrentTable(ref.table);
  const quote = (name:string) => `"${name.replace(/"/g,'""')}"`;
  const source = {id:JSON.stringify([ref.catalog,ref.schema,ref.table]),name:ref.table,catalog:ref.catalog,schema:ref.schema,table:ref.table,
    kind:'table' as const,version:1,fields:[],sql:`SELECT * FROM ${[ref.catalog,ref.schema,ref.table].map(quote).join('.')}`};
  if (mode === 'analysis') {
    const {openPivotAnalysis} = await import('../hooks/store/useAnalysisWorkspace');
    openPivotAnalysis(source);
  } else {
    app.setActiveDataset(source);
    const {useDataViewStore} = await import('../hooks/store/useDataViewStore');
    const grid=useDataViewStore.getState();
    grid.setSortConfig([]);grid.setFilterQuery('');grid.setHiddenColumns(new Set());grid.setDataViewMode('grid');
    await Promise.all([grid.fetchTableData(ref.table,0,grid.pagination.limit,[],''),grid.fetchProfileData(ref.table)]);
    app.setActiveTab(Tab.DATA);
  }
}
