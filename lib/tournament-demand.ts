import { csvCell, csvQuantity, mapColumns, parseCSV, productIdFrom } from "./csv";
import { numericFilterValue, normalizeLabel } from "./domain";

export const DAY = 86_400_000;
export const MIN_DECKS = 32;
export const MIN_TREND_DECKS = 16;
export const MIN_TOP_DECKS = 8;
export const TOURNAMENT_PAGE_SIZE = 250;
export const CATALOG_BATCH_SIZE = 80;
export const STANDARD_PAGE_SIZE = 1000;
const TYPES = ["pokemon", "trainer", "energy"] as const;
type CardType = typeof TYPES[number];
export type Tournament = {id: string; name: string; date: string; players: number};
type Printing = {set: string; number: string; name: string; type: CardType};
export type Deck = {placing: number|null; cards: (Printing & {count: number})[]};
export type TournamentDecks = Tournament & {decks: Deck[]};
export type CatalogCard = Printing & {dataId: number|null; productId: string|null};
export type CatalogSet = {code: string; name: string};
type Stats = {decks: number; copies: number; top: number; recent: number; prior: number};
type Counts = {decks: number; top: number; recent: number; prior: number};
export type ParsedDemandCsv = ReturnType<typeof parseCSV> & {
  listedRows?: number[];
  listedRowsSkipped?: number;
  fields: {name:number;set:number;setCode:number;number:number;quantity:number;price:number;type:number;productId:number};
};
export type DemandCsv = ParsedDemandCsv & {filename:string;version:string;updatedAt:number};
type InventoryCard = {
  key: string; name: string; set: string; number: string; quantity: number; price: number|null;
  productId: string; print: string|null; type: CardType|null; original: string[];
};
export type DemandRow = Omit<InventoryCard,"print"|"productId"> & {
  productId?: string;
  skuId?: string;
  rank: number|null; usage: number|null; average: number|null; copies: number;
  top: number|null; trend: number|null; score: number|null; unscored?: true;
};
export type DemandAnalysis = {
  timestamp: number; asOf: number; tournaments: Tournament[]; counts: Counts;
  inventory: {filename: string; version: string; updatedAt: number|null; headers: string[]};
  matching: number; rows: DemandRow[]; skipped: number; minimumPlayers: number;
  stats: [string,Stats][];
  cachedOnly?: true;
};
export type DemandSort = "rank"|"name"|"set"|"number"|"quantity"|"price"|"usage"|"average"|"copies"|"top"|"trend"|"score";
export const demandColumns: {key: DemandSort; label: string}[]=[
  {key:"rank",label:"Rank"},{key:"name",label:"Card Name"},{key:"set",label:"Set"},{key:"number",label:"Card Number"},
  {key:"quantity",label:"Inventory Quantity"},{key:"price",label:"SortSwift Market Price"},{key:"usage",label:"Deck Usage %"},
  {key:"average",label:"Average Copies"},{key:"copies",label:"Total Copies"},{key:"top",label:"Top 8 Usage %"},
  {key:"trend",label:"Demand Trend"},{key:"score",label:"Sell Priority Score"},
];
export type DemandColumn = DemandSort|"listed";
export const demandColumnChoices: {key: DemandColumn; label: string}[]=[{key:"listed",label:"Listed"},...demandColumns];
export type DemandView = {
  search: string; type: string; minPrice: string; maxPrice: string; minScore: string; maxScore: string;
  showUnused: boolean; sort: DemandSort; direction: "asc"|"desc"; exportLimit: string; originalCsv: boolean;
  minimumPlayers: string;
  visibleColumns: DemandColumn[];
  columnOrderVersion: 1;
};
export const defaultDemandView: DemandView = {
  search:"",type:"",minPrice:"",maxPrice:"",minScore:"",maxScore:"",
  showUnused:false,sort:"rank",direction:"asc",exportLimit:"25",originalCsv:false,minimumPlayers:"32",
  visibleColumns:demandColumnChoices.map(column=>column.key),columnOrderVersion:1,
};
type Json = Record<string,unknown>;
const record = (value: unknown): Json|null => value && typeof value === "object" && !Array.isArray(value) ? value as Json : null;
const nameKey = (value: unknown) => String(value ?? "").normalize("NFKD").replace(/\p{M}/gu,"")
  .toLowerCase().replace(/[^a-z0-9♀♂]/g,"");
