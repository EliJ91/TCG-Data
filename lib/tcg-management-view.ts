import { isInventoryDiscrepancy, isMissingOrUnverified, type ManagementRow } from "./tcg-management";

export const managementColumns=[
  {key:"image",label:"Card Image"},{key:"name",label:"Card Name"},{key:"number",label:"Card Number"},
  {key:"set",label:"Set"},{key:"rarity",label:"Rarity"},{key:"condition",label:"Condition"},{key:"printing",label:"Printing"},{key:"language",label:"Language"},
  {key:"tcgQuantity",label:"Quantity"},
  {key:"sortQuantity",label:"SortSwift Quantity"},{key:"quantityDifference",label:"Quantity Discrepancy"},
  {key:"status",label:"Inventory Status"},
  {key:"skuId",label:"SKU ID"},{key:"productId",label:"Product ID"},{key:"listingId",label:"Listing ID"},
  {key:"setCode",label:"Set Code"},
] as const;
export type ManagementColumn = typeof managementColumns[number]["key"];
const inventoryStatuses=["","discrepancies","quantity-mismatch","missing-tcg","missing-sort","unverified"] as const;

export type ManagementFilters = {
  search: string;
  set: string;
  condition: string;
  language: string;
  printing: string;
  comparison: typeof inventoryStatuses[number];
};
export const emptyManagementFilters: ManagementFilters={
  search:"",set:"",condition:"",language:"",printing:"",comparison:"",
};
export type ManagementView = {
  filters: ManagementFilters;
  sort: ManagementColumn;
  descending: boolean;
  columns: ManagementColumn[];
  pageSize: number;
  columnVersion?: number;
};
const optionalColumns=new Set<ManagementColumn>(["listingId","setCode"]);
export const defaultManagementView: ManagementView={
  filters:emptyManagementFilters,sort:"name",descending:false,
  columns:managementColumns.map(column=>column.key).filter(key=>!optionalColumns.has(key)),pageSize:50,columnVersion:1,
};

type StoredManagementView = Omit<ManagementView,"columns"|"filters"|"sort"> & {
  columns: string[];
  filters: Omit<ManagementFilters,"comparison"> & {comparison: string};
  sort: string;
};
const columnKeys=new Set<string>(managementColumns.map(column=>column.key));
const isColumn=(key: string): key is ManagementColumn=>columnKeys.has(key);

export function restoreManagementView(view: StoredManagementView): ManagementView {
  const savedColumns=view.columnVersion===defaultManagementView.columnVersion?view.columns:[...view.columns,"rarity"];
  const columns=[...new Set(savedColumns.filter(isColumn))];
  const {search,set,condition,language,printing,comparison}=view.filters;
  const validSort=isColumn(view.sort)?view.sort:null;
  return {
    filters:{search,set,condition,language,printing,comparison:inventoryStatuses.find(status=>status===comparison)??""},
    columns:columns.length?columns:defaultManagementView.columns,
    sort:validSort??defaultManagementView.sort,
    descending:validSort!==null && view.descending,
    pageSize:view.pageSize,
    columnVersion:defaultManagementView.columnVersion,
  };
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
  const next=rows.filter(row=>{
    if (query && !row.searchText.includes(query)) return false;
    if (managementFacets.some(field=>filters[field] && filters[field]!==row[field])) return false;
    if (filters.comparison==="quantity-mismatch") return row.status==="Quantity Mismatch";
    if (filters.comparison==="missing-tcg") return row.status==="Missing from TCGplayer";
    if (filters.comparison==="missing-sort") return row.status==="Missing from SortSwift";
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
