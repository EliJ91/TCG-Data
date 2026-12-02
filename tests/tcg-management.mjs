import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const repo=fileURLToPath(new URL("../",import.meta.url));
const bundle=await build({
  stdin:{contents:'export * from "./lib/tcg-management"; export * from "./lib/tcg-management-view";',resolveDir:repo,loader:"ts"},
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
    listings:4,tcgQuantity:8,sortQuantity:0,listedValue:1310,marketValue:1200,difference:-120,
    above:2,below:4,discrepancies:0,missingTcg:0,missingSort:0,unverified:4,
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
