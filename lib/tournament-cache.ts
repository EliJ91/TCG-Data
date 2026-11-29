import { DAY, withDemandRowListed, type DemandAnalysis, type DemandCsv, type DemandView, type TournamentDecks } from "./tournament-demand";

export type CachedTournament = TournamentDecks & {savedAt: number};

function openDemandCache() {
  return new Promise<IDBDatabase>((resolve,reject)=>{
    const request=indexedDB.open("tcg-data-tournament-demand",1);
    request.onupgradeneeded=()=>{
      request.result.createObjectStore("workspace");
      request.result.createObjectStore("tournaments",{keyPath:"id"});
    };
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });
}

async function request<T>(name: string, operation: (store: IDBObjectStore)=>IDBRequest<T>, mode: IDBTransactionMode="readonly") {
  const db=await openDemandCache();
  try {
    return await new Promise<T>((resolve,reject)=>{
      const tx=db.transaction(name,mode);
      const value=operation(tx.objectStore(name));
      tx.oncomplete=()=>resolve(value.result);
      tx.onabort=()=>reject(tx.error??new Error("Tournament storage was interrupted."));
    });
  } finally { db.close(); }
}

export async function readDemandWorkspace(scope: string) {
  const [csv,analysis,view]=await Promise.all([
    readDemandCsv(scope),
    request<DemandAnalysis|undefined>("workspace",store=>store.get([scope,"csv-analysis"])),
    request<DemandView|undefined>("workspace",store=>store.get([scope,"settings"])),
  ]);
  return {csv,analysis,view};
}

export const readDemandCsv = (scope: string) =>
  request<DemandCsv|undefined>("workspace",store=>store.get([scope,"csv"]));
export const saveDemandCsv = (scope: string, value: DemandCsv) =>
  request("workspace",store=>{
    store.delete([scope,"csv-analysis"]);
    return store.put(value,[scope,"csv"]);
  },"readwrite");

async function writeForDemandCsv<T>(scope: string, version: string, write: (store: IDBObjectStore,csv: DemandCsv)=>T) {
  const db=await openDemandCache();
  try {
    return await new Promise<T|undefined>((resolve,reject)=>{
      const tx=db.transaction("workspace","readwrite");
      const store=tx.objectStore("workspace");
      const read=store.get([scope,"csv"]);
      let value: T|undefined;
      let failure: unknown;
      read.onsuccess=()=>{
        const csv=read.result as DemandCsv|undefined;
        if (csv?.version!==version) return;
        try { value=write(store,csv); }
        catch (error) { failure=error;tx.abort(); }
      };
      tx.oncomplete=()=>resolve(value);
      tx.onabort=()=>reject(failure??tx.error??new Error("Tournament storage was interrupted."));
    });
  } finally { db.close(); }
}

export const setDemandRowListed = (scope: string, version: string, index: number, listed: boolean) =>
  writeForDemandCsv(scope,version,(store,csv)=>{
    const next=withDemandRowListed(csv,index,listed);
    store.put(next,[scope,"csv"]);
    return next;
  });

export async function saveDemandAnalysis(scope: string, value: DemandAnalysis) {
  const saved=await writeForDemandCsv(scope,value.inventory.version,store=>{
    store.put(value,[scope,"csv-analysis"]);
    return true;
  });
  if (!saved) return false;
  if (value.cachedOnly) return true;
  // Trim older public standings only after the new comparison is durably saved.
  const db=await openDemandCache().catch(()=>null);
  if (!db) return true;
  try {
    await new Promise<void>(resolve=>{
      const tx=db.transaction("tournaments","readwrite");
      const cursor=tx.objectStore("tournaments").openCursor();
      cursor.onsuccess=()=>{
        const row=cursor.result;
        if (!row) return;
        if (Date.parse((row.value as CachedTournament).date)<value.asOf-30*DAY) row.delete();
        row.continue();
      };
      tx.oncomplete=tx.onabort=()=>resolve();
    });
  } finally { db.close(); }
  return true;
}
export const saveDemandView = (scope: string, value: DemandView) =>
  request("workspace",store=>store.put(value,[scope,"settings"]),"readwrite");
export const readTournamentDecks = () =>
  request<CachedTournament[]>("tournaments",store=>store.getAll());
export const saveTournamentDecks = (value: CachedTournament) =>
  request("tournaments",store=>store.put(value),"readwrite");
