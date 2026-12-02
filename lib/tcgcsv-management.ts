import { apiFetch } from "./client-api";
import { mergeDailyPrices, type DailyPrice, type DailyPrices, type ManagementInventory } from "./tcg-management";

export const tcgCsvBatchSize=8;
export const tcgCsvPricesPath="/api/management/tcgcsv-prices";
export type TcgCsvSet = {categoryId: 3|85; groupId: number; productIds: string[]};
export type TcgCsvSetPrices = {categoryId: 3|85; groupId: number; publishedAt: number; prices: DailyPrice[]};
export type TcgCsvBatch = {sets: TcgCsvSetPrices[]; incomplete: boolean; warning?: string};
export const tcgCsvSetKey=(set: Pick<TcgCsvSet,"categoryId"|"groupId">)=>set.categoryId+"/"+set.groupId;

export async function refreshStorefrontPrices(inventory: ManagementInventory, previous: ManagementInventory["tcgcsv"],
  signal: AbortSignal): Promise<NonNullable<ManagementInventory["tcgcsv"]>> {
  const groups=new Map<string,{categoryId: 3|85;groupId: number;productIds: Set<string>}>();
  const productIds=new Set<string>();
  let incomplete=false;
  for (const card of inventory.cards) {
    productIds.add(card.productId);
    if (!card.priceCategory || !card.priceGroup) {incomplete=true;continue;}
    const set={categoryId:card.priceCategory,groupId:card.priceGroup};
    const key=tcgCsvSetKey(set);
    let group=groups.get(key);
    if (!group) {
      group={...set,productIds:new Set()};
      groups.set(key,group);
    }
    group.productIds.add(card.productId);
  }
  let prices: DailyPrices=Object.fromEntries(Object.entries(previous?.prices??{}).filter(([id])=>productIds.has(id)));
  const previousIds=new Set(Object.keys(prices));
  const timestamps: number[]=[];
  const sets=[...groups.values()].map(set=>({...set,productIds:[...set.productIds]}));
  for (let start=0;start<sets.length;start+=tcgCsvBatchSize) {
    const batch=sets.slice(start,start+tcgCsvBatchSize);
    const requested=new Map(batch.map(set=>[tcgCsvSetKey(set),new Set(set.productIds)]));
    try {
      const response=await apiFetch(tcgCsvPricesPath,{method:"POST",headers:{"Content-Type":"application/json"},
        signal:AbortSignal.any([signal,AbortSignal.timeout(45_000)]),body:JSON.stringify(batch)});
      if (!response.ok) throw Error("TCGCSV prices could not be retrieved.");
      const result=await response.json() as TcgCsvBatch;
      incomplete ||= result.incomplete;
      for (const set of result.sets) {
        const ids=requested.get(tcgCsvSetKey(set));
        if (!ids) continue;
        for (const id of ids) {
          delete prices[id];
          previousIds.delete(id);
        }
        const relevant=set.prices.filter(price=>ids.has(price.productId));
        prices=mergeDailyPrices(prices,relevant);
        if (relevant.some(price=>price.cents!==null)) timestamps.push(set.publishedAt);
        requested.delete(tcgCsvSetKey(set));
      }
      incomplete ||= requested.size>0;
    } catch (problem) {
      if (signal.aborted) throw problem;
      incomplete=true;
      break;
    }
  }
  if (previousIds.size && previous?.publishedAt) timestamps.push(previous.publishedAt);
  return {prices,publishedAt:timestamps.length?Math.min(...timestamps):null,incomplete};
}