const setKey = (value: unknown) => String(value ?? "").trim().toUpperCase();
function numberKey(value: unknown) {
  return String(value ?? "").trim().split("/")[0].trim().toUpperCase().replace(/(^|[A-Z])0+(?=\d)/g,"$1");
}
export const printKey = (set: string, number: string) => setKey(set)+"~"+numberKey(number);
export const validPrintKey = (key: string) => /^[A-Z0-9]{1,12}~[A-Z0-9!?]{1,16}$/.test(key);
const typeOf = (value: unknown) => TYPES.find(type=>type===nameKey(value)) ?? null;

export function parseTournamentPage(value: unknown) {
  if (!Array.isArray(value)) throw new Error("Limitless returned an invalid tournament page.");
  return value.map((item): Tournament => {
    const row=record(item);
    if (!row || row.game!=="PTCG" || row.format!=="STANDARD" || typeof row.id!=="string" ||
        !/^[a-f\d]{24}$/i.test(row.id) || typeof row.name!=="string" || typeof row.date!=="string" ||
        !Number.isFinite(Date.parse(row.date)) || typeof row.players!=="number" || !Number.isSafeInteger(row.players) || row.players<0)
      throw new Error("Limitless returned an unexpected tournament record.");
    return {id:row.id,name:row.name,date:row.date,players:row.players};
  });
}

export function parseStandings(value: unknown): Deck[] {
  if (!Array.isArray(value) || value.some(item=>!record(item)))
    throw new Error("Limitless returned invalid tournament standings.");
  // Placings are final on the official standings endpoint. Dropped players may have no placing.
  if (!value.some(item=>item.placing===1)) return [];
  return value.flatMap((item): Deck[] => {
    const list=record(item.decklist);
    if (!list) return [];
    const cards: Deck["cards"]=[];
    for (const type of TYPES) {
      const group=list[type];
      if (group===undefined) continue;
      if (!Array.isArray(group)) return [];
      for (const entry of group) {
        const card=record(entry);
        if (!card || typeof card.count!=="number" || !Number.isSafeInteger(card.count) || card.count<1 ||
            typeof card.name!=="string" || !nameKey(card.name) ||
            typeof card.set!=="string" || typeof card.number!=="string" ||
            !validPrintKey(printKey(card.set,card.number))) return [];
        cards.push({set:card.set,number:card.number,name:card.name,type,count:card.count});
      }
    }
    if (cards.reduce((sum,card)=>sum+card.count,0)!==60) return [];
    const placing=Number.isSafeInteger(item.placing) && item.placing>0 ? item.placing : null;
    return [{placing,cards}];
  });
}

export function parseCatalogSets(value: unknown): CatalogSet[] {
  if (!Array.isArray(value)) throw new Error("Limitless returned an invalid set catalog.");
  const sets=value.flatMap(item=>{
    const row=record(item);
    return row?.region==="int" && typeof row.code==="string" && /^[A-Z0-9]{1,12}$/.test(row.code) &&
      typeof row.name==="string" ? [{code:row.code,name:row.name}] : [];
  });
  if (!sets.length) throw new Error("Limitless did not return the international set catalog.");
  return sets;
}

export function parseCatalogCards(value: unknown): CatalogCard[] {
  if (!Array.isArray(value)) throw new Error("Limitless returned an invalid card catalog.");
  return value.flatMap(item=>{
    const row=record(item);
    if (!row || row.region!=="int" || row.language!=="en" || typeof row.set!=="string" ||
        typeof row.number!=="string" || typeof row.name!=="string" ||
        !validPrintKey(printKey(row.set,row.number))) return [];
    const type=typeOf(row.card_type);
    if (!type) return [];
    const dataId=typeof row.data_id==="number" && Number.isSafeInteger(row.data_id) && row.data_id>0 ? row.data_id : null;
    const productId=/^\d+$/.test(String(row.tcgplayer_id??"")) ? String(row.tcgplayer_id) : null;
    return [{set:row.set,number:row.number,name:row.name,type,dataId,productId}];
  });
}

const tagSeparators=/[,;|\r\n]+/;
const isListedTag=(tag: string)=>tag.trim().toLowerCase()==="listed";
const tagColumn=(headers: string[])=>headers.findIndex(header=>["tag","tags"].includes(normalizeLabel(header)));

