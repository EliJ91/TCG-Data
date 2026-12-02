import { parseCSV, productIdFrom } from "./csv";
import { normalizeLabel } from "./domain";

export type InventorySource = "seller" | "sortswift";
export type ManagementCard = {
  key: string;
  skuId: string;
  productId: string;
  name: string;
  number: string;
  set: string;
  condition: string;
  printing: string;
  language: string;
  image: string;
  quantity: number | null;
  listPrice: number | null;
  marketPrice: number | null;
  skuMarketPrice: boolean;
  conflict?: true;
};
export type Seller = {name: string; id: string; url: string};
export const defaultSeller: Seller = {name:"Jerni TCG",id:"",url:""};

type FileInfo = {filename: string; importedAt: number};
type SellerIdentity = Pick<Seller,"name"|"id">;
export type ParsedManagementInventory = {
  cards: ManagementCard[];
  identity: SellerIdentity;
  duplicates: number;
  conflicts: number;
  invalidQuantities: number;
};
export type ManagementInventory = ParsedManagementInventory & FileInfo & {
  complete: boolean;
  file?: Blob;
  seller?: SellerIdentity;
};
export type DailyPrice = {productId: string; printing: string; cents: number | null};
export type DailyPrices = Record<string, DailyPrice[]>;
export type MarketSnapshot = {prices: DailyPrices; importedAt: number; files: string[]};
export type CatalogCard = {productId: string; name: string; number: string; image: string};
export type Catalog = Record<string,CatalogCard>;

const trim=(value: unknown)=>typeof value==="string" ? value.trim() : "";
const normalized=(value: string)=>normalizeLabel(value.normalize("NFKD").replace(/\p{M}/gu,""));
const id=(value: string)=>/^\d+$/.test(value) ? value.replace(/^0+/,"") : "";
const sellerKey=/^[A-Za-z0-9_-]{1,80}$/;
const missing=new Set(["","na","unknown","notprovided","notspecified"]);
const variantValue=(value: string)=>missing.has(normalized(value)) ? "" : value.trim();

const conditionNames: Record<string,string> = {
  nearmint:"NM",nm:"NM",lightlyplayed:"LP",lp:"LP",moderatelyplayed:"MP",mp:"MP",
  heavilyplayed:"HP",hp:"HP",damaged:"DMG",dmg:"DMG",unopened:"Unopened",sealed:"Unopened",
};
const languageNames: Record<string,string> = {
  en:"English",eng:"English",english:"English",ja:"Japanese",jp:"Japanese",jpn:"Japanese",japanese:"Japanese",
  fr:"French",fra:"French",french:"French",de:"German",deu:"German",german:"German",
  es:"Spanish",spa:"Spanish",spanish:"Spanish",it:"Italian",ita:"Italian",italian:"Italian",
  pt:"Portuguese",por:"Portuguese",portuguese:"Portuguese",ko:"Korean",kor:"Korean",korean:"Korean",
  zh:"Chinese",chinese:"Chinese",zhs:"Chinese (Simplified)",zht:"Chinese (Traditional)",
};
const printingNames: Record<string,string> = {
  normal:"Normal",nonfoil:"Normal",nonholo:"Normal",nonholofoil:"Normal",regular:"Normal",
  foil:"Foil",holo:"Holofoil",holofoil:"Holofoil",reverseholo:"Reverse Holofoil",
  reversefoil:"Reverse Holofoil",reverseholofoil:"Reverse Holofoil",etchedfoil:"Etched Foil",foiletched:"Etched Foil",
  firstedition:"1st Edition","1stedition":"1st Edition",unlimited:"Unlimited",
};
function labelVariant(value: string, names: Record<string,string>) {
  if (!value) return "";
  const present=variantValue(value);
  const key=normalized(present);
  return Object.hasOwn(names,key)?names[key]:present;
}

function moneyCents(value: unknown) {
  if (typeof value==="number" && !Number.isFinite(value)) return null;
  const text=String(value??"").trim().replace(/^\$/,"").trim();
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(text)) return null;
  const [whole,decimal=""]=text.replaceAll(",","").split(".");
  const cents=Number(whole)*100+Number(decimal.slice(0,2).padEnd(2,"0"))+Number(Number(decimal[2]??0)>=5);
  return Number.isSafeInteger(cents)?cents:null;
}

function quantityFrom(value: string) {
  if (!/^\+?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.0+)?$/.test(value)) return null;
  const count=Number(value.replaceAll(",",""));
  return Number.isSafeInteger(count)?count:null;
}

