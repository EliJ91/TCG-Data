import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const repo=fileURLToPath(new URL("../",import.meta.url));
const bundle=await build({
  stdin:{contents:'export * from "./lib/tcg-management"; export * from "./lib/tcg-management-view"; export * from "./lib/tcg-marketplace";',resolveDir:repo,loader:"ts"},
  bundle:true,format:"esm",platform:"node",write:false,
});
const management=await import("data:text/javascript;base64,"+Buffer.from(bundle.outputFiles[0].text).toString("base64"));
const listingHeader="TCGplayer Id,Product ID,Product Name,Set Name,Number,Condition,Printing,Language,Total Quantity,TCG Marketplace Price,TCG Market Price,Photo URL";
const sortFormat="TCGplayer Id,Add to Quantity,TCG Marketplace Price";
const nativeFormat="TCGplayer Id,SKU Id,Name,Set,Number,Condition,Printing,Language,Quantity,ID Product,CDN Image";
const stamp=1;
function snapshot(text,source,complete=true) {
  return {...management.parseManagementInventory(text,source),filename:source+".csv",importedAt:stamp,complete,
    ...(source==="seller"?{seller:management.defaultSeller}:{})};
}
function compare(seller,owned,daily={},catalog={},sellerMatches=true) {
  return management.compareManagement(seller,owned,daily,catalog,sellerMatches);
}
const bySku=(rows,id)=>rows.find(row=>row.skuId===id);

test("reads the Seller Portal and both SortSwift formats without confusing SKU, Product and Cardmarket IDs",()=>{
  const seller=snapshot(listingHeader+"\n00121,501,Test Card,Test Set,001,Near Mint (Reverse Holofoil),,EN,4,$1.50,$2.00,","seller");
  const marketplace=snapshot(sortFormat+"\n00121,7,1.25","sortswift");
  const native=snapshot(nativeFormat+"\n00501,00121,Test Card,Test Set,001,NM,Reverse Holo,English,7,999,","sortswift");
  assert.equal(seller.cards[0].skuId,"121");
  assert.equal(seller.cards[0].productId,"501");
  assert.equal(seller.cards[0].condition,"NM");
  assert.equal(seller.cards[0].printing,"Reverse Holofoil");
  assert.equal(seller.cards[0].language,"English");
  assert.equal(marketplace.cards[0].skuId,"121");
  assert.equal(marketplace.cards[0].productId,"");
  assert.equal(native.cards[0].skuId,"121");
  assert.equal(native.cards[0].productId,"501");
  const row=compare(seller,marketplace)[0];
  assert.equal(row.status,"Quantity Mismatch");
  assert.equal(row.quantityDifference,3);
  assert.equal(row.priceDifference,-50);
  assert.equal(row.pricePercent,-25);
  assert.equal(row.priceSource,"TCGplayer export · SKU");
  assert.equal(row.image,"https://tcgplayer-cdn.tcgplayer.com/product/501_200w.jpg");
  assert.equal(compare(seller,native)[0].status,"Quantity Mismatch");
  const mixed=snapshot(listingHeader+"\n121,501,Test Card,Set,1,NM,Normal,EN,2,1,2,\n,501,Test Card,Set,1,NM,Normal,EN,2,1,2,","seller");
  assert.equal(mixed.conflicts,1);
  assert.equal(mixed.cards.find(card=>!card.skuId).quantity,null);
  const cardmarket=snapshot(nativeFormat+"\n,,Name,Set,1,NM,Normal,English,1,999,","sortswift");
  assert.equal(cardmarket.cards[0].productId,"");
  assert.equal(compare(null,cardmarket)[0].status,"Unmatched Product");
  assert.throws(()=>snapshot(sortFormat+"\n121,7,1","seller"),/Total Quantity/);
});