export function prepareDemandCsv(text: string): ParsedDemandCsv {
  const {headers,records}=parseCSV(text);
  const byLabel=new Map(headers.map((header,index)=>[normalizeLabel(header),index]));
  const find=(...labels: string[])=>labels.map(label=>byLabel.get(label)).find(index=>index!==undefined)??-1;
  const fields={
    name:find("name","cardname","productname"),
    set:find("set","setname","expansion","expansionname"),
    setCode:find("setcode","expansioncode"),
    number:find("cardnumber","collectornumber","collectorno","collector","number","card"),
    quantity:headers.indexOf(mapColumns(headers).quantity??""),
    price:find("marketprice","sortswiftmarketprice","tcgmarketplaceprice","tcgplayermarketprice"),
    type:find("cardtype","supertype","producttype"),
    productId:find("idproduct","productid","tcgplayerproductid","producturl","tcgplayerurl"),
  };
  if (fields.name<0 || (fields.set<0 && fields.setCode<0) || fields.number<0)
    throw new Error("The tournament CSV needs columns for card name, set or set code, and card number.");
  if (!records.some(row=>row[fields.name]?.trim() && (row[fields.set]?.trim() || row[fields.setCode]?.trim()) && row[fields.number]?.trim()))
    throw new Error("The tournament CSV needs at least one card with a name, set, and card number.");
  const tags=tagColumn(headers);
  const listedRows=tags<0 ? [] : records.flatMap((row,index)=>row[tags].split(tagSeparators).some(isListedTag) ? [index] : []);
  return {headers,records,fields,listedRows};
}

export function hasUnlistedDemandRows(csv: DemandCsv) {
  return csv.records.length>(csv.listedRows?.length??0);
}

export function withDemandRowListed(csv: DemandCsv, index: number, listed: boolean): DemandCsv {
  const row=csv.records[index];
  if (!row) throw new Error("This card is no longer in the tournament CSV.");
  const listedRows=new Set(csv.listedRows);
  if (listed===listedRows.has(index)) return csv;
  if (listed) listedRows.add(index);
  else listedRows.delete(index);
  const tags=tagColumn(csv.headers);
  if (tags<0) return {...csv,listedRows:[...listedRows]};

  const record=[...row];
  const previous=row[tags];
  record[tags]=listed ? (previous.trim() ? previous+", listed" : "listed")
    : previous.split(tagSeparators).map(tag=>tag.trim()).filter(tag=>tag && !isListedTag(tag)).join(", ");
  const records=[...csv.records];
  records[index]=record;
  return {...csv,records,listedRows:[...listedRows]};
}

function demandCard(fields: ParsedDemandCsv["fields"], row: string[], index: number) {
  const cell=(field: keyof typeof fields)=>row[fields[field]]?.trim()??"";
  const setCode=cell("setCode"), price=numericFilterValue(cell("price"));
  return {
    key:String(index),name:cell("name"),set:cell("set")||setCode,setCode,number:cell("number"),
    quantity:csvQuantity(cell("quantity")),price:price!==null&&price>=0 ? price : null,
    productId:productIdFrom(cell("productId")),type:typeOf(cell("type")),original:row,
  };
}

export function demandWorkspaceRows(csv: DemandCsv, analyzed: DemandRow[]) {
  const byKey=new Map(analyzed.map(row=>[row.key,row]));
  const marked=new Set(csv.listedRows);
  const labels=csv.headers.map(normalizeLabel);
  const explicitProduct=["tcgplayerproductid","productid","tcgplayerurl","producturl"]
    .map(label=>labels.indexOf(label)).find(index=>index>=0)??-1;
  const explicitSku=labels.findIndex(label=>["skuid","tcgplayerskuid","tcgplayersku","marketplaceskuid","productconditionid"].includes(label));
  const listed: DemandRow[]=[], unlisted: DemandRow[]=[];
  csv.records.forEach((record,index)=>{
    const saved=byKey.get(String(index));
    const reference=record[csv.fields.productId]??"";
    const productId=saved?.productId||productIdFrom(record[explicitProduct]??"")||
      (/^https?:/i.test(reference.trim())?productIdFrom(reference):"");
    const sku=record[explicitSku]?.trim()??"";
    const stockId=/^\d+$/.test(sku)?{skuId:sku}:{};
    let row: DemandRow;
    if (saved) row={...saved,original:record,productId,...stockId};
    else {
      const {setCode,...card}=demandCard(csv.fields,record,index);
      row={...card,productId,...stockId,rank:null,usage:null,average:null,copies:0,top:null,trend:null,score:null,unscored:true};
    }
    (marked.has(index) ? listed : unlisted).push(row);
  });
  return {listed,unlisted};
}