function imageUrl(value: string) {
  if (!value) return "";
  try {
    const url=new URL(value);
    return url.protocol==="https:" && !url.username && !url.password ? url.href : "";
  } catch { return ""; }
}

function productFromImage(image: string) {
  if (!image) return "";
  const url=new URL(image);
  return url.hostname==="tcgplayer-cdn.tcgplayer.com" ? id(url.pathname.match(/^\/product\/(\d+)[_.]/)?.[1]??"") : "";
}

export function sellerConfig(name: string, identifier: string): Seller {
  name=name.trim();
  identifier=identifier.trim();
  if (!name || name.length>100) throw Error("Enter a storefront name up to 100 characters.");
  if (!identifier) return {name,id:"",url:""};
  if (sellerKey.test(identifier)) {
    return {name,id:identifier,url:"https://www.tcgplayer.com/search/all/product?seller="+encodeURIComponent(identifier)};
  }
  let url: URL;
  try { url=new URL(identifier); } catch { throw Error("Enter a TCGplayer storefront URL or seller ID."); }
  const tcgHost=["www.tcgplayer.com","tcgplayer.com","store.tcgplayer.com"].includes(url.hostname);
  if (!tcgHost || url.protocol!=="https:" || url.username || url.password || url.port)
    throw Error("Use an HTTPS storefront link on tcgplayer.com.");
  const fromPath=url.pathname.match(/^\/sellers\/[^/]+\/([^/]+)(?:\/(?:shop|feedback))?\/?$/i)?.[1]
    ??url.pathname.match(/^\/sellerfeedback\/([^/]+)\/?$/i)?.[1];
  const resolved=url.searchParams.get("seller")??fromPath??"";
  if (!resolved && !/^\/sellers\/[^/]+\/?$/i.test(url.pathname))
    throw Error("Paste a seller storefront link or enter the seller ID.");
  if (resolved && !sellerKey.test(resolved)) throw Error("The storefront link has an invalid seller ID.");
  return {name,id:resolved,url:url.href};
}

const sameId=(a: string,b: string)=>a.toLowerCase()===b.toLowerCase();
export function checkSellerIdentity(seller: SellerIdentity, identity: SellerIdentity) {
  if (seller.id && identity.id && !sameId(seller.id,identity.id))
    throw Error("The Seller ID in this file differs from the configured storefront.");
  if (seller.name && identity.name && normalized(seller.name)!==normalized(identity.name)
      && !(seller.id && identity.id && sameId(seller.id,identity.id)))
    throw Error("The seller name in this file differs from the configured storefront.");
  return Boolean(seller.id && identity.id || seller.name && identity.name);
}

export function sellerSnapshotMatches(seller: SellerIdentity, snapshot: ManagementInventory) {
  if (!snapshot.seller) return false;
  try {
    const matches=checkSellerIdentity(seller,snapshot.seller);
    checkSellerIdentity(seller,snapshot.identity);
    return matches;
  } catch { return false; }
}

function variantKey(card: ManagementCard) {
  return card.productId && card.condition && card.printing && card.language
    ? JSON.stringify([card.productId,normalized(card.condition),normalized(card.printing),normalized(card.language)]) : "";
}

function signature(card: ManagementCard) {
  return JSON.stringify([card.productId,normalized(card.condition),normalized(card.printing),normalized(card.language),
    card.quantity,card.listPrice,card.marketPrice,card.skuMarketPrice]);
}

function headersFor(headers: string[]) {
  const index=new Map(headers.map((header,position)=>[normalizeLabel(header),position]));
  return (...aliases: string[])=>aliases.map(alias=>index.get(alias)).find(position=>position!==undefined)??-1;
}

