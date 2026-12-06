// @vitest-environment jsdom
import {beforeEach,it,expect,vi} from 'vitest';
import {defaultPivot,pivotDrafts,pivotDefinitionKey} from './pivotExperience';
import {retainPivotDraft,restorePivotDraft} from './pivotDraftStorage';
const source={id:'generic',name:'Measurements',catalog:'test',schema:'main',kind:'query' as const,version:1,sql:'SELECT * FROM measurements',fields:[{name:'category',type:'VARCHAR'},{name:'value',type:'INTEGER'}]};
const initial=defaultPivot(source);
beforeEach(()=>{vi.restoreAllMocks();localStorage.clear();pivotDrafts.clear();});
it('recovers edits and pending manual filters after the session cache is cleared',()=>{
 const edited={...initial,title:'Recovered',filters:[{column:'value',op:'>' as const,value:'10'}]};
 expect(retainPivotDraft('key',{definition:edited,manualApply:true,appliedDefinition:initial})).toBe(true);pivotDrafts.clear();
 const restored=restorePivotDraft('key',initial);expect(restored.draft?.definition).toEqual(edited);expect(restored.draft?.manualApply).toBe(true);expect(restored.draft?.appliedDefinition?.filters).toEqual([]);
});
it('retains the old draft when fields disappear or source context changes',()=>{
 retainPivotDraft('key',{definition:{...initial,filters:[{column:'value',op:'>',value:'10'}]}});pivotDrafts.clear();const before=localStorage.getItem('duckdb-pivot-drafts-v1');
 expect(restorePivotDraft('key',{...initial,source:{...source,fields:[source.fields[0]]}}).notice).toMatch(/字段/);
 expect(restorePivotDraft('key',{...initial,source:{...source,catalog:'other'}}).draft).toBeUndefined();expect(localStorage.getItem('duckdb-pivot-drafts-v1')).toBe(before);
});
it('does not replace a newer formally saved analysis with an older draft',()=>{
 retainPivotDraft('key',{definition:{...initial,title:'Old edit'},savedKey:pivotDefinitionKey(initial)});pivotDrafts.clear();
 expect(restorePivotDraft('key',{...initial,title:'New saved version'},'saved-id').notice).toMatch(/已有|已在其他位置更新/);
});
it('reports storage failure while retaining the current session draft',()=>{
 vi.spyOn(Storage.prototype,'setItem').mockImplementation(()=>{throw new Error('quota');});expect(retainPivotDraft('key',{definition:initial})).toBe(false);expect(pivotDrafts.get('key')?.definition).toEqual(initial);
});
