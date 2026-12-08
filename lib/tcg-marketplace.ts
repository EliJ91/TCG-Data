import {
  configuredMarketplaceSellerKey, managementVariant, marketplaceSellerKey, numericTcgId,
  type ManagementCard, type ManagementInventory, type Seller,
} from "./tcg-management";
import { apiFetch } from "./client-api";
import { marketplacePagePath, marketplaceProductIdSort, marketplaceProductLines as productLines, marketplacePageSize as pageSize,
  marketplaceMaxPages as maxRequests, type MarketplaceProductLine } from "./tcg-marketplace-page";
const maxListings=50_000;
const pageDelayMs=1000;
const refreshCooldownMs=60_000;
const refreshCooldownKey="tcg-management-marketplace-retry";
const marketplaceLock="tcg-management-marketplace-refresh";
type ProductLine = MarketplaceProductLine;
export type MarketplaceProgress = {productLine: ProductLine; completed: number; total: number};
type RefreshOptions = {
  allowed: boolean;
  onProgress: (progress: MarketplaceProgress)=>void;
  signal: AbortSignal;
};

function object(value: unknown) {
  return value && typeof value==="object" && !Array.isArray(value) ? value as Record<string,unknown> : null;
}

function text(value: unknown) {
  if (typeof value==="string") return value.trim();
  return typeof value==="number" && Number.isSafeInteger(value) ? String(value) : "";
}

function count(value: unknown) {
  const raw=text(value);
  const result=Number(raw);
  return /^\d+$/.test(raw) && Number.isSafeInteger(result)?result:null;
}

function readMarketplacePage(payload: unknown, sellerKey: string, productLine: ProductLine, from: number) {
  const root=object(payload);
  const group=Array.isArray(root?.results)?object(root.results[0]):null;
  const total=count(group?.totalResults??root?.totalResults);
  const products=group?.results;
  if (root?.success===false || group?.success===false || total===null ||
      (Array.isArray(root?.errors) && root.errors.length) || (Array.isArray(group?.errors) && group.errors.length) ||
      !Array.isArray(products) || products.length!==Math.min(pageSize,Math.max(total-from,0))) {
    throw Error("TCGplayer returned an incomplete or unrecognized inventory page.");
  }

  const productIds: string[]=[];
  const cards: ManagementCard[]=[];
  for (const value of products) {
    const product=object(value);
    const productId=numericTcgId(text(product?.productId));
    const name=text(product?.productName);
    const returnedLine=text(product?.productLineName).normalize("NFKD").replace(/\p{M}/gu,"")
      .toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"");
    if (!productId || !name || (returnedLine && returnedLine!==productLine) ||
        !Array.isArray(product?.listings) || !product.listings.length) {
      throw Error("TCGplayer returned a product without verifiable storefront listings.");
    }
    productIds.push(productId);
    for (const item of product.listings) {
      const listing=object(item);
      const listingId=text(listing?.listingId);
      const quantity=count(listing?.quantity);
      if (text(listing?.sellerKey).toLowerCase()!==sellerKey) {
        throw Error("TCGplayer returned a listing that could not be verified for the configured Seller Key.");
      }
      if (!/^[\w-]{1,100}$/.test(listingId) || quantity===null || quantity<1) {
        throw Error("TCGplayer returned a listing with an invalid ID or quantity.");
      }
      if (cards.length>=maxListings) throw Error("TCGplayer exceeded the listing limit for one refresh.");
      cards.push({
        key:"listing:"+listingId, listingId, productId, name,
        // TCGplayer uses productConditionId for the SKU in its catalog API.
        skuId:numericTcgId(text(listing?.productConditionId)),
        number:text(object(product.customAttributes)?.number),
        set:text(product.setName), setCode:text(product.setCode), rarity:text(product.rarityName),
        ...managementVariant(text(listing?.condition),text(listing?.printing),text(listing?.language)),
        quantity,image:"",
      });
    }
  }
  return {total,productIds,cards};
}

export class MarketplaceRequestError extends Error {
  readonly retryAt: number;

  constructor(status: number, retryAfter: string | null) {
    const now=Date.now();
    const seconds=retryAfter===null?null:count(retryAfter);
    const resume=seconds===null?(retryAfter?Date.parse(retryAfter):NaN):now+seconds*1000;
    const reason=status===429?"TCGplayer rate-limited the refresh (HTTP 429)."
      :status===403?"TCGplayer denied the inventory request (HTTP 403)."
      :"TCGplayer inventory request failed (HTTP "+status+").";
    super(reason);
    this.retryAt=Math.max(now+refreshCooldownMs,Number.isFinite(resume)?Math.min(resume,8.64e15):0);
  }
}