export function parseManagementInventory(text: string, source: InventorySource): ParsedManagementInventory {
  const {headers,records}=parseCSV(text,{allowEmpty:true});
  const find=headersFor(headers);
  const sku=find("skuid","sku","tcgplayerskuid","tcgplayersku","marketplaceskuid","yourtcginternalid");
  const product=find("productid","tcgplayerproductid","tcgplayerproducturl","tcgplayerurl","producturl");
  const tcgId=find("tcgplayerid");
  const primaryQuantity=find("totalquantity","quantity","qty","inventoryquantity","inventoryqty","stock","owned","quantityowned");
  const addQuantity=find("addtoquantity");
  const sellerPrice=find("tcgmarketplaceprice","myprice","listingprice","yourprice","price");
  const skuMarket=find("tcgmarketprice","tcgplayerskumarketprice","skumarketprice");
  const market=find("tcgplayermarketprice","marketprice");
  const name=find("productname","cardname","name","title");
  const number=find("cardnumber","collectornumber","number");
  const set=find("setname","set","expansionname","expansion","setcode");
  const condition=find("condition","cardcondition"), printing=find("printing","variant","foiltype","finish","version"), language=find("language","lang");
  const photo=find("photourl"), image=find("cdnimage","stockcdnimage","imageurl","image","pictureurl");
  const sellerId=find("sellerid","sellerkey","storekey"), sellerName=find("sellername","storename");
  const marketplaceFormat=source==="seller" || addQuantity>=0 || product>=0 || find("tcgmarketplaceprice","totalquantity")>=0;
  if (primaryQuantity<0 && (source==="seller" || addQuantity<0))
    throw Error(source==="seller" ? "The Seller Portal CSV needs a Total Quantity column." : "The SortSwift CSV needs a quantity column.");
  if (sku<0 && product<0 && tcgId<0 && name<0)
    throw Error("Choose an inventory CSV with a card name, SKU ID, or Product ID column.");
  let duplicates=0, conflicts=0, invalidQuantities=0;
  const cards=new Map<string,ManagementCard>();
  const identity: SellerIdentity={name:"",id:""};
  for (const [position,row] of records.entries()) {
    const cell=(index: number)=>trim(row[index]);
    const idValue=cell(tcgId);
    const skuId=id(cell(sku)) || ((sku<0 || source==="seller") && marketplaceFormat?id(idValue):"");
    const productValue=cell(product);
    const explicitProduct=productValue?productIdFrom(productValue):"";
    const imageValue=imageUrl(cell(photo))||imageUrl(cell(image));
    // Native SortSwift exports distinguish the Product ID and SKU in their own columns.
    const nativeProduct=source==="sortswift" && sku>=0 && idValue ? productIdFrom(idValue) : "";
    const productId=id(explicitProduct || nativeProduct) || productFromImage(imageValue);
    const conditionValue=cell(condition);
    const variant=conditionValue.match(/^(.+?)\s*[-–]?\s+(?:\(\s*)?(reverse holo(?:foil)?|reverse foil|holo(?:foil)?|non[- ]?foil|foil etched|etched foil|foil|normal|1st edition|first edition|unlimited)\s*\)?$/i);
    const rawQuantity=cell(primaryQuantity) || (source==="sortswift" ? cell(addQuantity) : "");
    const theseMarketCents=moneyCents(cell(skuMarket));
    const rowCard: ManagementCard={
      key:"row:"+position,skuId,productId,name:cell(name),number:cell(number),set:cell(set),
      condition:labelVariant(variant?.[1]??conditionValue,conditionNames),
      printing:labelVariant(cell(printing)||variant?.[2]||"",printingNames),
      language:labelVariant(cell(language),languageNames),image:imageValue,quantity:quantityFrom(rawQuantity),
      listPrice:source==="seller"?moneyCents(cell(sellerPrice)):null,
      marketPrice:source==="seller"?(theseMarketCents??moneyCents(cell(market))):null,
      skuMarketPrice:false,
    };
    rowCard.skuMarketPrice=source==="seller" && theseMarketCents!==null && Boolean(skuId || variantKey(rowCard));
    if (rowCard.quantity===null) invalidQuantities++;
    const key=skuId ? "sku:"+skuId : variantKey(rowCard) || rowCard.key;
    rowCard.key=key;
    const previous=cards.get(key);
    if (!previous) cards.set(key,rowCard);
    else if (!previous.conflict && signature(previous)===signature(rowCard)) duplicates++;
    else if (!previous.conflict) {
      conflicts++;
      cards.set(key,{...previous,quantity:null,listPrice:null,marketPrice:null,conflict:true});
    }
    if (source==="seller") {
      const next={id:cell(sellerId),name:cell(sellerName)};
      if (next.id && !sellerKey.test(next.id)) throw Error("The CSV contains an invalid Seller ID.");
      checkSellerIdentity(identity,next);
      identity.id ||= next.id;
      identity.name ||= next.name;
    }
  }
  const inventory=[...cards.values()];
  const variantsWithSku=new Set(inventory.filter(card=>card.skuId).map(variantKey).filter(Boolean));
  for (const card of inventory) {
    const variant=variantKey(card);
    if (!card.skuId && !card.conflict && variant && variantsWithSku.has(variant)) {
      conflicts++;
      Object.assign(card,{quantity:null,listPrice:null,marketPrice:null,conflict:true});
    }
  }
  return {cards:inventory,identity,duplicates,conflicts,invalidQuantities};
}

