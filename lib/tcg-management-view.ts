import { numericFilterValue } from "./domain";
import { isInventoryDiscrepancy, isMissingOrUnverified, type ManagementRow } from "./tcg-management";

export const managementColumns=[
  {key:"image",label:"Card Image"},{key:"name",label:"Card Name"},{key:"number",label:"Card Number"},
  {key:"set",label:"Set"},{key:"rarity",label:"Rarity"},{key:"condition",label:"Condition"},{key:"printing",label:"Printing"},{key:"language",label:"Language"},
  {key:"tcgQuantity",label:"Quantity"},{key:"listPrice",label:"My Price"},{key:"marketPrice",label:"TCGplayer Market Price"},
  {key:"priceDifference",label:"Price Difference"},{key:"pricePercent",label:"Price Difference (%)"},
  {key:"sortQuantity",label:"SortSwift Quantity"},{key:"quantityDifference",label:"Quantity Discrepancy"},
  {key:"listingValue",label:"Total Listing Value"},{key:"marketValue",label:"Total Market Value"},{key:"status",label:"Inventory Status"},
  {key:"skuId",label:"SKU ID"},{key:"productId",label:"Product ID"},{key:"listingId",label:"Listing ID"},
  {key:"setCode",label:"Set Code"},{key:"shippingPrice",label:"Shipping Price"},
  {key:"sortPrice",label:"SortSwift Price"},{key:"sortPriceDifference",label:"SortSwift Price Difference"},
] as const;
export type ManagementColumn = typeof managementColumns[number]["key"];

export type ManagementFilters = {
  search: string;
  set: string;
  condition: string;
  language: string;
  printing: string;
  minimum: string;
  maximum: string;
  pricePosition: "" | "above" | "below";
  comparison: "" | "discrepancies" | "missing-tcg" | "missing-sort" | "price-discrepancies" | "unverified";
};
export const emptyManagementFilters: ManagementFilters={
  search:"",set:"",condition:"",language:"",printing:"",minimum:"",maximum:"",pricePosition:"",comparison:"",
};
export type ManagementView = {
  filters: ManagementFilters;
  sort: ManagementColumn;
  descending: boolean;
  columns: ManagementColumn[];
  pageSize: number;
  columnVersion?: number;
};
const optionalColumns=new Set<ManagementColumn>(["listingId","setCode","shippingPrice","sortPrice","sortPriceDifference"]);
export const defaultManagementView: ManagementView={
  filters:emptyManagementFilters,sort:"name",descending:false,
  columns:managementColumns.map(column=>column.key).filter(key=>!optionalColumns.has(key)),pageSize:50,columnVersion:1,
};

export function restoreManagementView(view: ManagementView) {
  if (view.columnVersion===defaultManagementView.columnVersion) return view;
  return {...view,columnVersion:defaultManagementView.columnVersion,
    columns:[...new Set<ManagementColumn>([...view.columns,"rarity","listingValue","marketValue"])]};
}

const collator=new Intl.Collator(undefined,{numeric:true,sensitivity:"base"});
export const managementFacets=["set","condition","language","printing"] as const;
export function managementFilterValues(rows: ManagementRow[]) {
  return managementFacets.map(field=>[...new Set(rows.map(row=>row[field]).filter(Boolean))].sort(collator.compare));
}

export function managementSections(rows: ManagementRow[]) {
  const sections={discrepancies:[] as ManagementRow[],verified:[] as ManagementRow[]};
  for (const row of rows) (isMissingOrUnverified(row.status)?sections.discrepancies:sections.verified).push(row);
  return sections;
}

export function filterManagementRows(rows: ManagementRow[], view: ManagementView) {
  const {filters,sort,descending}=view;
  const query=filters.search.trim().toLowerCase();
  const lower=numericFilterValue(filters.minimum), upper=numericFilterValue(filters.maximum);
  const minimum=lower===null?null:Math.round(lower*100);
  const maximum=upper===null?null:Math.round(upper*100);
  const next=rows.filter(row=>{
    if (query && !row.searchText.includes(query)) return false;
    if (managementFacets.some(field=>filters[field] && filters[field]!==row[field])) return false;
    if (minimum!==null && (row.listPrice===null || row.listPrice<minimum)) return false;
    if (maximum!==null && (row.listPrice===null || row.listPrice>maximum)) return false;
    if (filters.pricePosition==="above" && (row.priceDifference??0)<=0) return false;
    if (filters.pricePosition==="below" && (row.priceDifference??0)>=0) return false;
    if (filters.comparison==="missing-tcg") return row.status==="Missing from TCGplayer";
    if (filters.comparison==="missing-sort") return row.status==="Missing from SortSwift";
    if (filters.comparison==="price-discrepancies") return Boolean(row.sortPriceDifference);
    if (filters.comparison==="unverified") return row.status==="Unable to Verify" || row.status==="Unmatched Product";
    if (filters.comparison==="discrepancies") return isInventoryDiscrepancy(row.status);
    return true;
  });
  return next.sort((a,b)=>{
    const left=a[sort],right=b[sort];
    if (left===null || right===null) return Number(left===null)-Number(right===null);
    const byValue=typeof left==="number" && typeof right==="number"?left-right:collator.compare(String(left),String(right));
    return (descending?-byValue:byValue)||collator.compare(a.name,b.name)||collator.compare(a.key,b.key);
  });
}