test("falls back to an exact product variant and never matches by name or mismatched SKUs",()=>{
  const columns="Product ID,SKU ID,Name,Set,Card Number,Condition,Printing,Language,Quantity";
  const seller=snapshot(columns+"\n501,121,Test Card,Set,1,Near Mint,Normal,English,2","seller");
  const exact=snapshot(columns+"\n501,,Test Card,Set,1,NM,Non-Foil,EN,2","sortswift");
  assert.equal(compare(seller,exact)[0].status,"Matched");
  for (const [input,expected] of [
    ["501,122,Test Card,Set,1,NM,Normal,EN,2",["Unable to Verify","Unable to Verify"]],
    ["501,,Test Card,Set,1,NM,Normal,,2",["Unable to Verify","Unmatched Product"]],
    ["501,,Test Card,Set,1,NM,Normal,JP,2",["Missing from SortSwift","Missing from TCGplayer"]],
    ["502,,Test Card,Set,1,NM,Normal,EN,2",["Missing from SortSwift","Missing from TCGplayer"]],
    ["502,121,Test Card,Set,1,NM,Normal,EN,2",["Unable to Verify"]],
  ]) {
    const rows=compare(seller,snapshot(columns+"\n"+input,"sortswift"));
    assert.deepEqual(rows.map(row=>row.status),expected,input);
  }
});

test("reads Product IDs from SortSwift Market Data exports without treating them as SKUs",()=>{
  const headers="Set,Set Code,Card Number,Name,Market Price,Condition,Language,Printing,Quantity,TCGplayer Id,CDN Image";
  const image="https://sortswift.nyc3.cdn.digitaloceanspaces.com/cards/";
  const owned=snapshot(headers+"\nSV07: Stellar Crown,SCR,165/142,Kofu,1.07,NM,EN,Holofoil,2,567467,"+image+"567467.jpg"+
    "\nSV07: Stellar Crown,SCR,138/142,Kofu,0.19,NM,EN,Normal,1,567404,"+image+"567404.jpg"+
    "\nTest Set,TS,001/142,Inconsistent ID,1,NM,EN,Normal,1,123,"+image+"124.jpg","sortswift");
  assert.deepEqual(owned.cards.map(({productId,skuId})=>[productId,skuId]),[["567467",""],["567404",""],["",""]]);
  const storefront=snapshot(listingHeader+"\n121,567467,Kofu,SV07: Stellar Crown,165/142,NM,Holofoil,EN,2,1,2,","seller");
  assert.equal(compare(storefront,owned).find(row=>row.productId==="567467").status,"Matched");
  assert.equal(management.missingOrUnverifiedInventoryIds(compare(null,owned),"productId").text,"567467, 567404");
  assert.equal(snapshot(sortFormat+"\n567467,2,1","sortswift").cards[0].productId,"");

  const fullMarketExport="Set,Set Code,Card Number,Name,Your Price,Market Price,Low Price,Mid Price,High Price,Condition,Language,Printing,Quantity,Remarks,TCGplayer Id,CDN Image,Tags";
  const withoutImage=snapshot(fullMarketExport+"\nSV07: Stellar Crown,SCR,165/142,Kofu,1,1.07,.90,1.07,1.2,NM,EN,Holofoil,2,,567467,,","sortswift");
  assert.deepEqual(withoutImage.cards.map(({productId,skuId})=>[productId,skuId]),[["567467",""]]);
});

test("all management CSV formats read populated aliases when a preferred field is empty or unusable",()=>{
  const columns="Name,Product Name,Product ID,TCGplayer Product ID,SKU ID,Product Condition ID,Card Number,Number,Set Name,Set,Condition,Card Condition,Printing,Finish,Language,Lang,Total Quantity,Quantity,My Price,Listing Price";
  for (const source of ["seller","sortswift"]) {
    const saved=snapshot(columns+"\n,Test Card,invalid,501,invalid,121,,123,,Test Set,N/A,NM,,Holofoil,Unknown,EN,,0,invalid,0",source);
    const [card]=saved.cards;
    assert.equal(saved.invalidQuantities,0);
    assert.deepEqual([card.name,card.productId,card.skuId,card.number,card.set,card.condition,card.printing,card.language,card.quantity,card.listPrice],
      ["Test Card","501","121","123","Test Set","NM","Holofoil","English",0,0]);
  }
  const fromLink=snapshot(sortFormat+"\nhttps://www.tcgplayer.com/product/501,3,1","sortswift");
  assert.equal(fromLink.cards[0].productId,"501");
  const fromImage=snapshot("Name,TCGplayer Id,Quantity,Photo URL,CDN Image\nTest Card,501,1,https://images.example.test/user.png,https://sortswift.nyc3.cdn.digitaloceanspaces.com/cards/501.jpg","sortswift");
  assert.equal(fromImage.cards[0].productId,"501");
  assert.equal(fromImage.cards[0].image,"https://images.example.test/user.png");
});