function record(value: unknown): Record<string,unknown> | null {
  return value && typeof value==="object" && !Array.isArray(value) ? value as Record<string,unknown> : null;
}

function providerRows(text: string) {
  const raw=text.trimStart().replace(/^\uFEFF/,"");
  if (raw.startsWith("{") || raw.startsWith("[")) {
    const payload=record(JSON.parse(raw));
    if (payload?.success!==true || !Array.isArray(payload.results))
      throw Error("Choose a successful TCGCSV prices JSON file.");
    return payload.results.map(value=>record(value)??{});
  }
  const {headers,records}=parseCSV(text,{allowEmpty:true});
  return records.map(row=>Object.fromEntries(headers.map((header,index)=>[header,row[index]])));
}

function providerField(row: Record<string,unknown>, ...names: string[]) {
  for (const [key,value] of Object.entries(row)) if (names.includes(normalizeLabel(key))) return value;
}
export function parseDailyMarketFile(text: string) {
  const rows=providerRows(text);
  const prices: DailyPrice[]=[];
  const catalog=new Map<string,CatalogCard>();
  for (const row of rows) {
    const productId=id(String(providerField(row,"productid")??""));
    if (!productId) continue;
    const market=providerField(row,"marketprice");
    if (market!==undefined) prices.push({productId,printing:labelVariant(trim(providerField(row,"subtypename","printing")),printingNames),cents:moneyCents(market)});
    const name=trim(providerField(row,"name","productname"));
    if (!name || catalog.has(productId)) continue;
    const image=imageUrl(trim(providerField(row,"imageurl","image")));
    const number=trim(providerField(row,"number","cardnumber","collectornumber","extnumber"));
    catalog.set(productId,{productId,name,number,image});
  }
  if (!prices.length) throw Error("Choose a TCGCSV ProductsAndPrices.csv or prices JSON file with Product IDs and Market Price.");
  return {prices,catalog:[...catalog.values()]};
}

export function mergeDailyPrices(current: DailyPrices, entries: DailyPrice[]) {
  const update=new Map<string,Map<string,DailyPrice>>();
  for (const entry of entries) {
    const variant=normalized(entry.printing);
    let group=update.get(entry.productId);
    if (!group) {
      group=new Map();
      update.set(entry.productId,group);
    }
    const prior=group.get(variant);
    // Distinct values for one product and printing in the same refresh cannot be reconciled.
    group.set(variant,prior && prior.cents!==entry.cents ? {...entry,cents:null} : entry);
  }
  const next={...current};
  for (const [product,prices] of update) {
    const unaffected=(current[product]??[]).filter(price=>!prices.has(normalized(price.printing)));
    next[product]=[...unaffected,...prices.values()];
  }
  return next;
}

export type InventoryStatus = "Matched"|"Quantity Mismatch"|"Missing from TCGplayer"|"Missing from SortSwift"|"Unmatched Product"|"Unable to Verify";
type PriceSource = "TCGplayer export · SKU"|"TCGplayer export · Product"|"TCGCSV daily · Product";
export type ManagementRow = {
  key: string;
  image: string;
  name: string;
  number: string;
  set: string;
  condition: string;
  printing: string;
  language: string;
  skuId: string;
  productId: string;
  tcgQuantity: number | null;
  sortQuantity: number | null;
  quantityDifference: number | null;
  listPrice: number | null;
  marketPrice: number | null;
  priceSource: PriceSource | null;
  priceDifference: number | null;
  pricePercent: number | null;
  status: InventoryStatus;
  searchText: string;
};

function byIdentity(cards: ManagementCard[], keyOf: (card: ManagementCard)=>string) {
  const groups=new Map<string,ManagementCard[]>();
  for (const card of cards) {
    const key=keyOf(card);
    if (!key) continue;
    const group=groups.get(key);
    if (group) group.push(card);
    else groups.set(key,[card]);
  }
  return groups;
}