export function demandInventory(csv: DemandCsv, sets: CatalogSet[]): InventoryCard[] {
  const aliases=new Map<string,Set<string>>();
  for (const {code,name} of sets) for (const label of [code,name]) {
    const key=nameKey(label);
    const known=aliases.get(key) ?? new Set();
    known.add(code);
    aliases.set(key,known);
  }
  const marked=new Set(csv.listedRows);
  return csv.records.flatMap((row,index)=>{
    if (marked.has(index)) return [];
    const {setCode,...card}=demandCard(csv.fields,row,index);
    const {set,number}=card;
    const possible=[setCode,set,set.replace(/^[A-Z][A-Z\d]{0,12}:\s*/i,"")];
    const codes=new Set(possible.flatMap(label=>[...(aliases.get(nameKey(label))??[])]));
    const key=codes.size===1 && number ? printKey([...codes][0],number) : "";
    return [{...card,print:validPrintKey(key) ? key : null}];
  });
}

function inventoryName(card: InventoryCard) {
  const match=card.name.match(/^(.*?)\s+[-–—]\s+([\da-z]+(?:\/[\da-z]+)?)\s*$/i);
  return nameKey(match && numberKey(match[2])===numberKey(card.number) ? match[1] : card.name);
}

export function unverifiedReprints(inventory: InventoryCard[], events: TournamentDecks[], catalog: CatalogCard[], standard: ReadonlySet<string>) {
  const printings=new Map(catalog.map(card=>[printKey(card.set,card.number),card]));
  const legalIds=new Set(catalog.filter(card=>standard.has(printKey(card.set,card.number))).map(card=>card.dataId));
  const observedIds=new Set<number>();
  for (const event of events) for (const deck of event.decks) for (const card of deck.cards) {
    const definition=printings.get(printKey(card.set,card.number));
    if (definition?.dataId && !legalIds.has(definition.dataId) &&
        definition.type===card.type && nameKey(definition.name)===nameKey(card.name))
      observedIds.add(definition.dataId);
  }
  const checks=new Map<number,string>();
  for (const item of inventory) {
    const definition=item.print ? printings.get(item.print) : undefined;
    if (item.print && definition?.dataId && observedIds.has(definition.dataId) && nameKey(definition.name)===inventoryName(item))
      checks.set(definition.dataId,item.print);
  }
  return [...checks.values()];
}