test("never asserts a missing card against a partial, failed, conflicting or unavailable inventory",()=>{
  const owned=snapshot(sortFormat+"\n120,3,1.50","sortswift");
  const empty=snapshot("TCGplayer Id,Total Quantity","seller");
  assert.equal(compare(empty,owned)[0].status,"Missing from TCGplayer");
  assert.equal(compare(null,owned)[0].status,"Unable to Verify");
  assert.equal(compare({...empty,complete:false},owned)[0].status,"Unable to Verify");
  assert.equal(compare(empty,owned,{},{},false)[0].status,"Unable to Verify");
  const invalid=snapshot("TCGplayer Id,Total Quantity\n121,invalid","seller");
  assert.equal(invalid.invalidQuantities,1);
  assert.equal(bySku(compare(invalid,owned),"120").status,"Unable to Verify");
  const exported=snapshot("TCGplayer Id,Total Quantity\n120,2\n120,2\n121,4\n121,5\n122,0","seller");
  assert.equal(exported.duplicates,1);
  assert.equal(exported.conflicts,1);
  const rows=compare(exported,owned);
  assert.equal(bySku(rows,"120").status,"Quantity Mismatch");
  assert.equal(bySku(rows,"121").status,"Unable to Verify");
  assert.equal(bySku(rows,"121").tcgQuantity,null);
  assert.equal(bySku(rows,"122"),undefined);
  assert.equal(compare(snapshot("TCGplayer Id,Total Quantity\n120,0","seller"),owned)[0].status,"Missing from TCGplayer");
});

test("unverified comparisons name the source or fields that need checking",()=>{
  const listed=snapshot(listingHeader+"\n121,501,Test Card,Set,1,NM,Normal,EN,2,1,2,","seller");
  const owned=snapshot(nativeFormat+"\n501,121,Test Card,Set,1,NM,Normal,EN,2,,","sortswift");
  assert.equal(compare(listed,owned)[0].comparisonNote,"");
  assert.match(compare(listed,null)[0].comparisonNote,/SortSwift CSV has not been loaded/);
  assert.match(compare(null,owned)[0].comparisonNote,/TCGplayer inventory has not been loaded/);
  assert.match(compare(listed,{...owned,cards:[],complete:false})[0].comparisonNote,/SortSwift CSV needs a complete/);
  assert.match(compare(listed,owned,{},{},false)[0].comparisonNote,/different seller/);

  const invalid=snapshot(nativeFormat+"\n501,121,Test Card,Set,1,NM,Normal,EN,invalid,,","sortswift");
  assert.match(compare(listed,invalid)[0].comparisonNote,/invalid quantity in SortSwift CSV/);
  const duplicate=snapshot(nativeFormat+"\n501,121,Test Card,Set,1,NM,Normal,EN,2,,\n501,121,Test Card,Set,1,NM,Normal,EN,4,,","sortswift");
  assert.match(compare(listed,duplicate)[0].comparisonNote,/SortSwift CSV has conflicting rows for this card/);
  const different=snapshot(nativeFormat+"\n501,121,Test Card,Set,1,LP,Normal,JP,2,,","sortswift");
  assert.match(compare(listed,different)[0].comparisonNote,/disagree on condition, language/);
  const differentSku=snapshot(nativeFormat+"\n501,122,Test Card,Set,1,NM,Normal,EN,2,,","sortswift");
  assert.match(compare(listed,differentSku)[0].comparisonNote,/SortSwift CSV has a possible match. Check SKU IDs/);
  assert.match(compare(listed,differentSku)[1].comparisonNote,/TCGplayer inventory has a possible match. Check SKU IDs/);

  const withoutLanguage=snapshot(listingHeader+"\n121,501,Test Card,Set,1,NM,Normal,,2,1,2,","seller");
  const withoutSku=snapshot(nativeFormat+"\n501,,Test Card,Set,1,NM,Normal,EN,2,,","sortswift");
  assert.equal(compare(withoutLanguage,withoutSku).find(row=>row.key.startsWith("sortswift:")).comparisonNote,
    "Rows with this Product ID in TCGplayer inventory are missing language.");
  const metadataOnly=snapshot(nativeFormat+"\n,,Test Card,Set,1,NM,Normal,EN,2,,","sortswift");
  assert.equal(compare(withoutLanguage,metadataOnly).find(row=>row.key.startsWith("sortswift:")).comparisonNote,
    "Some unmatched rows in TCGplayer inventory are missing language.");
});