export async function refreshMarketplaceInventory(seller: Seller, options: RefreshOptions) {
  if (!options.allowed) throw Error("Live inventory refresh requires TCGplayer’s permission.");
  if (!navigator.locks) throw Error("This browser cannot prevent simultaneous inventory refreshes.");
  return navigator.locks.request(marketplaceLock,{ifAvailable:true},async lock=>{
    if (!lock) throw Error("An inventory refresh is already running in another tab.");
    const retryAt=Number(localStorage.getItem(refreshCooldownKey));
    const seconds=Math.ceil((retryAt-Date.now())/1000);
    if (seconds>0) throw Error("TCGplayer refresh is paused for "+seconds+" more seconds.");
    let requested=false, upstreamRetryAt=0;
    try {
      return await fetchMarketplaceInventory(seller,{
        ...options,
        beforeRequest:()=>{
          // Keep the cooldown if the browser closes during a request.
          localStorage.setItem(refreshCooldownKey,String(Date.now()+refreshCooldownMs));
          requested=true;
        },
      });
    } catch (problem) {
      if (problem instanceof MarketplaceRequestError) upstreamRetryAt=problem.retryAt;
      throw problem;
    } finally {
      if (requested) localStorage.setItem(refreshCooldownKey,String(Math.max(Date.now()+refreshCooldownMs,upstreamRetryAt)));
    }
  });
}

// The caller persists the result only after both product lines finish successfully.
export async function fetchMarketplaceInventory(seller: Seller, options: RefreshOptions & {
  fetchPage?: typeof fetch;
  waitBetweenPages?: () => Promise<void>;
  beforeRequest?: () => void;
}): Promise<ManagementInventory> {
  if (!options.allowed) throw Error("Live inventory refresh requires TCGplayer’s permission.");
  const sellerKey=marketplaceSellerKey(configuredMarketplaceSellerKey(seller));
  if (!sellerKey) throw Error("Enter your TCGplayer Seller Key in Settings before refreshing.");

  const fetchedCards: ManagementCard[]=[];
  const fetchedProducts=new Set<string>();
  const repeatedIds=new Set<string>();
  const deadline=AbortSignal.any([options.signal,AbortSignal.timeout(120_000)]);
  const request=options.fetchPage??apiFetch;
  const wait=options.waitBetweenPages??(()=>new Promise<void>(resolve=>setTimeout(resolve,pageDelayMs)));
  let requests=0;
  for (const productLine of productLines) {
    let total: number | null=null;
    let from=0;
    let lastProductId="";
    do {
      if (requests>=maxRequests) throw Error("Inventory exceeds the request limit for one refresh.");
      if (requests>0) await wait();
      deadline.throwIfAborted();
      options.beforeRequest?.();
      requests++;
      const response=await request(marketplacePagePath,{
        method:"POST",headers:{"Content-Type":"application/json"},credentials:"omit",redirect:"error",
        referrerPolicy:"no-referrer",cache:"no-store",signal:AbortSignal.any([deadline,AbortSignal.timeout(12_000)]),
        body:JSON.stringify({sellerKey,productLine,from,sort:marketplaceProductIdSort}),
      });
      const retryAfter=response.headers.get("Retry-After");
      if (response.status===403 || response.status===429 || (!response.ok && retryAfter!==null)) {
        throw new MarketplaceRequestError(response.status,retryAfter);
      }
      if (!response.ok) {
        const failure=object(await response.json().catch(()=>null));
        throw Error(text(failure?.error)||"TCGplayer inventory request failed (HTTP "+response.status+").");
      }
      let payload: unknown;
      try { payload=await response.json(); }
      catch { throw Error("TCGplayer returned an unreadable inventory response."); }
      const page=readMarketplacePage(payload,sellerKey,productLine,from);
      if (total!==null && total!==page.total) {
        throw Error("TCGplayer’s inventory count changed during the refresh.");
      }
      total=page.total;
      if (requests-1+Math.max(1,Math.ceil((total-from)/pageSize))+(productLine==="pokemon"?1:0)>maxRequests) {
        throw Error("Inventory exceeds the request limit for one refresh.");
      }
      for (const id of page.productIds) {
        if (fetchedProducts.has(id)) {
          repeatedIds.add(id);
          continue;
        }
        if (id.length<lastProductId.length || (id.length===lastProductId.length && id<lastProductId)) {
          throw Error("TCGplayer returned inventory products out of Product ID order.");
        }
        fetchedProducts.add(id);
        lastProductId=id;
      }
      if (fetchedCards.length+page.cards.length>maxListings) throw Error("TCGplayer exceeded the listing limit for one refresh.");
      fetchedCards.push(...page.cards);
      from+=page.productIds.length;
      options.onProgress({productLine,completed:from,total});
    } while (from<total);
  }
  deadline.throwIfAborted();

  const cards=new Map<string,ManagementCard>();
  const repeatedProducts=new Map<string,ManagementCard[]>();
  let duplicates=0;
  for (const card of fetchedCards) {
    if (repeatedIds.has(card.productId)) {
      const group=repeatedProducts.get(card.productId);
      if (group) group.push(card);
      else repeatedProducts.set(card.productId,[card]);
      continue;
    }
    const prior=cards.get(card.key);
    if (prior) {
      if (JSON.stringify(prior)!==JSON.stringify(card)) throw Error("TCGplayer returned conflicting data for listing "+card.listingId+".");
      duplicates++;
    } else cards.set(card.key,card);
  }

  const identity={name:seller.name,id:seller.id};
  return {cards:[...cards.values()],identity,seller:identity,marketplaceSellerKey:sellerKey,
    repeatedProducts:[...repeatedProducts].map(([productId,variants])=>({productId,variants})),
    duplicates,conflicts:0,invalidQuantities:0,filename:"TCGplayer storefront",importedAt:Date.now(),complete:repeatedIds.size===0};
}
