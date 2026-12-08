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
function compare(seller,owned,sellerMatches=true) {
  return management.compareManagement(seller,owned,sellerMatches);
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
  assert.equal(management.managementIdList(compare(null,owned),"productId").text,"567467, 567404");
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
    assert.deepEqual([card.name,card.productId,card.skuId,card.number,card.set,card.condition,card.printing,card.language,card.quantity],
      ["Test Card","501","121","123","Test Set","NM","Holofoil","English",0]);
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
  assert.equal(compare(empty,owned,false)[0].status,"Unable to Verify");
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
  assert.match(compare(listed,owned,false)[0].comparisonNote,/different seller/);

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

test("both sections export one ID per row and use only imported SortSwift SKUs",()=>{
  const listed=snapshot(listingHeader+
    "\n121,501,Matched,Set,1,NM,Normal,EN,4,1,2,"+
    "\n122,502,Storefront only,Set,2,NM,Normal,EN,4,1,2,"+
    "\n125,505,Matched by variant,Set,5,NM,Normal,EN,4,1,2,"+
    "\n124,504,Unverified,Set,4,NM,Normal,EN,4,1,2,"+
    "\n126,506,Different quantity,Set,6,NM,Normal,EN,4,1,2,","seller");
  const owned=snapshot(nativeFormat+
    "\n501,121,Matched,Set,1,NM,Normal,EN,4,,"+
    "\n503,123,CSV only,Set,3,NM,Normal,EN,4,,"+
    "\n505,,Matched by variant,Set,5,NM,Normal,EN,4,,"+
    "\n504,124,Unverified,Set,4,NM,Reverse Holofoil,EN,4,,"+
    "\n506,126,Different quantity,Set,6,NM,Normal,EN,5,,","sortswift");
  const rows=compare(listed,owned);
  const {discrepancies,verified}=management.managementSections(rows);
  const idList=management.managementIdList;
  assert.deepEqual(idList(discrepancies,"productId"),{text:"504, 506, 502, 503",count:4,withoutId:0,withOtherId:0});
  assert.deepEqual(idList(discrepancies,"sortSwiftSkuId"),{text:"124, 126, 123",count:3,withoutId:1,withOtherId:1});
  assert.deepEqual(idList(verified,"productId"),{text:"501, 505",count:2,withoutId:0,withOtherId:0});
  assert.deepEqual(idList(verified,"sortSwiftSkuId"),{text:"121",count:1,withoutId:1,withOtherId:1});
  assert.deepEqual(idList([discrepancies[0],discrepancies[0]],"productId"),{text:"504, 504",count:2,withoutId:0,withOtherId:0});
  assert.deepEqual(idList([],"productId"),{text:"",count:0,withoutId:0,withOtherId:0});
});

test("ignores CSV prices when deduplicating inventory rows and comparing quantities",()=>{
  const seller=snapshot(listingHeader+"\n"+
    "121,501,Test Card,Test Set,001,NM,Reverse Holofoil,EN,4,1.50,2.00,https://example.test/card.jpg\n"+
    "121,501,Test Card,Test Set,001,NM,Reverse Holofoil,EN,4,5.00,6.00,https://example.test/card.jpg\n"+
    "122,502,Other Card,Other Set,002,NM,Normal,EN,2,2.40,2.00,\n"+
    "123,503,Third Card,Other Set,003,NM,Normal,EN,1,2.30,,\n"+
    "124,504,Fourth Card,Other Set,004,NM,Normal,EN,1,0,0,","seller");
  const owned=snapshot(sortFormat+"\n121,4,123.45\n121,4,543.21","sortswift");
  for (const source of [seller,owned]) {
    assert.equal(source.duplicates,1);
    assert.equal(source.conflicts,0);
    assert(source.cards.every(card=>Object.keys(card).every(key=>!/price/i.test(key))));
  }
  assert.equal(bySku(compare(seller,owned),"121").status,"Matched");
  const rows=compare(seller,null);
  assert.equal(bySku(rows,"121").image,"https://example.test/card.jpg");
  assert.deepEqual(management.managementTotals(rows),{
    products:4,listings:4,tcgQuantity:8,sortQuantity:0,quantityMismatches:0,missingTcg:0,missingSort:0,unverified:4,
  });
  const view=management.defaultManagementView;
  const filtered=patch=>management.filterManagementRows(rows,{...view,filters:{...view.filters,...patch}}).map(row=>row.skuId);
  assert.deepEqual(filtered({search:"501",printing:"Reverse Holofoil",condition:"NM",set:"Test Set",language:"English"}),["121"]);
  assert.deepEqual(filtered({search:"2.30"}),[]);
  assert.deepEqual(filtered({comparison:"missing-tcg"}),[]);
  assert.deepEqual(management.filterManagementRows(rows,{...view,sort:"tcgQuantity",descending:true}).map(row=>row.skuId),["121","122","124","123"]);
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
  assert.equal(totals.quantityMismatches,size);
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
  first[0].listings=[normal,{...normal,sellerPrice:9.5},storefrontListing(110,{printing:"Reverse Holofoil",sellerPrice:2.5,quantity:1})];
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
      assert.equal(body.sort,"product-id");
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
  assert.equal(inventory.cards[1].printing,"Reverse Holofoil");
  assert.equal(inventory.cards.at(-1).language,"Japanese");
  assert.equal(management.sellerSnapshotMatches({...testSeller,name:"Renamed"},inventory),true);
  assert.equal(management.sellerSnapshotMatches({...testSeller,marketplaceKey:"other"},inventory),false);
});

test("excludes repeated Product IDs from both sides and still compares the unaffected inventory",async()=>{
  const first=Array.from({length:50},(_,index)=>storefrontProduct(index+1,{customAttributes:{number:String(index+1)}}));
  const repeated=storefrontProduct(1,{customAttributes:{number:"1"},listings:[storefrontListing(1,{quantity:5}),
    storefrontListing(71,{printing:"Reverse Holofoil"})]});
  const seller=await refresh([page(first,52),page([repeated,storefrontProduct(51)],52),page([storefrontProduct(52)])]);
  assert.equal(seller.complete,false);
  assert.equal(seller.cards.length,51);
  assert.equal(seller.cards.some(card=>card.productId==="1"),false);
  assert.deepEqual(seller.repeatedProducts.map(product=>product.productId),["1"]);
  assert.deepEqual(seller.repeatedProducts[0].variants.map(card=>card.skuId),["10001","10001","10071"]);

  const owned=snapshot([
    "SKU ID,Product ID,Name,Set,Card Number,Condition,Printing,Language,Quantity",
    ",1,Repeated Product,Test Set,1,NM,Normal,EN,1",
    "10071,,Repeated SKU,,,,,,1",
    ",,Repeated metadata,Test Set,1,NM,Reverse Holofoil,EN,1",
    "10002,2,Matched,Test Set,2,NM,Normal,EN,2",
    "10003,3,Different quantity,Test Set,3,NM,Normal,EN,4",
    "10999,999,Unseen product,Test Set,999,NM,Normal,EN,1",
  ].join("\n"),"sortswift");
  const rows=compare(seller,owned);
  assert.equal(rows.some(row=>row.productId==="1" || row.name.startsWith("Repeated")),false);
  assert.equal(rows.find(row=>row.productId==="2").status,"Matched");
  assert.equal(rows.find(row=>row.productId==="3").status,"Quantity Mismatch");
  assert.equal(rows.find(row=>row.productId==="52").status,"Missing from SortSwift");
  const unseen=rows.find(row=>row.productId==="999");
  assert.equal(unseen.status,"Unable to Verify");
  assert.match(unseen.comparisonNote,/TCGplayer repeated products/);
});

test("ignores storefront prices and preserves the comparison for saved snapshots with old price fields",async()=>{
  const seller=await refresh([
    page([storefrontProduct(1,{listings:[storefrontListing(1),storefrontListing(101,{printing:"Reverse Holofoil",quantity:1,sellerPrice:3})]})]),
    page([storefrontProduct(2,{setName:"Japan Set",setCode:"JS",marketPrice:0,listings:[storefrontListing(2,{language:"JP"})]})]),
  ]);
  const columns="SKU ID,Product ID,Name,Set,Card Number,Condition,Printing,Language,Quantity,Your Price";
  const owned=snapshot(columns+"\n10001,1,Test Card 1,Test Set,001/120,NM,Normal,English,4,1.25\n"+
    ",,Test Card 1,TS,1/120,NM,Reverse Holo,EN,1,3\n"+
    ",,Different variant,Japan Set,001/120,NM,Normal,English,2,1.5","sortswift");
  assert(seller.cards.every(card=>Object.keys(card).every(key=>!/price/i.test(key))));
  const legacy={...seller,cards:seller.cards.map(card=>({...card,listPrice:250,marketPrice:150,productMarketPrice:200}))};
  const rows=compare(legacy,owned);
  assert.deepEqual(rows,compare(seller,owned));
  assert(rows.every(row=>Object.keys(row).every(key=>!/price|value/i.test(key))));
  const first=rows.find(row=>row.listingId==="listing-1"), reverse=rows.find(row=>row.listingId==="listing-101");
  const japanese=rows.find(row=>row.listingId==="listing-2");
  assert.equal(first.status,"Quantity Mismatch");
  assert.equal(first.quantityDifference,2);
  assert.equal(reverse.status,"Matched");
  assert.equal(reverse.rarity,"Rare");
  assert.equal(japanese.status,"Missing from SortSwift");
  assert.equal(rows.find(row=>row.name==="Different variant").status,"Missing from TCGplayer");
  assert.deepEqual(management.managementTotals(rows),{
    products:2,listings:3,tcgQuantity:5,sortQuantity:7,quantityMismatches:1,missingTcg:1,missingSort:1,unverified:0,
  });
  const ambiguous=snapshot(columns+"\n,,A,TS,001/120,NM,Normal,EN,7,1\n,,B,Test Set,001/120,NM,Normal,EN,1,2","sortswift");
  const ambiguousRows=compare(seller,ambiguous);
  assert.equal(ambiguousRows.find(row=>row.listingId==="listing-1").status,"Unable to Verify");
  assert(ambiguousRows.filter(row=>row.name==="A"||row.name==="B").every(row=>row.status==="Unable to Verify"));
});

test("restores saved inventory filters, column order and page size after removing prices",()=>{
  const defaults=management.defaultManagementView;
  const oldView={...defaults,columns:["productId","listPrice","name","marketValue"],sort:"marketPrice",descending:true,pageSize:25,
    filters:{...defaults.filters,search:"Kofu",printing:"Holofoil",language:"Japanese",
      minimum:"2.00",maximum:"4.00",pricePosition:"above",comparison:"price-discrepancies"}};
  const restored=management.restoreManagementView(oldView);
  assert.deepEqual(restored,{...defaults,columns:["productId","name"],pageSize:25,
    filters:{...defaults.filters,search:"Kofu",printing:"Holofoil",language:"Japanese"}});
  assert.deepEqual(management.restoreManagementView({...oldView,columns:["marketPrice"]}).columns,defaults.columns);
  assert.deepEqual(management.restoreManagementView({...oldView,columnVersion:undefined}).columns,["productId","name","rarity"]);
  const inventoryView={...restored,sort:"tcgQuantity",descending:true,filters:{...restored.filters,comparison:"missing-sort"}};
  assert.deepEqual(management.restoreManagementView(inventoryView),inventoryView);
});

test("language filters hide Japanese discrepancies from the table while retaining the full count",()=>{
  const listed=snapshot(listingHeader+"\n121,501,English card,Set,1,NM,Normal,EN,2,1,2,"+
    "\n122,502,Japanese card,Set,2,NM,Normal,JP,1,1,2,","seller");
  const owned=snapshot(nativeFormat+"\n501,121,English card,Set,1,NM,Normal,EN,2,,","sortswift");
  const rows=compare(listed,owned);
  const view=management.defaultManagementView;
  const english=management.filterManagementRows(rows,{...view,filters:{...view.filters,language:"English"}});
  assert.equal(management.managementTotals(rows).missingSort,1);
  assert.equal(management.managementSections(rows).discrepancies.length,1);
  assert.equal(management.managementSections(english).discrepancies.length,0);
  assert.equal(management.managementSections(english).verified.length,1);
});

test("quantity mismatches count separately and appear under discrepancies",()=>{
  const seller=snapshot("TCGplayer Id,Total Quantity\n121,2\n122,2\n123,2","seller");
  const owned=snapshot(sortFormat+"\n121,3,\n122,3,\n123,2,","sortswift");
  const rows=compare(seller,owned);
  const view=management.defaultManagementView;
  const totals=management.managementTotals(rows);
  const {verified,discrepancies}=management.managementSections(rows);
  assert.equal(totals.quantityMismatches,2);
  assert.equal(totals.missingSort,0);
  assert.equal(totals.missingTcg,0);
  assert.equal(verified.length,1);
  assert.equal(discrepancies.length,2);
  assert.deepEqual(management.filterManagementRows(rows,{...view,filters:{...view.filters,comparison:"missing-sort"}}),[]);
  const filtered={...view,filters:{...view.filters,comparison:"quantity-mismatch"}};
  assert.deepEqual(management.restoreManagementView(filtered),filtered);
  assert.deepEqual(management.managementSections(management.filterManagementRows(rows,filtered)).discrepancies.map(row=>row.skuId),["121","122"]);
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
  await assert.rejects(refresh([page([storefrontProduct(100),storefrontProduct(99)])]),/out of Product ID order/);
  const higher=Array.from({length:50},(_,index)=>storefrontProduct(100+index));
  await assert.rejects(refresh([page(higher,51),page([storefrontProduct(99)],51)]),/out of Product ID order/);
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