test("discrepancy ID lists keep one ID per eligible row and account for rows without an ID",()=>{
  const idList=management.missingOrUnverifiedInventoryIds;
  const rows=[
    {status:"Missing from SortSwift",productId:"501",skuId:"122"},
    {status:"Missing from TCGplayer",productId:"502",skuId:"123"},
    {status:"Missing from TCGplayer",productId:"",skuId:"124"},
    {status:"Missing from TCGplayer",productId:"503",skuId:""},
    {status:"Unable to Verify",productId:"501",skuId:"122"},
    {status:"Unable to Verify",productId:"505",skuId:"126"},
    {status:"Unmatched Product",productId:"506",skuId:""},
    {status:"Unmatched Product",productId:"",skuId:""},
    {status:"Matched",productId:"504",skuId:"125",sortPriceDifference:100},
    {status:"Quantity Mismatch",productId:"507",skuId:"121"},
  ];
  assert.deepEqual(idList(rows,"productId"),{
    text:"501, 502, 503, 501, 505, 506",count:6,missing:4,unverified:4,withoutId:2,withOtherId:1,
  });
  assert.deepEqual(idList(rows,"skuId"),{
    text:"122, 123, 124, 122, 126",count:5,missing:4,unverified:4,withoutId:3,withOtherId:2,
  });
  assert.deepEqual(idList(rows.slice(-2),"productId"),{text:"",count:0,missing:0,unverified:0,withoutId:0,withOtherId:0});
});