export function compareDemand(csv: DemandCsv, inventory: InventoryCard[], events: TournamentDecks[],
  catalog: CatalogCard[], standard: ReadonlySet<string>, asOf: number, minimumPlayers=32, timestamp=Date.now()): DemandAnalysis {
  const printings=new Map<string,CatalogCard>();
  for (const card of catalog) printings.set(printKey(card.set,card.number),card);
  const byProduct=new Map(catalog.filter(card=>card.productId).map(card=>[card.productId,card]));
  const legalFunctions=new Set(catalog.filter(card=>card.dataId!==null &&
    standard.has(printKey(card.set,card.number))).map(card=>card.dataId));
  const observed=new Map<string,Printing>();
  const counts: Counts={decks:0,top:0,recent:0,prior:0};
  const stats=new Map<string,Stats>();
  for (const event of events) {
    const age=asOf-Date.parse(event.date);
    const recent=age<7*DAY, prior=age>=7*DAY && age<14*DAY;
    for (const deck of event.decks) {
      const top=deck.placing!==null && deck.placing<=8;
      counts.decks++;
      if (top) counts.top++;
      if (recent) counts.recent++;
      if (prior) counts.prior++;
      const copies=new Map<string,number>();
      for (const card of deck.cards) {
        const print=printKey(card.set,card.number);
        const definition=printings.get(print);
        const valid=definition?.type===card.type && nameKey(definition.name)===nameKey(card.name);
        const identity=valid && definition?.dataId ? "id:"+definition.dataId : "print:"+print+":"+nameKey(card.name);
        observed.set(print+":"+nameKey(card.name),card);
        copies.set(identity,(copies.get(identity)??0)+card.count);
      }
      for (const [identity,count] of copies) {
        const stat=stats.get(identity)??{decks:0,copies:0,top:0,recent:0,prior:0};
        stat.decks++;
        stat.copies+=count;
        if (top) stat.top++;
        if (recent) stat.recent++;
        if (prior) stat.prior++;
        stats.set(identity,stat);
      }
    }
  }
  if (!counts.decks) throw new Error("No valid completed decklists were available for these tournaments.");
  const rows: DemandRow[]=inventory.map(({print,productId,...card})=>{
    const name=inventoryName({...card,print,productId});
    const candidate=print ? printings.get(print) : byProduct.get(productId);
    const definition=candidate && nameKey(candidate.name)===name &&
      (!card.number || numberKey(candidate.number)===numberKey(card.number)) ? candidate : null;
    const exact=print ?? (definition ? printKey(definition.set,definition.number) : null);
    const direct=exact ? observed.get(exact+":"+name) : undefined;
    // Count functional reprints only when a verified printing is currently Standard legal.
    // The current legal pool also excludes cards seen before a recent rotation.
    const legal=(exact!==null && standard.has(exact)) || (definition?.dataId!=null && legalFunctions.has(definition.dataId));
    const stat=legal ? ((definition?.dataId ? stats.get("id:"+definition.dataId) : undefined) ??
      (direct && stats.get("print:"+exact+":"+name))) : undefined;
    const usage=(stat?.decks??0)/counts.decks;
    const top=counts.top>=MIN_TOP_DECKS ? (stat?.top??0)/counts.top : null;
    const trend=counts.recent>=MIN_TREND_DECKS && counts.prior>=MIN_TREND_DECKS
      ? (stat?.recent??0)/counts.recent-(stat?.prior??0)/counts.prior : null;
    let score: number|null=null;
    if (stat && counts.decks>=MIN_DECKS) {
      const volume=Math.min(1,stat.copies/counts.decks/4);
      const weight=.85+(trend===null?0:.10)+(top===null?0:.05);
      score=Math.round(100*(.60*volume+.25*usage+.10*Math.max(0,trend??0)+.05*(top??0))/weight);
    }
    return {...card,productId:definition?.productId??"",type:definition?.type ?? direct?.type ?? card.type,rank:null,usage,average:stat ? stat.copies/stat.decks : null,
      copies:stat?.copies??0,top,trend,score};
  });
  const matching=rows.filter(row=>row.copies>0).sort((a,b)=>(b.score??-1)-(a.score??-1) ||
    (b.usage??0)-(a.usage??0) || b.copies-a.copies || a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
  matching.forEach((row,index)=>{row.rank=index+1;});
  const {filename,version,updatedAt,headers}=csv;
  return {timestamp,asOf,tournaments:events.filter(event=>event.decks.length).map(({id,name,date,players})=>({id,name,date,players})),
    skipped:events.filter(event=>!event.decks.length).length,counts,inventory:{filename,version,updatedAt,headers},
    matching:matching.length,rows,stats:[...stats],minimumPlayers};
}

export function demandRows(rows: DemandRow[], view: DemandView) {
  const search=nameKey(view.search);
  const minPrice=numericFilterValue(view.minPrice), maxPrice=numericFilterValue(view.maxPrice);
  const minScore=numericFilterValue(view.minScore), maxScore=numericFilterValue(view.maxScore);
  const within=(value: number|null,min: number|null,max: number|null) =>
    (min===null || value!==null && value>=min) && (max===null || value!==null && value<=max);
  return rows.filter(row=>(view.showUnused || row.unscored || row.copies>0) && (!view.type || (row.type??"unknown")===view.type) &&
    (!search || nameKey(row.name+" "+row.set+" "+row.number).includes(search)) &&
    within(row.price,minPrice,maxPrice) && within(row.score,minScore,maxScore))
    .sort((a,b)=>{
      const left=a[view.sort],right=b[view.sort];
      if (left===null || right===null) return Number(left===null)-Number(right===null) || a.name.localeCompare(b.name);
      const comparison=typeof left==="number" && typeof right==="number" ? left-right :
        String(left).localeCompare(String(right),undefined,{numeric:true});
      return (view.direction==="asc" ? comparison : -comparison) || a.key.localeCompare(b.key);
    });
}

export function demandCsv(analysis: DemandAnalysis, rows: DemandRow[], limit: string, original: boolean) {
  const ranked=rows.filter(row=>row.rank!==null).sort((a,b)=>a.rank!-b.rank!);
  const selected=limit==="all" ? ranked : ranked.slice(0,Number(limit));
  const headers=original ? analysis.inventory.headers : demandColumns.map(column=>column.label);
  const lines=original ? selected.map(row=>row.original.map(csvCell).join(",")) : selected.map(row=>demandColumns.map(({key})=>{
    const value=row[key];
    return csvCell((key==="usage" || key==="top" || key==="trend") && typeof value==="number"
      ? Number((value*100).toFixed(2)) : key==="average" && typeof value==="number" ? Number(value.toFixed(2)) : value);
  }).join(","));
  return new Blob(["\uFEFF",headers.map(csvCell).join(","),"\r\n",lines.join("\r\n"),lines.length ? "\r\n" : ""],{type:"text/csv;charset=utf-8"});
}
