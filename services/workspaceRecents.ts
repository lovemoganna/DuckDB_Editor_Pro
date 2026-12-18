export interface WorkspaceVisit { catalog: string; schema?: string; visitedAt: number }
const key = 'duckdb-workspace-visits-v1';
export const WORKSPACE_VISITS_EVENT = 'duckdb-workspace-visits-updated';
let lastScope = '';

export function readWorkspaceVisits(): WorkspaceVisit[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(key) || '[]');
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    return parsed.filter((item): item is WorkspaceVisit => {
      if (!item || typeof item.catalog !== 'string' || !item.catalog.trim() || item.catalog.length > 256 || !Number.isFinite(item.visitedAt) || item.visitedAt <= 0 || ['memory','temp','system','duckdb_manager_workspace'].includes(item.catalog) || seen.has(item.catalog)) return false;
      if (typeof item.schema !== 'string' || !item.schema.trim() || item.schema === '__studio') delete item.schema;
      seen.add(item.catalog); return true;
    }).sort((a,b)=>b.visitedAt-a.visitedAt).slice(0,6);
  } catch { return []; }
}

/** Persist visits only after the engine has confirmed a real catalog. */
export function recordWorkspaceVisit(catalog: string, schema?: string): void {
  if (!catalog || !catalog.trim() || catalog.length > 256) return;
  const scope = JSON.stringify([catalog,schema]);
  if (scope === lastScope) return;
  lastScope = scope;
  if (['memory','temp','system','duckdb_manager_workspace'].includes(catalog)) return;
  const visits = [{catalog,schema,visitedAt:Date.now()},...readWorkspaceVisits().filter(item=>item.catalog!==catalog)].slice(0,6);
  try { localStorage.setItem(key,JSON.stringify(visits)); } catch { return; }
  window.dispatchEvent(new Event(WORKSPACE_VISITS_EVENT));
}

export function trackWorkspaceVisits(readScope:()=>Promise<{catalog:string;schema?:string}>):()=>void {
  let live = true, changedSinceRead = false;
  void readScope().then(scope=>{if(live && !changedSinceRead)recordWorkspaceVisit(scope.catalog,scope.schema);}).catch(()=>{});
  const changed = (event:Event)=>{
    const {catalog,schema}=(event as CustomEvent<{catalog?:unknown;schema?:unknown}>).detail || {};
    if(typeof catalog==='string'){changedSinceRead=true;recordWorkspaceVisit(catalog,typeof schema==='string'?schema:undefined);}
  };
  window.addEventListener('duckdb-database-changed',changed);
  return ()=>{live=false;window.removeEventListener('duckdb-database-changed',changed);};
}