test("reads TCGCSV combined exports and prices JSON and keeps unavailable prices distinct from zero",()=>{
  const input="productId,name,imageUrl,extNumber,marketPrice,subTypeName\n501,Test Card,https://example.test/card.jpg,001,1,Normal\n501,Test Card,https://example.test/card.jpg,001,2,Reverse Holofoil";
  const parsed=management.parseDailyMarketFile(input);
  const daily=management.mergeDailyPrices({},parsed.prices);
  assert.deepEqual(parsed.catalog,[{productId:"501",name:"Test Card",number:"001",image:"https://example.test/card.jpg"}]);
  const json=management.parseDailyMarketFile(JSON.stringify({success:true,errors:[],results:[
    {productId:502,marketPrice:1.25,subTypeName:"Normal"},
    {productId:503,marketPrice:null,subTypeName:"Normal"},
    {productId:504,marketPrice:0,subTypeName:"Normal"},
  ]}));
  assert.deepEqual(json.prices.map(price=>price.cents),[125,null,0]);
  assert.throws(()=>management.parseDailyMarketFile("productId,name\n501,Test Card"),/TCGCSV/);
  const all=management.mergeDailyPrices(daily,json.prices);
  const newer=management.mergeDailyPrices(all,[{productId:"501",printing:"Normal",cents:125}]);
  assert.deepEqual(newer["501"].map(entry=>entry.cents).sort((a,b)=>a-b),[125,200]);
  const seller=snapshot(listingHeader+"\n"+
    "121,501,Test Card,Test Set,001,NM,Reverse Holofoil,EN,4,1.50,,\n"+
    "122,502,Other Card,Other Set,002,NM,Normal,EN,2,2.40,2.00,\n"+
    "123,503,No quote,Other Set,003,NM,Normal,EN,1,2.30,,\n"+
    "124,504,Zero quote,Other Set,004,NM,Normal,EN,1,0,,","seller");
  const catalog=Object.fromEntries(parsed.catalog.map(card=>[card.productId,card]));
  const rows=compare(seller,null,all,catalog);
  assert.equal(bySku(rows,"121").priceSource,"TCGCSV daily · Product");
  assert.equal(bySku(rows,"121").marketPrice,200);
  assert.equal(bySku(rows,"121").image,"https://example.test/card.jpg");
  assert.equal(bySku(rows,"122").marketPrice,200);
  assert.equal(bySku(rows,"122").priceDifference,40);
  assert.equal(bySku(rows,"123").marketPrice,null);
  assert.equal(bySku(rows,"123").priceDifference,null);
  assert.equal(bySku(rows,"124").marketPrice,0);
  assert.equal(bySku(rows,"124").pricePercent,null);
  assert.deepEqual(management.managementTotals(rows),{
    products:4,listings:4,tcgQuantity:8,sortQuantity:0,listedValue:1310,marketValue:1200,difference:-120,
    above:1,below:1,discrepancies:0,missingTcg:0,missingSort:0,unverified:4,
  });
  const view=management.defaultManagementView;
  const filtered=patch=>management.filterManagementRows(rows,{...view,filters:{...view.filters,...patch}}).map(row=>row.skuId);
  assert.deepEqual(filtered({search:"501",printing:"Reverse Holofoil",condition:"NM",set:"Test Set",language:"English",pricePosition:"below"}),["121"]);
  assert.deepEqual(filtered({minimum:"2.30",maximum:"2.30"}),["123"]);
  assert.deepEqual(filtered({pricePosition:"above"}),["122"]);
  assert.deepEqual(filtered({comparison:"missing-tcg"}),[]);
  assert.deepEqual(management.filterManagementRows(rows,{...view,sort:"marketPrice",descending:true}).map(row=>row.skuId),["122","121","124","123"]);
});

test("checks seller metadata and extracts recognized storefront identifiers",()=>{
  const seller=management.sellerConfig("Jerni TCG","https://www.tcgplayer.com/sellers/Jerni-TCG/Ab12cd34");
  assert.equal(seller.id,"Ab12cd34");
  assert.equal(management.sellerConfig("Jerni TCG","https://www.tcgplayer.com/search/all/product?seller=Ab12cd34").id,"Ab12cd34");
  assert.equal(management.sellerConfig("Jerni TCG","https://store.tcgplayer.com/sellerfeedback/Ab12cd34").id,"Ab12cd34");
  assert.equal(management.sellerConfig("Jerni TCG","Ab12cd34").id,"Ab12cd34");
  assert.throws(()=>management.sellerConfig("Jerni TCG","https://www.tcgplayer.com.example.test/sellers/Jerni/Ab12cd34"),/HTTPS storefront/);
  assert.throws(()=>management.checkSellerIdentity(seller,{id:"bad",name:"Jerni TCG"}),/differs/);
  assert.equal(management.checkSellerIdentity(seller,{id:"ab12cd34",name:"Renamed store"}),true);
  assert.equal(management.checkSellerIdentity(seller,{id:"",name:""}),false);
  const data=snapshot("TCGplayer Id,Total Quantity,Seller ID,Seller Name\n123,5,Ab12cd34,Jerni TCG","seller");
  assert.equal(management.sellerSnapshotMatches(seller,data),true);
  assert.equal(management.sellerSnapshotMatches({...seller,id:"other"},data),false);
});

test("compares 50,000 rows from each source using exact SKU identifiers",()=>{
  const size=50000;
  const listed=["TCGplayer Id,Total Quantity"],owned=[sortFormat];
  for (let index=1;index<=size;index++) {
    listed.push(index+",2");
    owned.push(index+",3,");
  }
  const result=compare(snapshot(listed.join("\n"),"seller"),snapshot(owned.join("\n"),"sortswift"));
  assert.equal(result.length,size);
  assert(result.every(row=>row.status==="Quantity Mismatch"&&row.quantityDifference===1));
  const totals=management.managementTotals(result);
  assert.equal(totals.tcgQuantity,size*2);
  assert.equal(totals.sortQuantity,size*3);
  assert.equal(totals.discrepancies,size);
});