function indexedCoverage(cards: ManagementCard[]) {
  const products=new Map<string,{missingVariant: number; missingSku: number; missingBoth: number}>();
  const variants=new Set<string>();
  let withoutSku=0, withoutProduct=0, withoutEither=0;
  for (const card of cards) {
    const variant=variantKey(card);
    if (!card.skuId) withoutSku++;
    if (!card.productId) withoutProduct++;
    if (!card.skuId && !card.productId) withoutEither++;
    if (variant) variants.add(variant);
    if (!card.productId) continue;
    const item=products.get(card.productId)??{missingVariant:0,missingSku:0,missingBoth:0};
    if (!variant) item.missingVariant++;
    if (!card.skuId) item.missingSku++;
    if (!variant && !card.skuId) item.missingBoth++;
    products.set(card.productId,item);
  }
  return {products,variants,withoutSku,withoutProduct,withoutEither};
}

function distinguishable(card: ManagementCard, against: ReturnType<typeof indexedCoverage>) {
  const variant=variantKey(card);
  if (variant && against.variants.has(variant)) return false;
  const sameProduct=against.products.get(card.productId);
  if (card.skuId) {
    if (!card.productId) return against.withoutSku===0;
    return against.withoutEither===0 && !(variant?sameProduct?.missingBoth:sameProduct?.missingSku);
  }
  return Boolean(variant && against.withoutProduct===0 && !sameProduct?.missingVariant);
}

function conflictingVariants(a: ManagementCard,b: ManagementCard) {
  return (["productId","condition","printing","language"] as const).some(field=>
    a[field] && b[field] && normalized(a[field])!==normalized(b[field]));
}

function dailyMarket(prices: DailyPrices, productId: string, printing: string) {
  if (!productId) return null;
  const entries=prices[productId]??[];
  const match=printing ? entries.find(price=>normalized(price.printing)===normalized(printing)) : undefined;
  if (match) return match.cents;
  if (!printing && entries.length===1) return entries[0].cents;
  return entries.find(price=>!price.printing)?.cents??null;
}

