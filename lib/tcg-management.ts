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
  setCode?: string;
  priceCategory?: 3|85;
  priceGroup?: number;
  rarity?: string;
  condition: string;
  printing: string;
  language: string;
  image: string;
  quantity: number | null;
  listPrice: number | null;
  marketPrice: number | null;
  skuMarketPrice: boolean;
  listingId?: string;
  shippingPrice?: number | null;
  conflict?: true;
};
export type Seller = {name: string; id: string; url: string; marketplaceKey?: string};
export const defaultSeller: Seller = {name:"Jerni TCG",id:"",url:"",marketplaceKey:"b588dfe3"};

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
  csvRevision?: string;
  storefrontRevision?: string;
  seller?: SellerIdentity;
  marketplaceSellerKey?: string;
  tcgcsv?: {prices: DailyPrices; publishedAt: number|null; incomplete: boolean};
};
export type DailyPrice = {productId: string; printing: string; cents: number | null};
export type DailyPrices = Record<string, DailyPrice[]>;
export type MarketSnapshot = {prices: DailyPrices; importedAt: number; files: string[]};
export type CatalogCard = {productId: string; name: string; number: string; image: string};
export type Catalog = Record<string,CatalogCard>;

const trim=(value: unknown)=>typeof value==="string" ? value.trim() : "";
const normalized=(value: string)=>normalizeLabel(value.normalize("NFKD").replace(/\p{M}/gu,""));
const matchLabel=(value: string)=>value.normalize("NFKC").trim().replace(/\s+/g," ").toLowerCase();
export const numericTcgId=(value: string)=>/^\d+$/.test(value) ? value.replace(/^0+/,"") : "";
const id=numericTcgId;
const importedProductId=(value: string)=>id(productIdFrom(value));
const sellerKey=/^[A-Za-z0-9_-]{1,80}$/;
const missing=new Set(["","na","unknown","notprovided","notspecified"]);
const variantValue=(value: string)=>{
  const key=normalized(value);
  return missing.has(key) && (key || !/[\p{L}\p{N}]/u.test(value)) ? "" : value.trim();
};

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

export function moneyCents(value: unknown) {
  if (typeof value==="number" && !Number.isFinite(value)) return null;
  const text=String(value??"").trim().replace(/^\$/,"").trim();
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(text)) return null;
  const [whole,decimal=""]=text.replaceAll(",","").split(".");
  const cents=Number(whole)*100+Number(decimal.slice(0,2).padEnd(2,"0"))+Number(Number(decimal[2]??0)>=5);
  return Number.isSafeInteger(cents)?cents:null;
}

export function managementVariant(condition: string, printing: string, language: string) {
  return {
    condition:labelVariant(condition,conditionNames),
    printing:labelVariant(printing,printingNames),
    language:labelVariant(language,languageNames),
  };
}

export function marketplaceSellerKey(value: string) {
  const key=value.trim().toLowerCase();
  if (key && !sellerKey.test(key)) throw Error("Enter a valid TCGplayer Seller Key.");
  return key;
}