const testSeller={name:"Test storefront",id:"100",url:"",marketplaceKey:"test-key"};
const storefrontListing=(id,changes={})=>({
  listingId:"listing-"+id,productConditionId:10000+id,sellerKey:"TEST-KEY",quantity:2,sellerPrice:1.5,
  condition:"Near Mint",printing:"Normal",language:"English",sellerShippingPrice:0.75,directInventory:999,...changes,
});
const storefrontProduct=(id,changes={})=>({
  productId:id,productName:"Test Card "+id,setName:"Test Set",setCode:"TS",rarityName:"Rare",
  marketPrice:2,customAttributes:{number:"001/120"},listings:[storefrontListing(id)],...changes,
});
const page=(products,totalResults=products.length)=>Response.json({results:[{results:products,totalResults}]});
const refresh=(responses,overrides={})=>management.fetchMarketplaceInventory(testSeller,{
  allowed:true,signal:new AbortController().signal,onProgress:()=>{},waitBetweenPages:async()=>{},
  fetchPage:async()=>responses.shift()??assert.fail("Unexpected retry or extra page"),...overrides,
});

test("requests separate English and Japanese product lines, paginates, and deduplicates listing rows",async()=>{
  const first=Array.from({length:50},(_,index)=>storefrontProduct(index+1));
  const normal=storefrontListing(1);
  first[0].listings=[normal,{...normal},storefrontListing(110,{printing:"Reverse Holofoil",sellerPrice:2.5,quantity:1})];
  const japanese=storefrontProduct(102,{productLineName:"Pokémon (Japan)",listings:[storefrontListing(102,{language:"JP"})]});
  const responses=[page(first,51),page([storefrontProduct(51)],51),page([japanese])];
  const seen=[],progress=[];
  const inventory=await refresh(responses,{
    fetchPage:async(url,request)=>{
      assert.equal(url,"/api/management/marketplace-page");
      assert.equal(request.method,"POST");
      assert.equal(request.credentials,"omit");
      const body=JSON.parse(request.body);
      assert.equal(body.sellerKey,testSeller.marketplaceKey);
      seen.push([body.productLine,body.from]);
      return responses.shift()??assert.fail("Unexpected page");
    },
    onProgress:value=>progress.push([value.productLine,value.completed,value.total]),
  });
  assert.deepEqual(seen,[["pokemon",0],["pokemon",50],["pokemon-japan",0]]);
  assert.deepEqual(progress,[["pokemon",50,51],["pokemon",51,51],["pokemon-japan",1,1]]);
  assert.equal(inventory.cards.length,53);
  assert.equal(inventory.duplicates,1);
  assert.equal(inventory.complete,true);
  assert.equal(inventory.marketplaceSellerKey,testSeller.marketplaceKey);
  assert.equal(inventory.cards[0].quantity,2);
  assert.equal(inventory.cards[0].skuId,"10001");
  assert.equal(inventory.cards[0].shippingPrice,75);
  assert.equal(inventory.cards[1].printing,"Reverse Holofoil");
  assert.equal(inventory.cards.at(-1).language,"Japanese");
  assert.equal(management.sellerSnapshotMatches({...testSeller,name:"Renamed"},inventory),true);
  assert.equal(management.sellerSnapshotMatches({...testSeller,marketplaceKey:"other"},inventory),false);
});

