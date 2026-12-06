import {beforeEach,it,expect,vi} from 'vitest';
const api=vi.hoisted(()=>({read:vi.fn()}));
vi.mock('../duckdbService',()=>({duckDBService:{getCurrentCatalogAndSchema:async()=>({catalog:'test',schema:'main'}),readQuery:api.read,readQueryBatchWithParams:async(args:any[])=>[await api.read(args[0].sql)]}}));
import {runAnalysis} from './pipeline';
import {defaultPivot,pivotToSpec,compiledPivotSql} from './pivotExperience';
const source={id:'generic',name:'Measurements',catalog:'test',schema:'main',table:'measurements',kind:'table' as const,version:1,sql:'SELECT category, value FROM test.main.measurements',fields:[{name:'category',type:'VARCHAR'},{name:'value',type:'INTEGER'}]};
const definition={...defaultPivot(source),limit:2};
beforeEach(()=>vi.clearAllMocks());
it('does not mark exactly N combinations as truncated',async()=>{
 api.read.mockResolvedValue([{category:'a','记录数':'1'},{category:'b','记录数':'1'}]);
 const result=await runAnalysis(pivotToSpec(definition),{skipDatasetResolve:true,probeLimit:true});
 expect(api.read).toHaveBeenCalledWith(expect.stringMatching(/LIMIT 3;/));expect(result.hasMore).toBe(false);expect(result.rows).toHaveLength(2);
 expect(result.sql).toBe(compiledPivotSql(definition));expect(result.sql).toMatch(/LIMIT 2;/);
});
it('confirms N+1 and removes the probe row from rows and chart data',async()=>{
 api.read.mockResolvedValue([{category:'a','记录数':'1'},{category:'b','记录数':'1'},{category:'probe','记录数':'1'}]);
 const result=await runAnalysis(pivotToSpec(definition),{skipDatasetResolve:true,probeLimit:true,isCurrent:()=>true});
 expect(result.hasMore).toBe(true);expect(result.rows.map(row=>row.category)).toEqual(['a','b']);expect(JSON.stringify(result.chart)).not.toContain('probe');expect(result.spec.topN?.n).toBe(2);
});
it('does not impose an artificial limit on unlimited results',async()=>{
 api.read.mockResolvedValue([{category:'a','记录数':'1'}]);
 const result=await runAnalysis(pivotToSpec({...definition,limit:0}),{skipDatasetResolve:true,probeLimit:true});expect(api.read.mock.calls[0][0]).not.toMatch(/LIMIT/);expect(result.hasMore).toBe(false);
});
