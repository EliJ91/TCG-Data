import {
  configuredMarketplaceSellerKey, managementVariant, marketplaceSellerKey, moneyCents, numericTcgId,
  type ManagementCard, type ManagementInventory, type Seller,
} from "./tcg-management";

const endpoint="https://mp-search-api.tcgplayer.com/v1/search/request?q=&isList=true&mpfev=1953";
const productLines=["pokemon","pokemon-japan"] as const;
const pageSize=50;
const maxRequests=100;
const maxListings=50_000;
type ProductLine = typeof productLines[number];
export type MarketplaceProgress = {productLine: ProductLine; completed: number; total: number};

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
        quantity, listPrice:moneyCents(listing?.sellerPrice), shippingPrice:moneyCents(listing?.sellerShippingPrice),
        marketPrice:moneyCents(product.marketPrice)||null, skuMarketPrice:false, image:"",
      });
    }
  }
  return {total,productIds,cards};
}

export class MarketplaceRateLimitError extends Error {
  readonly retryAt: number;

  constructor(retryAfter: string | null) {
    const seconds=retryAfter===null?null:count(retryAfter);
    const resume=seconds===null?(retryAfter?Date.parse(retryAfter):NaN):Date.now()+seconds*1000;
    const retryAt=Number.isFinite(resume)?Math.max(Date.now()+1000,resume):Date.now()+60_000;
    super("TCGplayer rate-limited the refresh. Try again after "+new Date(retryAt).toLocaleTimeString()+".");
    this.retryAt=retryAt;
  }
}

// The caller persists the result only after both product lines finish successfully.
export async function fetchMarketplaceInventory(seller: Seller, options: {
  allowed: boolean;
  onProgress: (progress: MarketplaceProgress)=>void;
  signal: AbortSignal;
  fetchPage?: typeof fetch;
  waitBetweenPages?: () => Promise<void>;
}): Promise<ManagementInventory> {
  if (!options.allowed) throw Error("Live inventory refresh requires TCGplayer’s permission.");
  const sellerKey=marketplaceSellerKey(configuredMarketplaceSellerKey(seller));
  if (!sellerKey) throw Error("Enter your TCGplayer Seller Key in Settings before refreshing.");

  const cards=new Map<string,ManagementCard>();
  const fetchedProducts=new Set<string>();
  const deadline=AbortSignal.any([options.signal,AbortSignal.timeout(120_000)]);
  const request=options.fetchPage??fetch;
  const wait=options.waitBetweenPages??(()=>new Promise<void>(resolve=>setTimeout(resolve,500)));
  let requests=0;
  let duplicates=0;
  for (const productLine of productLines) {
    let total: number | null=null;
    let from=0;
    do {
      if (requests>=maxRequests) throw Error("Inventory exceeds the request limit for one refresh.");
      if (requests>0) await wait();
      deadline.throwIfAborted();
      requests++;
      const response=await request(endpoint,{
        method:"POST",headers:{"Content-Type":"application/json"},credentials:"omit",redirect:"error",
        referrerPolicy:"no-referrer",cache:"no-store",signal:AbortSignal.any([deadline,AbortSignal.timeout(12_000)]),
        body:JSON.stringify({
          algorithm:"revenue_synonym_v2",from,size:pageSize,
          filters:{term:{productLineName:[productLine]},range:{},match:{}},
          listingSearch:{filters:{term:{sellerStatus:"Live",sellerKey:[sellerKey],channelId:0},
            range:{quantity:{gte:1}},exclude:{channelExclusion:0}}},
          context:{shippingCountry:"US"},settings:{useFuzzySearch:true},
          sort:{field:"product-sorting-name",order:"asc"},
        }),
      });
      if (response.status===429) throw new MarketplaceRateLimitError(response.headers.get("Retry-After"));
      if (!response.ok) throw Error("TCGplayer inventory request failed (HTTP "+response.status+").");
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
        if (fetchedProducts.has(id)) throw Error("TCGplayer repeated a product during pagination.");
        fetchedProducts.add(id);
      }
      for (const card of page.cards) {
        const prior=cards.get(card.key);
        if (prior) {
          if (JSON.stringify(prior)!==JSON.stringify(card)) throw Error("TCGplayer returned conflicting data for listing "+card.listingId+".");
          duplicates++;
        } else {
          if (cards.size>=maxListings) throw Error("TCGplayer exceeded the listing limit for one refresh.");
          cards.set(card.key,card);
        }
      }
      from+=page.productIds.length;
      options.onProgress({productLine,completed:from,total});
    } while (from<total);
  }
  deadline.throwIfAborted();
  const identity={name:seller.name,id:seller.id};
  return {cards:[...cards.values()],identity,seller:identity,marketplaceSellerKey:sellerKey,
    duplicates,conflicts:0,invalidQuantities:0,filename:"TCGplayer storefront",importedAt:Date.now(),complete:true};
}