test("uses product prices for totals and compares exact SKUs or fully matching card metadata",async()=>{
  const seller=await refresh([
    page([storefrontProduct(1,{listings:[storefrontListing(1),storefrontListing(101,{printing:"Reverse Holofoil",quantity:1,sellerPrice:3})]})]),
    page([storefrontProduct(2,{setName:"Japan Set",setCode:"JS",marketPrice:0,listings:[storefrontListing(2,{language:"JP"})]})]),
  ]);
  const columns="SKU ID,Product ID,Name,Set,Card Number,Condition,Printing,Language,Quantity,Your Price";
  const owned=snapshot(columns+"\n10001,1,Test Card 1,Test Set,001/120,NM,Normal,English,4,1.25\n"+
    ",,Test Card 1,TS,1/120,NM,Reverse Holo,EN,1,3\n"+
    ",,Different variant,Japan Set,001/120,NM,Normal,English,2,1.5","sortswift");
  const rows=compare(seller,owned,{"2":[{productId:"2",printing:"Normal",cents:500}]});
  const first=rows.find(row=>row.listingId==="listing-1"), reverse=rows.find(row=>row.listingId==="listing-101");
  const japanese=rows.find(row=>row.listingId==="listing-2");
  assert.equal(first.status,"Quantity Mismatch");
  assert.equal(first.quantityDifference,2);
  assert.equal(first.sortPriceDifference,25);
  assert.equal(first.priceSource,"TCGplayer marketplace · Product");
  assert.equal(first.priceDifference,-50);
  assert.equal(first.pricePercent,-25);
  assert.equal(first.listingValue,300);
  assert.equal(first.marketValue,400);
  assert.equal(reverse.status,"Matched");
  assert.equal(reverse.marketPrice,200);
  assert.equal(reverse.rarity,"Rare");
  assert.equal(japanese.status,"Missing from SortSwift");
  assert.equal(japanese.marketPrice,null);
  assert.equal(japanese.pricePercent,null);
  assert.equal(rows.find(row=>row.name==="Different variant").status,"Missing from TCGplayer");
  assert.deepEqual(management.managementTotals(rows),{
    products:2,listings:3,tcgQuantity:5,sortQuantity:7,listedValue:900,marketValue:600,difference:0,
    above:1,below:1,discrepancies:3,missingTcg:1,missingSort:1,unverified:0,
  });
  const ambiguous=snapshot(columns+"\n,,A,TS,001/120,NM,Normal,EN,7,1\n,,B,Test Set,001/120,NM,Normal,EN,1,2","sortswift");
  const ambiguousRows=compare(seller,ambiguous);
  assert.equal(ambiguousRows.find(row=>row.listingId==="listing-1").status,"Unable to Verify");
  assert(ambiguousRows.filter(row=>row.name==="A"||row.name==="B").every(row=>row.status==="Unable to Verify"));
  const oldView={...management.defaultManagementView,columnVersion:undefined,columns:["name","listPrice"]};
  const restored=management.restoreManagementView(oldView);
  assert.deepEqual(restored.columns,["name","listPrice","rarity","listingValue","marketValue"]);
  assert.deepEqual(management.restoreManagementView({...restored,columns:["name"]}).columns,["name"]);
});

test("blocks unpermitted live calls and rejects rate limits, wrong sellers and partial pages",async()=>{
  await assert.rejects(refresh([],{allowed:false}),/permission/);
  await assert.rejects(refresh([new Response(null,{status:429,headers:{"Retry-After":"120"}})]),problem=>
    problem instanceof management.MarketplaceRequestError && problem.retryAt>Date.now()+110_000);
  await assert.rejects(refresh([new Response(null,{status:403})]),problem=>
    problem instanceof management.MarketplaceRequestError && /HTTP 403/.test(problem.message) && problem.retryAt>Date.now()+59_000);
  const reset=new Date(Date.now()+120_000).toUTCString();
  await assert.rejects(refresh([new Response(null,{status:503,headers:{"Retry-After":reset}})]),problem=>
    problem instanceof management.MarketplaceRequestError && problem.retryAt===Date.parse(reset));
  await assert.rejects(refresh([page([storefrontProduct(1,{listings:[storefrontListing(1,{sellerKey:"other"})]})])]),/Seller Key/);
  await assert.rejects(refresh([page([storefrontProduct(1,{listings:[storefrontListing(1,{quantity:undefined})]})])]),/invalid ID or quantity/);
  await assert.rejects(refresh([Response.json({errors:["partial results"],results:[{results:[],totalResults:0}]})]),/incomplete/);
  await assert.rejects(refresh([page([storefrontProduct(1)],3)]),/incomplete/);
  const first=Array.from({length:50},(_,index)=>storefrontProduct(index+1));
  await assert.rejects(refresh([page(first,51),page([first[0]],51)]),/repeated a product/);
  await assert.rejects(refresh([page(first,51),page([storefrontProduct(51),storefrontProduct(52)],52)]),/count changed/);
  await assert.rejects(refresh([page(first,5000)]),/request limit/);
  await assert.rejects(refresh([page([]),new Response(null,{status:503})]),/HTTP 503/);
});

