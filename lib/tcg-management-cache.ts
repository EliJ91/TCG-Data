import { defaultSeller, type Catalog, type ManagementInventory,
  type MarketSnapshot, type Seller } from "./tcg-management";
import { defaultManagementView, restoreManagementView, type ManagementView } from "./tcg-management-view";

type ManagementSource = "listed" | "owned" | "market";
type Issues = Partial<Record<ManagementSource,string>>;
export type ManagementWorkspace = {
  seller: Seller;
  listed: ManagementInventory | null;
  owned: ManagementInventory | null;
  market: MarketSnapshot | null;
  catalog: Catalog;
  view: ManagementView;
  issues: Issues;
};
export const emptyManagementWorkspace: ManagementWorkspace={
  seller:defaultSeller,listed:null,owned:null,market:null,catalog:{},view:defaultManagementView,issues:{},
};

function database() {
  return new Promise<IDBDatabase>((resolve,reject)=>{
    const opening=indexedDB.open("tcg-data-management",1);
    opening.onupgradeneeded=()=>opening.result.createObjectStore("workspace");
    opening.onsuccess=()=>resolve(opening.result);
    opening.onerror=()=>reject(opening.error);
    opening.onblocked=()=>reject(Error("TCG Management storage is busy in another tab."));
  });
}

async function transact<T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore, tx: IDBTransaction)=>()=>T) {
  const db=await database();
  try {
    return await new Promise<T>((resolve,reject)=>{
      const tx=db.transaction("workspace",mode);
      tx.onabort=()=>reject(tx.error??Error("TCG Management storage was interrupted."));
      tx.onerror=()=>reject(tx.error??Error("Could not save TCG Management data."));
      const read=operation(tx.objectStore("workspace"),tx);
      tx.oncomplete=()=>resolve(read());
    });
  } finally { db.close(); }
}

export async function readManagementWorkspace(scope: string): Promise<ManagementWorkspace> {
  return transact("readonly",store=>{
    const fields=Object.keys(emptyManagementWorkspace) as (keyof ManagementWorkspace)[];
    const pending=fields.map(key=>[key,store.get([scope,key])] as const);
    return ()=>{
      const workspace={...emptyManagementWorkspace,...Object.fromEntries(pending.filter(([,entry])=>entry.result!==undefined)
        .map(([key,entry])=>[key,entry.result]))};
      return {...workspace,view:restoreManagementView(workspace.view)};
    };
  });
}

export async function saveManagementPreference<K extends "seller"|"view">(scope: string, key: K, value: ManagementWorkspace[K]) {
  return transact("readwrite",store=>{
    store.put(value,[scope,key]);
    return ()=>undefined;
  });
}
export async function removeLegacyManagementCopies(scope: string, sources: ("owned"|"listed")[]) {
  return transact("readwrite",store=>{
    const currentIssues=store.get([scope,"issues"]);
    currentIssues.onsuccess=()=>{
      const issues: Issues={...currentIssues.result};
      for (const source of sources) {
        store.delete([scope,source]);
        delete issues[source];
      }
      store.put(issues,[scope,"issues"]);
    };
    return ()=>undefined;
  });
}