export function configuredMarketplaceSellerKey(seller: Seller) {
  if (seller.marketplaceKey!==undefined) return seller.marketplaceKey;
  const defaultStore=normalized(seller.name)===normalized(defaultSeller.name);
  return defaultStore && ["","904583",defaultSeller.marketplaceKey].includes(seller.id.toLowerCase())
    ? defaultSeller.marketplaceKey??"" : "";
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

function productFromImage(image: string, sortSwiftId="") {
  if (!image) return "";
  const url=new URL(image);
  if (url.hostname==="tcgplayer-cdn.tcgplayer.com") return id(url.pathname.match(/^\/product\/(\d+)[_.]/)?.[1]??"");
  // A SortSwift Market Data export repeats the Product ID in the card image path.
  return sortSwiftId && url.hostname==="sortswift.nyc3.cdn.digitaloceanspaces.com" &&
    url.pathname===`/cards/${sortSwiftId}.jpg` ? sortSwiftId : "";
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

export function sellerSnapshotMatches(seller: Seller, snapshot: ManagementInventory) {
  if (snapshot.marketplaceSellerKey) return snapshot.marketplaceSellerKey===configuredMarketplaceSellerKey(seller);
  if (!snapshot.seller) return false;
  try {
    const matches=checkSellerIdentity(seller,snapshot.seller);
    checkSellerIdentity(seller,snapshot.identity);
    return matches;
  } catch { return false; }
}

function variantKey(card: ManagementCard) {
  const variant=variantLabels(card);
  return card.productId && variant ? JSON.stringify([card.productId,...variant]) : "";
}

function variantLabels(card: ManagementCard) {
  return card.condition && card.printing && card.language
    ? [matchLabel(card.condition),matchLabel(card.printing),matchLabel(card.language)] : null;
}

const variantDetails=["condition","printing","language"] as const;
const metadataNumber=(card: ManagementCard)=>matchLabel(variantValue(card.number)).replace(/\s/g,"").replace(/(^|\/)0+(?=\d)/g,"$1");
const metadataSets=(card: ManagementCard)=>[card.set,card.setCode??""].map(value=>matchLabel(variantValue(value))).filter(Boolean);

function missingMetadataFields(card: ManagementCard) {
  return [
    ...(!metadataSets(card).length?["set"]:[]),
    ...(!metadataNumber(card)?["card number"]:[]),
    ...variantDetails.filter(field=>!card[field]),
  ];
}

function metadataKeys(card: ManagementCard) {
  const variant=variantLabels(card);
  const number=metadataNumber(card);
  if (!number || !variant) return [];
  return [...new Set(metadataSets(card))]
    .map(set=>JSON.stringify([set,number,...variant]));
}

function signature(card: ManagementCard) {
  return JSON.stringify([card.productId,matchLabel(card.condition),matchLabel(card.printing),matchLabel(card.language),
    card.quantity,card.listPrice,card.marketPrice,card.skuMarketPrice]);
}

function headersFor(headers: string[]) {
  const index=new Map<string,number[]>();
  for (const [position,header] of headers.entries()) {
    const key=normalizeLabel(header), positions=index.get(key);
    if (positions) positions.push(position);
    else index.set(key,[position]);
  }
  return (...aliases: string[])=>aliases.flatMap(alias=>index.get(alias)??[]);
}

export function parseManagementInventory(text: string, source: InventorySource): ParsedManagementInventory {
  const {headers,records}=parseCSV(text,{allowEmpty:true});
  const find=headersFor(headers);
  const sku=find("skuid","sku","tcgplayerskuid","tcgplayersku","marketplaceskuid","yourtcginternalid","productconditionid");
  const product=find("productid","tcgplayerproductid","tcgplayerproducturl","tcgplayerproductlink","tcgplayerurl","tcgplayerlink","producturl","productlink");
  const tcgId=find("tcgplayerid");
  const primaryQuantity=find("totalquantity","quantity","qty","inventoryquantity","inventoryqty","stock","owned","quantityowned");
  const addQuantity=find("addtoquantity");
  const sellerPrice=find("tcgmarketplaceprice","myprice","listingprice","yourprice","price");
  const skuMarket=find("tcgmarketprice","tcgplayerskumarketprice","skumarketprice");
  const market=find("tcgplayermarketprice","marketprice");
  const name=find("productname","cardname","name","title");
  const number=find("cardnumber","collectornumber","number");
  const set=find("setname","set","expansionname","expansion","setcode");
  const setCode=find("setcode"), rarity=find("rarity","rarityname");
  const condition=find("condition","cardcondition"), printing=find("printing","variant","foiltype","finish","version"), language=find("language","lang");
  const photo=find("photourl"), image=find("cdnimage","stockcdnimage","imageurl","image","pictureurl");
  const sellerId=find("sellerid","sellerkey","storekey"), sellerName=find("sellername","storename");
  const sellerQuantityOrPrice=find("tcgmarketplaceprice","totalquantity");
  const marketplaceFormat=source==="seller" || addQuantity.length>0 || product.length>0 || sellerQuantityOrPrice.length>0;
  const sortSwiftMarketFormat=source==="sortswift" && !addQuantity.length && !sellerQuantityOrPrice.length &&
    ["cdnimage","yourprice","marketprice","lowprice","midprice","highprice"].every(header=>find(header).length>0);
  if (!primaryQuantity.length && (source==="seller" || !addQuantity.length))
    throw Error(source==="seller" ? "The Seller Portal CSV needs a Total Quantity column." : "The SortSwift CSV needs a quantity column.");
  if (!sku.length && !product.length && !tcgId.length && !name.length)
    throw Error("Choose an inventory CSV with a card name, SKU ID, or Product ID column.");
  let duplicates=0, conflicts=0, invalidQuantities=0;
  const cards=new Map<string,ManagementCard>();
  const identity: SellerIdentity={name:"",id:""};
  for (const [position,row] of records.entries()) {
    function read<T>(columns: number[], parse: (value: string)=>T, empty: T): T {
      for (const index of columns) {
        const value=parse(trim(row[index]));
        if (value!==empty) return value;
      }
      return empty;
    }
    const cell=(columns: number[])=>read(columns,variantValue,"");
    const tcgSku=source==="seller" || (!sku.length && marketplaceFormat && !sortSwiftMarketFormat);
    const skuId=read(sku,id,"") || (tcgSku?read(tcgId,id,""):"");
    const explicitProduct=read(product,importedProductId,"");
    const imageValue=read(photo,imageUrl,"")||read(image,imageUrl,"");
    // Native SortSwift and Market Data exports use Product IDs in their TCGplayer Id column.
    const nativeProduct=source==="sortswift" && (sku.length || sortSwiftMarketFormat) ? read(tcgId,importedProductId,"") : "";
    const sortSwiftImageId=source==="sortswift" && !marketplaceFormat ? read(tcgId,id,"") : "";
    const productId=explicitProduct || nativeProduct ||
      read(tcgId,value=>/^\d+$/.test(value)?"":importedProductId(value),"") ||
      read([...photo,...image],value=>productFromImage(imageUrl(value),sortSwiftImageId),"");
    const conditionValue=cell(condition);
    const variant=conditionValue.match(/^(.+?)\s*[-–]?\s+(?:\(\s*)?(reverse holo(?:foil)?|reverse foil|holo(?:foil)?|non[- ]?foil|foil etched|etched foil|foil|normal|1st edition|first edition|unlimited)\s*\)?$/i);
    const quantity=read(primaryQuantity,quantityFrom,null) ??
      (source==="sortswift" && !cell(primaryQuantity) ? read(addQuantity,quantityFrom,null) : null);
    const theseMarketCents=read(skuMarket,moneyCents,null);
    const rowCard: ManagementCard={
      key:"row:"+position,skuId,productId,name:cell(name),number:cell(number),set:cell(set),
      setCode:cell(setCode),rarity:cell(rarity),
      ...managementVariant(variant?.[1]??conditionValue,cell(printing)||variant?.[2]||"",cell(language)),
      image:imageValue,quantity,listPrice:read(sellerPrice,moneyCents,null),
      marketPrice:source==="seller"?(theseMarketCents??read(market,moneyCents,null)):null,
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

export function parseTcgCsvPrices(value: unknown): DailyPrice[] {
  const body=record(value);
  if (body?.success!==true || !Array.isArray(body.results) || (Array.isArray(body.errors) && body.errors.length))
    throw Error("TCGCSV returned an invalid price file.");
  return body.results.flatMap(item=>{
    const row=record(item);
    const productId=id(String(row?.productId??""));
    if (!productId || !row) return [];
    return [{productId,printing:labelVariant(trim(row.subTypeName),printingNames),cents:moneyCents(row.marketPrice)}];
  });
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
type PriceSource = "TCGplayer marketplace · Product"|"TCGplayer export · SKU"|"TCGplayer export · Product"|"TCGCSV daily · Product";
export type ManagementRow = {
  key: string;
  image: string;
  name: string;
  number: string;
  set: string;
  setCode: string;
  rarity: string;
  condition: string;
  printing: string;
  language: string;
  skuId: string;
  productId: string;
  listingId: string;
  tcgQuantity: number | null;
  sortQuantity: number | null;
  quantityDifference: number | null;
  listPrice: number | null;
  marketPrice: number | null;
  priceSource: PriceSource | null;
  priceDifference: number | null;
  pricePercent: number | null;
  shippingPrice: number | null;
  sortPrice: number | null;
  sortPriceDifference: number | null;
  listingValue: number | null;
  marketValue: number | null;
  status: InventoryStatus;
  comparisonNote: string;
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

function byMetadata(cards: ManagementCard[]) {
  const groups=new Map<string,{cards:ManagementCard[]; missingProduct:boolean}>();
  for (const card of cards) {
    for (const key of metadataKeys(card)) {
      const group=groups.get(key);
      if (group) {
        group.cards.push(card);
        group.missingProduct ||= !card.productId;
      } else groups.set(key,{cards:[card],missingProduct:!card.productId});
    }
  }
  return groups;
}

function indexedCoverage(cards: ManagementCard[]) {
  const products=new Map<string,{missingVariant: Set<string>; missingSku: boolean; missingBoth: Set<string>}>();
  const variants=new Set<string>();
  const skus=new Set<string>();
  const missingMetadata=new Set<string>();
  let withoutSku=0, withoutProduct=0, withoutEither=0, withoutProductOrMetadata=0, withoutIdentity=0;
  for (const card of cards) {
    const variant=variantKey(card);
    if (!card.skuId) withoutSku++;
    else skus.add(card.skuId);
    if (!card.productId) withoutProduct++;
    if (!card.skuId && !card.productId) withoutEither++;
    if (!metadataKeys(card).length) {
      for (const field of missingMetadataFields(card)) missingMetadata.add(field);
      if (!card.productId) withoutProductOrMetadata++;
      if (!card.skuId && !card.productId) withoutIdentity++;
    }
    if (variant) variants.add(variant);
    if (!card.productId) continue;
    const item=products.get(card.productId)??{missingVariant:new Set<string>(),missingSku:false,missingBoth:new Set<string>()};
    if (!variant) for (const field of variantDetails) {
      if (card[field]) continue;
      item.missingVariant.add(field);
      if (!card.skuId) item.missingBoth.add(field);
    }
    item.missingSku ||= !card.skuId;
    products.set(card.productId,item);
  }
  return {products,variants,skus,withoutSku,withoutProduct,withoutEither,missingMetadata,withoutProductOrMetadata,withoutIdentity};
}

function identityProblem(card: ManagementCard, against: ReturnType<typeof indexedCoverage>,
  metadata: ReturnType<typeof byMetadata>, rowSource: string, source: string) {
  const variant=variantKey(card);
  if (against.skus.has(card.skuId) || against.variants.has(variant))
    return `${source} has a possible match. Check SKU IDs and duplicate rows for this variant.`;
  const keys=metadataKeys(card);
  if (keys.some(key=>card.productId?metadata.get(key)?.missingProduct:metadata.has(key)))
    return `A possible match by set and card number is missing a Product ID in ${card.productId?source:rowSource}.`;
  const sameProduct=against.products.get(card.productId);
  if (card.skuId) {
    if (!card.productId) return against.withoutSku ? `Some rows in ${source} are missing a SKU ID.` : "";
    if (variant && sameProduct?.missingBoth.size)
      return `Rows with this Product ID in ${source} are missing SKU ID and ${[...sameProduct.missingBoth].join(", ")}.`;
    if (!variant && sameProduct?.missingSku)
      return `${source} has this Product ID without a SKU ID. This row in ${rowSource} is missing ${variantDetails.filter(field=>!card[field]).join(", ")}.`;
    return (keys.length?against.withoutIdentity:against.withoutEither)
      ? `Some rows in ${source} are missing both SKU ID and Product ID.` : "";
  }
  if (variant) {
    if (sameProduct?.missingVariant.size)
      return `Rows with this Product ID in ${source} are missing ${[...sameProduct.missingVariant].join(", ")}.`;
    return (keys.length?against.withoutProductOrMetadata:against.withoutProduct)
      ? `Some rows in ${source} are missing a Product ID.` : "";
  }
  if (!keys.length) return `This row in ${rowSource} is missing ${missingMetadataFields(card).join(", ")}.`;
  return against.missingMetadata.size
    ? `Some unmatched rows in ${source} are missing ${[...against.missingMetadata].join(", ")}.` : "";
}

const variantFields=["productId",...variantDetails] as const;
function variantFieldDiffers(a: ManagementCard,b: ManagementCard,field: typeof variantFields[number]) {
  return Boolean(a[field] && b[field] && matchLabel(a[field])!==matchLabel(b[field]));
}

function conflictingVariants(a: ManagementCard,b: ManagementCard) {
  return variantFields.some(field=>variantFieldDiffers(a,b,field));
}

function rowComparisonProblem(card: ManagementCard, source: string) {
  if (card.conflict) return `${source} has conflicting rows for this card.`;
  if (card.quantity===null) return `This row has a blank or invalid quantity in ${source}.`;
  return "";
}

function inventoryComparisonProblem(snapshot: ManagementInventory|null, source: string) {
  if (!snapshot) return `${source} has not been loaded.`;
  if (snapshot.conflicts) return `${source} contains conflicting rows. Check duplicate entries before comparing missing cards.`;
  if (snapshot.invalidQuantities) return `${source} contains blank or invalid quantities.`;
  if (!snapshot.complete) return `${source} needs a complete, current inventory to confirm a missing card.`;
  return "";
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
  const sellerSource="TCGplayer inventory", ownedSource="SortSwift CSV";
  const sellerProblem=seller && !sellerMatches
    ? "The saved TCGplayer inventory belongs to a different seller."
    : inventoryComparisonProblem(seller,sellerSource);
  const ownedProblem=inventoryComparisonProblem(sortswift,ownedSource);

  function add(left: ManagementCard|null,right: ManagementCard|null, status: InventoryStatus, comparisonNote="") {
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
    const marketplace=Boolean(seller?.marketplaceSellerKey && left);
    const downloaded=listingKnown && pricesAvailable && seller?.tcgcsv
      ? dailyMarket(seller.tcgcsv.prices,productId,printing):null;
    const fallback=pricesAvailable && !marketplace ? dailyMarket(daily,productId,printing):null;
    const sourcePrice=listingKnown && pricesAvailable && !(marketplace && seller?.tcgcsv) ? left?.marketPrice??null : null;
    const marketPrice=downloaded??variantPrice??fallback??sourcePrice;
    const priceSource=downloaded!==null?"TCGCSV daily · Product":variantPrice!==null?"TCGplayer export · SKU":fallback!==null?"TCGCSV daily · Product"
      :sourcePrice===null?null:marketplace?"TCGplayer marketplace · Product":"TCGplayer export · Product";
    const listPrice=listingKnown?left?.listPrice??null:null;
    const priceDifference=listPrice!==null && marketPrice!==null?listPrice-marketPrice:null;
    const sortPrice=counterpart?.listPrice??null;
    const sortPriceDifference=matched && sellerMatches && listPrice!==null && sortPrice!==null?listPrice-sortPrice:null;
    const metadata=productId?catalog[productId]:undefined;
    const name=left?.name || counterpart?.name || metadata?.name || "";
    const number=left?.number || counterpart?.number || metadata?.number || "";
    const set=left?.set || counterpart?.set || "";
    const setCode=left?.setCode || counterpart?.setCode || "";
    const rarity=left?.rarity || counterpart?.rarity || "";
    const condition=left?.condition || counterpart?.condition || "";
    const language=left?.language || counterpart?.language || "";
    const skuId=left?.skuId || counterpart?.skuId || "";
    const listingId=left?.listingId??"";
    results.push({
      key:(left?"seller:":"sortswift:")+(left?.key??right?.key),
      image:left?.image || counterpart?.image || metadata?.image || (productId?"https://tcgplayer-cdn.tcgplayer.com/product/"+productId+"_200w.jpg":""),
      name,number,set,setCode,rarity,condition,printing,language,skuId,productId,listingId,
      tcgQuantity,sortQuantity,quantityDifference:tcgQuantity!==null && sortQuantity!==null
        && status!=="Unable to Verify" ? sortQuantity-tcgQuantity:null,
      listPrice,marketPrice,priceSource,priceDifference,pricePercent:priceDifference!==null && marketPrice ? priceDifference/marketPrice*100:null,status,comparisonNote,
      shippingPrice:left?.shippingPrice??null,sortPrice,sortPriceDifference,
      listingValue:listingKnown && listPrice!==null && tcgQuantity!==null?listPrice*tcgQuantity:null,
      marketValue:listingKnown && marketPrice!==null && tcgQuantity!==null?marketPrice*tcgQuantity:null,
      searchText:[name,number,set,setCode,rarity,condition,printing,language,skuId,productId,listingId].join(" ").toLowerCase(),
    });
  }

  function pair(left: ManagementCard,right: ManagementCard) {
    remainingListed.delete(left);
    remainingOwned.delete(right);
    const variantConflict=conflictingVariants(left,right);
    const conflict=left.conflict || right.conflict || variantConflict;
    if (conflict) {
      conflictedListed.push(left);
      conflictedOwned.push(right);
    }
    if (conflict || left.quantity===null || right.quantity===null) {
      const fields=variantConflict ? variantFields.filter(field=>variantFieldDiffers(left,right,field))
        .map(field=>field==="productId"?"Product ID":field) : [];
      const note=[
        rowComparisonProblem(left,sellerSource),
        rowComparisonProblem(right,ownedSource),
        fields.length ? `TCGplayer and SortSwift disagree on ${fields.join(", ")}.` : "",
      ].filter(Boolean).join(" ");
      add(left,right,"Unable to Verify",note);
    } else if (left.quantity===0 && right.quantity!==0) {
      add(left,right,sellerProblem?"Unable to Verify":"Missing from TCGplayer",sellerProblem);
    } else if (right.quantity===0 && left.quantity!==0) {
      add(left,right,ownedProblem?"Unable to Verify":"Missing from SortSwift",ownedProblem);
    } else {
      add(left,right,left.quantity===right.quantity?"Matched":"Quantity Mismatch");
    }
  }

  const listedMetadata=byMetadata(listed), ownedMetadata=byMetadata(owned);
  if (sellerMatches) {
    const listedBySku=byIdentity(listed,card=>card.skuId);
    const ownedBySku=byIdentity(owned,card=>card.skuId);
    for (const left of listed) {
      const exact=left.skuId?ownedBySku.get(left.skuId):undefined;
      if (exact?.length===1 && listedBySku.get(left.skuId)?.length===1) pair(left,exact[0]);
    }
    const leftVariants=byIdentity([...remainingListed],variantKey),rightVariants=byIdentity([...remainingOwned],variantKey);
    for (const [key,left] of leftVariants) {
      const right=rightVariants.get(key);
      if (left.length===1 && right?.length===1 && (!left[0].skuId || !right[0].skuId)) pair(left[0],right[0]);
    }
    function metadataMatch(card: ManagementCard, index: ReturnType<typeof byMetadata>) {
      const candidates=new Set<ManagementCard>();
      for (const key of metadataKeys(card)) {
        const matches=index.get(key)?.cards;
        if (!matches) continue;
        if (matches.length!==1) return null;
        const [other]=matches;
        if ((!card.productId || !other.productId) && (!card.skuId || !other.skuId)
          && !conflictingVariants(card,other)) candidates.add(other);
      }
      return candidates.size===1?[...candidates][0]:null;
    }
    for (const left of remainingListed) {
      const right=metadataMatch(left,ownedMetadata);
      if (right && remainingOwned.has(right) && metadataMatch(right,listedMetadata)===left) pair(left,right);
    }
  }

  const listedCoverage=indexedCoverage([...remainingListed,...conflictedListed]);
  const ownedCoverage=indexedCoverage([...remainingOwned,...conflictedOwned]);
  for (const left of remainingListed) {
    const problem=rowComparisonProblem(left,sellerSource) || (!sellerMatches?sellerProblem:"");
    if (problem) add(left,null,"Unable to Verify",problem);
    else if (!left.skuId && !variantKey(left) && !metadataKeys(left).length)
      add(left,null,"Unmatched Product",`This TCGplayer row is missing a SKU ID and ${missingMetadataFields(left).join(", ")}.`);
    else {
      const note=ownedProblem || identityProblem(left,ownedCoverage,ownedMetadata,sellerSource,ownedSource);
      add(left,null,note?"Unable to Verify":"Missing from SortSwift",note);
    }
  }
  for (const right of remainingOwned) {
    const problem=rowComparisonProblem(right,ownedSource);
    if (problem) add(null,right,"Unable to Verify",problem);
    else if (!right.skuId && !variantKey(right) && (!seller || !metadataKeys(right).length))
      add(null,right,"Unmatched Product",metadataKeys(right).length ? sellerProblem
        : `This SortSwift row is missing a SKU ID and ${missingMetadataFields(right).join(", ")}.`);
    else {
      const note=sellerProblem || identityProblem(right,listedCoverage,listedMetadata,ownedSource,sellerSource);
      add(null,right,note?"Unable to Verify":"Missing from TCGplayer",note);
    }
  }
  return results;
}

export function isInventoryDiscrepancy(status: InventoryStatus) {
  return status==="Quantity Mismatch" || status==="Missing from TCGplayer" || status==="Missing from SortSwift";
}

export function isMissingOrUnverified(status: InventoryStatus) {
  return status!=="Matched" && status!=="Quantity Mismatch";
}

export function missingOrUnverifiedInventoryIds(rows: ManagementRow[], field: "productId" | "skuId") {
  const ids: string[]=[];
  const otherField=field==="productId"?"skuId":"productId";
  let missing=0, unverified=0, withoutId=0, withOtherId=0;
  for (const row of rows) {
    if (!isMissingOrUnverified(row.status)) continue;
    if (row.status==="Missing from TCGplayer" || row.status==="Missing from SortSwift") missing++;
    else unverified++;
    if (row[field]) ids.push(row[field]);
    else {
      withoutId++;
      if (row[otherField]) withOtherId++;
    }
  }
  return {text:ids.join(", "), count:ids.length, missing, unverified, withoutId, withOtherId};
}

export function managementTotals(rows: ManagementRow[]) {
  const products=new Set<string>();
  const totals={products:0,listings:0,tcgQuantity:0,sortQuantity:0,listedValue:null as number|null,marketValue:null as number|null,
    difference:null as number|null,above:0,below:0,discrepancies:0,missingTcg:0,missingSort:0,unverified:0};
  for (const row of rows) {
    const quantity=row.tcgQuantity??0;
    if (quantity>0) totals.listings++;
    totals.tcgQuantity+=quantity;
    totals.sortQuantity+=row.sortQuantity??0;
    if (quantity>0) {
      if (row.productId) products.add(row.productId);
      if (row.listingValue!==null) totals.listedValue=(totals.listedValue??0)+row.listingValue;
      if (row.marketValue!==null) totals.marketValue=(totals.marketValue??0)+row.marketValue;
      if (row.priceDifference!==null) totals.difference=(totals.difference??0)+quantity*row.priceDifference;
      if ((row.priceDifference??0)>0) totals.above++;
      if ((row.priceDifference??0)<0) totals.below++;
    }
    if (isInventoryDiscrepancy(row.status)) totals.discrepancies++;
    if (row.status==="Missing from TCGplayer") totals.missingTcg++;
    if (row.status==="Missing from SortSwift") totals.missingSort++;
    if (row.status==="Unmatched Product" || row.status==="Unable to Verify") totals.unverified++;
  }
  return {...totals,products:products.size};
}