test("spaces requests by at least one second and waits for each page to finish",async()=>{
  const starts=[];
  let finished=0;
  await management.fetchMarketplaceInventory(testSeller,{
    allowed:true,signal:new AbortController().signal,onProgress:()=>{finished++;},
    fetchPage:async()=>{
      assert.equal(starts.length,finished);
      starts.push(performance.now());
      return page([]);
    },
  });
  assert.equal(starts.length,2);
  assert(starts[1]-starts[0]>=1000);
});

test("refresh locks across tabs and persists cooldowns for success, denial and server rate limits",async t=>{
  const cache=new Map();
  let locked=false;
  const navigatorProperty=Object.getOwnPropertyDescriptor(globalThis,"navigator");
  const storageProperty=Object.getOwnPropertyDescriptor(globalThis,"localStorage");
  Object.defineProperty(globalThis,"navigator",{configurable:true,value:{locks:{
    async request(name,options,work) {
      assert.equal(name,"tcg-management-marketplace-refresh");
      assert.equal(options.ifAvailable,true);
      if (locked) return work(null);
      locked=true;
      try { return await work({name}); } finally { locked=false; }
    },
  }}});
  Object.defineProperty(globalThis,"localStorage",{configurable:true,value:{
    getItem:key=>cache.get(key)??null,
    setItem:(key,value)=>cache.set(key,value),
  }});
  t.after(()=>{
    if (navigatorProperty) Object.defineProperty(globalThis,"navigator",navigatorProperty);
    else delete globalThis.navigator;
    if (storageProperty) Object.defineProperty(globalThis,"localStorage",storageProperty);
    else delete globalThis.localStorage;
  });

  const opts={allowed:true,signal:new AbortController().signal,onProgress:()=>{}};
  const started=Promise.withResolvers(), pending=Promise.withResolvers();
  let firstRequest=true;
  const fetchMock=t.mock.method(globalThis,"fetch",async ()=>{
    if (firstRequest) {
      firstRequest=false;
      started.resolve();
      return pending.promise;
    }
    return page([]);
  });
  const first=management.refreshMarketplaceInventory(testSeller,opts);
  await started.promise;
  await assert.rejects(management.refreshMarketplaceInventory(testSeller,opts),/another tab/);
  assert.equal(fetchMock.mock.callCount(),1);
  pending.resolve(page([]));
  await first;
  await assert.rejects(management.refreshMarketplaceInventory(testSeller,opts),/paused for 60 more seconds/);
  assert.equal(fetchMock.mock.callCount(),2);

  cache.clear();
  fetchMock.mock.mockImplementation(async ()=>new Response(null,{status:403}));
  await assert.rejects(management.refreshMarketplaceInventory(testSeller,opts),/HTTP 403/);
  await assert.rejects(management.refreshMarketplaceInventory(testSeller,opts),/paused for 60 more seconds/);
  assert.equal(fetchMock.mock.callCount(),3);

  cache.clear();
  fetchMock.mock.mockImplementation(async ()=>new Response(null,{status:429,headers:{"Retry-After":"120"}}));
  await assert.rejects(management.refreshMarketplaceInventory(testSeller,opts),/HTTP 429/);
  await assert.rejects(management.refreshMarketplaceInventory(testSeller,opts),/paused for 120 more seconds/);
  assert.equal(fetchMock.mock.callCount(),4);
});
