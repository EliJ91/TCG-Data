import { configuredMarketplaceSellerKey, defaultSeller, mergeDailyPrices, type Catalog, type CatalogCard, type DailyPrice, type ManagementInventory,
  type MarketSnapshot, type Seller } from "./tcg-management";
import { defaultManagementView, restoreManagementView, type ManagementView } from "./tcg-management-view";

export type ManagementSource = "listed" | "owned" | "market";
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

export async function flagManagementIssue(scope: string, keys: ManagementSource[], message: string) {
  return transact("readwrite",store=>{
    const request=store.get([scope,"issues"]);
    let issues: Issues={};
    request.onsuccess=()=>{
      issues={...request.result,...Object.fromEntries(keys.map(key=>[key,message]))};
      store.put(issues,[scope,"issues"]);
    };
    return ()=>issues;
  });
}

type Imports = {owned?: ManagementInventory;
  prices?: {entries: DailyPrice[]; filenames: string[]; importedAt: number}; catalog?: CatalogCard[]};

export async function saveMarketplaceSnapshot(scope: string, snapshot: ManagementInventory, startedAt: number) {
  if (!snapshot.complete || !snapshot.marketplaceSellerKey) throw Error("Only complete storefront inventory can be saved.");
  return transact("readwrite",store=>{
    const settings=store.get([scope,"seller"]);
    const oldSnapshot=store.get([scope,"listed"]);
    const currentIssues=store.get([scope,"issues"]);
    let patch: Pick<ManagementWorkspace,"listed"|"issues"> | null=null;
    currentIssues.onsuccess=()=>{
      const seller=(settings.result??defaultSeller) as Seller;
      const previous=oldSnapshot.result as ManagementInventory|undefined;
      if (snapshot.marketplaceSellerKey!==configuredMarketplaceSellerKey(seller) ||
          (previous && previous.importedAt>startedAt)) return;
      const issues: Issues={...currentIssues.result};
      delete issues.listed;
      patch={listed:snapshot,issues};
      store.put(snapshot,[scope,"listed"]);
      store.put(issues,[scope,"issues"]);
    };
    return ()=>patch;
  });
}

export async function saveManagementImports(scope: string, input: Imports) {
  return transact("readwrite",(store,tx)=>{
    const patch: Partial<ManagementWorkspace>={};
    const currentOwned=input.owned?store.get([scope,"owned"]):null;
    const currentIssues=store.get([scope,"issues"]);
    currentIssues.onsuccess=()=>{
      try {
        const issues: Issues={...currentIssues.result};
        if (input.owned) {
          const previous=currentOwned?.result as ManagementInventory|undefined;
          if (previous?.csvRevision && previous.importedAt>input.owned.importedAt) {
            patch.owned=previous;
          } else {
            patch.owned=input.owned;
            delete issues.owned;
            store.put(input.owned,[scope,"owned"]);
          }
        }
        if (input.prices) delete issues.market;
        patch.issues=issues;
        store.put(issues,[scope,"issues"]);
      } catch { tx.abort(); }
    };
    if (input.prices) {
      const {entries,filenames,importedAt}=input.prices;
      const request=store.get([scope,"market"]);
      request.onsuccess=()=>{
        try {
          const current=request.result as MarketSnapshot|undefined;
          patch.market={prices:mergeDailyPrices(current?.prices??{},entries),importedAt,files:filenames};
          store.put(patch.market,[scope,"market"]);
        } catch { tx.abort(); }
      };
    }
    if (input.catalog) {
      const incoming=input.catalog;
      const request=store.get([scope,"catalog"]);
      request.onsuccess=()=>{
        try {
          patch.catalog={...request.result,...Object.fromEntries(incoming.map(card=>[card.productId,card]))};
          store.put(patch.catalog,[scope,"catalog"]);
        } catch { tx.abort(); }
      };
    }
    return ()=>patch;
  });
}
