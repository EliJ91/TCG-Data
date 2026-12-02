import { AppError, database } from "./data";
import { parseTcgCsvPrices, type DailyPrice } from "./tcg-management";
import { tcgCsvBatchSize, tcgCsvSetKey, type TcgCsvBatch, type TcgCsvSet } from "./tcgcsv-management";

const day=86_400_000;
const backoffMs=600_000;
const manifest="manifest";
const lease="lease";
type State={checkedAt: number; publishedAt: number; retryAt: number; warning?: string};
type CachedSet={publishedAt: number; prices: DailyPrice[]};
const initial: State={checkedAt:0,publishedAt:0,retryAt:0};
const cacheId=(owner: string,key: string)=>owner+"|tcgcsv:"+key;

function validateSets(body: unknown): TcgCsvSet[] {
  if (!Array.isArray(body) || !body.length || body.length>tcgCsvBatchSize) throw new AppError("Invalid price sets.");
  const keys=new Set<string>();
  let products=0;
  return body.map((value: Partial<TcgCsvSet> | null)=>{
    if (!value || (value.categoryId!==3 && value.categoryId!==85) || typeof value.groupId!=="number" ||
        !Number.isSafeInteger(value.groupId) || value.groupId<1 || value.groupId>2_147_483_647 ||
        !Array.isArray(value.productIds) || !value.productIds.length ||
        (products+=value.productIds.length)>5_000 ||
        value.productIds.some(id=>typeof id!=="string" || !/^[1-9]\d{0,11}$/.test(id))) {
      throw new AppError("Invalid price set or product IDs.");
    }
    const set={categoryId:value.categoryId,groupId:value.groupId,productIds:value.productIds};
    const key=tcgCsvSetKey(set);
    if (keys.has(key)) throw new AppError("Each price set must be requested once.");
    keys.add(key);
    return set;
  });
}

async function readCache(owner: string, keys: string[]) {
  const ids=keys.map(key=>cacheId(owner,key));
  const {results}=await database().prepare(`SELECT id,data FROM api_cache WHERE owner=? AND id IN (${ids.map(()=>"?").join(",")})`)
    .bind(owner,...ids).all<{id: string;data: string}>();
  const prefix=cacheId(owner,"").length;
  return new Map(results.map(row=>[row.id.slice(prefix),JSON.parse(row.data)]));
}

async function saveCache(owner: string, key: string, value: State|CachedSet) {
  const data=JSON.stringify(value);
  if (data.length>1_800_000) throw Error("TCGCSV price file exceeds the cache limit.");
  await database().prepare("INSERT INTO api_cache (id,owner,fetched_at,data) VALUES (?,?,?,?) "+
    "ON CONFLICT(id) DO UPDATE SET fetched_at=excluded.fetched_at,data=excluded.data")
    .bind(cacheId(owner,key),owner,Date.now(),data).run();
}

class SourceError extends Error {
  constructor(status: number, readonly retryAt: number) {super("TCGCSV returned HTTP "+status+".");}
}

async function source(path: string, signal: AbortSignal, emptyIfMissing=false) {
  // Separate every upstream request, including the first request of a new batch.
  await new Promise(resolve=>setTimeout(resolve,125));
  signal.throwIfAborted();
  const response=await fetch("https://tcgcsv.com/"+path,{
    headers:{"User-Agent":"SortSwiftMarket/1.0"},redirect:"manual",
    signal:AbortSignal.any([signal,AbortSignal.timeout(5_000)]),
  });
  if (emptyIfMissing && response.status===404) return null;
  if (!response.ok) {
    const after=response.headers.get("Retry-After")??"";
    const now=Date.now();
    const retry=/^\d+$/.test(after)?now+Number(after)*1000:Date.parse(after);
    if (response.body) await response.body.cancel().catch(()=>{});
    throw new SourceError(response.status,Number.isFinite(retry)?Math.max(now+backoffMs,retry):now+backoffMs);
  }
  return response;
}

export async function storefrontPrices(owner: string, body: unknown, signal: AbortSignal): Promise<TcgCsvBatch> {
  const sets=validateSets(body);
  const keys=[manifest,...sets.map(tcgCsvSetKey)];
  let cache=await readCache(owner,keys);
  let state=(cache.get(manifest) as State|undefined)??initial;
  const needsSync=()=>Date.now()>=state.retryAt && (Date.now()-state.checkedAt>=day ||
    sets.some(set=>(cache.get(tcgCsvSetKey(set)) as CachedSet|undefined)?.publishedAt!==state.publishedAt));
  if (needsSync()) {
    const db=database(), now=Date.now(), token=crypto.randomUUID();
    const acquired=await db.prepare("INSERT INTO api_cache (id,owner,fetched_at,data) VALUES (?,?,?,?) "+
      "ON CONFLICT(id) DO UPDATE SET fetched_at=excluded.fetched_at,data=excluded.data "+
      "WHERE api_cache.fetched_at<=? RETURNING id")
      .bind(cacheId(owner,lease),owner,now+120_000,token,now).first();
    if (acquired) {
      try {
        cache=await readCache(owner,keys);
        state=(cache.get(manifest) as State|undefined)??initial;
        if (needsSync()) {
          if (Date.now()-state.checkedAt>=day) {
            const version=await source("last-updated.txt",signal);
            const publishedAt=Date.parse(await version!.text());
            if (!Number.isFinite(publishedAt) || publishedAt<=0 || publishedAt<state.publishedAt)
              throw Error("TCGCSV returned an invalid publication date.");
            state={checkedAt:Date.now(),publishedAt,retryAt:0};
            await saveCache(owner,manifest,state);
          }
          for (const set of sets) {
            const key=tcgCsvSetKey(set);
            if ((cache.get(key) as CachedSet|undefined)?.publishedAt===state.publishedAt) continue;
            const response=await source("tcgplayer/"+key+"/prices",signal,true);
            const data={publishedAt:state.publishedAt,prices:response?parseTcgCsvPrices(await response.json()):[]};
            await saveCache(owner,key,data);
            cache.set(key,data);
          }
        }
      } catch (problem) {
        if (signal.aborted) throw problem;
        state={...state,retryAt:problem instanceof SourceError?problem.retryAt:Date.now()+backoffMs,
          warning:problem instanceof Error?problem.message:"TCGCSV is unavailable."};
        await saveCache(owner,manifest,state);
      } finally {
        await db.prepare("DELETE FROM api_cache WHERE id=? AND owner=? AND data=?").bind(cacheId(owner,lease),owner,token).run();
      }
    }
  }
  let incomplete=Date.now()-state.checkedAt>=day;
  const results=sets.flatMap(set=>{
    const cached=cache.get(tcgCsvSetKey(set)) as CachedSet|undefined;
    if (!cached) {incomplete=true;return [];}
    incomplete ||= cached.publishedAt!==state.publishedAt;
    const ids=new Set(set.productIds);
    return [{categoryId:set.categoryId,groupId:set.groupId,publishedAt:cached.publishedAt,
      prices:cached.prices.filter(price=>ids.has(price.productId))}];
  });
  return {sets:results,incomplete,...(incomplete && state.warning?{warning:state.warning}:{})};
}