export function compareManagement(seller: ManagementInventory|null, sortswift: ManagementInventory|null,
  daily: DailyPrices, catalog: Catalog, sellerMatches: boolean) {
  const listed=seller?.cards??[], owned=sortswift?.cards??[];
  const remainingListed=new Set(listed), remainingOwned=new Set(owned);
  const conflictedListed: ManagementCard[]=[], conflictedOwned: ManagementCard[]=[];
  const results: ManagementRow[]=[];
  const complete=(snapshot: ManagementInventory|null)=>Boolean(snapshot?.complete && !snapshot.conflicts && !snapshot.invalidQuantities);
  const sellerComplete=complete(seller) && sellerMatches;
  const ownedComplete=complete(sortswift);

  function add(left: ManagementCard|null,right: ManagementCard|null, status: InventoryStatus) {
    if (!left && !right) return;
    if ((!left || left.quantity===0) && (!right || right.quantity===0)) return;
    const matched=Boolean(left && right && !left.conflict && !right.conflict && !conflictingVariants(left,right));
    const counterpart=matched || !left || !right ? right : null;
    const productId=left?.productId || counterpart?.productId || "";
    const printing=left?.printing || counterpart?.printing || "";
    const listingKnown=Boolean(left && sellerMatches);
    const tcgQuantity=left?.quantity??(status==="Missing from TCGplayer" && !left?0:null);
    const sortQuantity=right?.quantity??(status==="Missing from SortSwift" && !right?0:null);
    const pricesAvailable=status!=="Unable to Verify" || !left?.conflict;
    const variantPrice=listingKnown && pricesAvailable && left?.skuMarketPrice ? left.marketPrice : null;
    const fallback=pricesAvailable?dailyMarket(daily,productId,printing):null;
    const exportPrice=listingKnown && pricesAvailable ? left?.marketPrice??null : null;
    const marketPrice=variantPrice??fallback??exportPrice;
    const priceSource=variantPrice!==null?"TCGplayer export · SKU":fallback!==null?"TCGCSV daily · Product":exportPrice!==null?"TCGplayer export · Product":null;
    const listPrice=listingKnown?left?.listPrice??null:null;
    const priceDifference=listPrice!==null && marketPrice!==null?listPrice-marketPrice:null;
    const metadata=productId?catalog[productId]:undefined;
    const name=left?.name || counterpart?.name || metadata?.name || "";
    const number=left?.number || counterpart?.number || metadata?.number || "";
    const set=left?.set || counterpart?.set || "";
    const condition=left?.condition || counterpart?.condition || "";
    const language=left?.language || counterpart?.language || "";
    const skuId=left?.skuId || counterpart?.skuId || "";
    results.push({
      key:(left?"seller:":"sortswift:")+(left?.key??right?.key),
      image:left?.image || counterpart?.image || metadata?.image || (productId?"https://tcgplayer-cdn.tcgplayer.com/product/"+productId+"_200w.jpg":""),
      name,number,set,condition,printing,language,skuId,productId,
      tcgQuantity,sortQuantity,quantityDifference:tcgQuantity!==null && sortQuantity!==null
        && status!=="Unable to Verify" ? sortQuantity-tcgQuantity:null,
      listPrice,marketPrice,priceSource,priceDifference,pricePercent:priceDifference!==null && marketPrice ? priceDifference/marketPrice*100:null,status,
      searchText:[name,number,set,condition,printing,language,skuId,productId].join(" ").toLowerCase(),
    });
  }

  function pair(left: ManagementCard,right: ManagementCard) {
    remainingListed.delete(left);
    remainingOwned.delete(right);
    const conflict=left.conflict || right.conflict || conflictingVariants(left,right);
    if (conflict) {
      conflictedListed.push(left);
      conflictedOwned.push(right);
    }
    const known=sellerMatches && !conflict && left.quantity!==null && right.quantity!==null;
    let status: InventoryStatus="Unable to Verify";
    if (known) {
      if (left.quantity===0 && right.quantity!==0) status=sellerComplete?"Missing from TCGplayer":"Unable to Verify";
      else if (right.quantity===0 && left.quantity!==0) status=ownedComplete?"Missing from SortSwift":"Unable to Verify";
      else status=left.quantity===right.quantity?"Matched":"Quantity Mismatch";
    }
    add(left,right,status);
  }

  if (sellerMatches) {
    const ownedBySku=byIdentity(owned,card=>card.skuId);
    for (const left of listed) {
      const exact=left.skuId?ownedBySku.get(left.skuId):undefined;
      if (exact?.length===1 && remainingOwned.has(exact[0])) pair(left,exact[0]);
    }
    const leftVariants=byIdentity([...remainingListed],variantKey),rightVariants=byIdentity([...remainingOwned],variantKey);
    for (const [key,left] of leftVariants) {
      const right=rightVariants.get(key);
      if (left.length===1 && right?.length===1 && (!left[0].skuId || !right[0].skuId)) pair(left[0],right[0]);
    }
  }

  const listedCoverage=indexedCoverage([...remainingListed,...conflictedListed]);
  const ownedCoverage=indexedCoverage([...remainingOwned,...conflictedOwned]);
  for (const left of remainingListed) {
    const status=left.conflict || left.quantity===null || !sellerMatches ? "Unable to Verify"
      : !left.skuId && !variantKey(left) ? "Unmatched Product"
      : ownedComplete && distinguishable(left,ownedCoverage) ? "Missing from SortSwift" : "Unable to Verify";
    add(left,null,status);
  }
  for (const right of remainingOwned) {
    const status=right.conflict || right.quantity===null ? "Unable to Verify"
      : !right.skuId && !variantKey(right) ? "Unmatched Product"
      : sellerComplete && distinguishable(right,listedCoverage) ? "Missing from TCGplayer" : "Unable to Verify";
    add(null,right,status);
  }
  return results;
}

export function managementTotals(rows: ManagementRow[]) {
  const totals={listings:0,tcgQuantity:0,sortQuantity:0,listedValue:null as number|null,marketValue:null as number|null,
    difference:null as number|null,above:0,below:0,discrepancies:0,missingTcg:0,missingSort:0,unverified:0};
  for (const row of rows) {
    const quantity=row.tcgQuantity??0;
    if (quantity>0) totals.listings++;
    totals.tcgQuantity+=quantity;
    totals.sortQuantity+=row.sortQuantity??0;
    if (quantity>0) {
      if (row.listPrice!==null) totals.listedValue=(totals.listedValue??0)+quantity*row.listPrice;
      if (row.marketPrice!==null) totals.marketValue=(totals.marketValue??0)+quantity*row.marketPrice;
      if (row.priceDifference!==null) totals.difference=(totals.difference??0)+quantity*row.priceDifference;
      if ((row.priceDifference??0)>0) totals.above+=quantity;
      if ((row.priceDifference??0)<0) totals.below+=quantity;
    }
    if (["Quantity Mismatch","Missing from TCGplayer","Missing from SortSwift"].includes(row.status)) totals.discrepancies++;
    if (row.status==="Missing from TCGplayer") totals.missingTcg++;
    if (row.status==="Missing from SortSwift") totals.missingSort++;
    if (row.status==="Unmatched Product" || row.status==="Unable to Verify") totals.unverified++;
  }
  return totals;
}
