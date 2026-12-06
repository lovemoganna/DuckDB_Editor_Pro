import {beforeEach,it,expect,vi} from 'vitest';
const api=vi.hoisted(()=>({scope:{catalog:'other',schema:'main'},tables:['orders.with.dot'],switch:vi.fn(),app:{setCurrentDatabase:vi.fn(),setTables:vi.fn(),setCurrentTable:vi.fn(),setActiveDataset:vi.fn(),setActiveTab:vi.fn()},pivot:vi.fn()}));
vi.mock('./duckdbService',()=>({duckDBService:{getCurrentCatalogAndSchema:async()=>api.scope,getTables:async()=>api.tables,switchAnalysisContext:api.switch}}));
vi.mock('../hooks/store/useAppStore',()=>({useAppStore:{getState:()=>api.app}}));
vi.mock('../hooks/store/useAnalysisWorkspace',()=>({openPivotAnalysis:api.pivot}));
import {openImportedTable} from './importNavigation';
beforeEach(()=>{vi.clearAllMocks();api.scope={catalog:'other',schema:'main'};api.tables=['orders.with.dot'];api.switch.mockImplementation(async target=>{api.scope=target.kind==='database'?{catalog:target.id,schema:'main'}:{...api.scope,schema:target.id};return api.scope;});});
it('opens the captured import scope and source even after selection changes',async()=>{
 await openImportedTable({catalog:'source',schema:'sales',table:'orders.with.dot'},'analysis');
 expect(api.switch.mock.calls.map(call=>call[0])).toEqual([{kind:'database',id:'source'},{kind:'schema',id:'sales'}]);
 expect(api.pivot).toHaveBeenCalledWith(expect.objectContaining({catalog:'source',schema:'sales',table:'orders.with.dot',sql:'SELECT * FROM "source"."sales"."orders.with.dot"'}));
});
it('reports a deleted imported table rather than opening the current selection',async()=>{
 api.tables=[];await expect(openImportedTable({catalog:'source',schema:'sales',table:'deleted'},'analysis')).rejects.toThrow('已不存在');expect(api.pivot).not.toHaveBeenCalled();
});
