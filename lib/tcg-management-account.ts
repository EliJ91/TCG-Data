import { apiFetch } from "./client-api";
import { runImportWorker } from "./import-client";
import type { ManagementCard, ManagementInventory, ParsedManagementInventory } from "./tcg-management";
import { maxSortSwiftCsvBytes, maxSortSwiftCsvPayload, type SortSwiftCsvDownload, type SortSwiftCsvVersion } from "./sortswift-csv";

const csvPath="/api/management/sortswift";
const storefrontPath="/api/management/storefront";
const base64Chunk=24*1024;
type WriteOptions={signal?: AbortSignal;keepExisting?: boolean};

async function responseError(response: Response) {
  const body=await response.json().catch(()=>null) as {error?: string}|null;
  return Error(body?.error||"Your account data could not be synced.");
}

async function uploadFile(path: string, file: Blob, {filename,complete}: ManagementInventory,
  revision: string | null, {signal,keepExisting=false}: WriteOptions={}) {
  if (file.size>maxSortSwiftCsvBytes) throw Error("This file exceeds the 32 MiB sync limit.");
  const compressed=await new Response(file.stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer();
  if (Math.ceil(compressed.byteLength/3)*4>maxSortSwiftCsvPayload) {
    throw Error("The compressed file is too large to sync.");
  }
  const bytes=new Uint8Array(compressed);
  let payload="";
  for (let start=0;start<bytes.length;start+=base64Chunk) {
    payload+=btoa(String.fromCharCode(...bytes.subarray(start,start+base64Chunk)));
  }
  const response=await apiFetch(path,{method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({filename,complete,revision,payload}),
    signal:signal?AbortSignal.any([signal,AbortSignal.timeout(25_000)]):AbortSignal.timeout(25_000)});
  if (keepExisting && response.status===409) return null;
  if (!response.ok) throw await responseError(response);
  return await response.json() as SortSwiftCsvVersion;
}

async function downloadFile(path: string, signal: AbortSignal) {
  const response=await apiFetch(path,{signal:AbortSignal.any([signal,AbortSignal.timeout(25_000)])});
  if (response.status===204) return null;
  if (!response.ok) throw await responseError(response);
  const saved=await response.json() as SortSwiftCsvDownload;
  const zipped=Uint8Array.from(atob(saved.payload),value=>value.charCodeAt(0));
  let size=0;
  const file=await new Response(new Blob([zipped]).stream().pipeThrough(new DecompressionStream("gzip"))
    .pipeThrough(new TransformStream<Uint8Array,Uint8Array>({
      transform(chunk,controller) {
        size+=chunk.byteLength;
        if (size>maxSortSwiftCsvBytes) throw Error("The saved file exceeds the file size limit.");
        controller.enqueue(chunk);
      },
    }))).blob();
  signal.throwIfAborted();
  return {file,filename:saved.filename,importedAt:saved.importedAt,complete:saved.complete,revision:saved.revision};
}

export async function uploadSortSwiftCsv(inventory: ManagementInventory, revision: string | null, options?: WriteOptions) {
  if (!inventory.file) throw Error("Choose a SortSwift CSV to sync.");
  const saved=await uploadFile(csvPath,inventory.file,inventory,revision,options);
  return saved?{...inventory,importedAt:saved.importedAt,csvRevision:saved.revision}:null;
}

async function downloadSortSwiftCsv(signal: AbortSignal) {
  const saved=await downloadFile(csvPath,signal);
  if (!saved) return null;
  const {file,filename,importedAt,complete,revision}=saved;
  const parsed=await runImportWorker<ParsedManagementInventory>(await file.text(),"management-sortswift");
  return {...parsed,filename,importedAt,complete,csvRevision:revision};
}

export async function restoreSortSwiftCsv(local: ManagementInventory | null, signal: AbortSignal) {
  const saved=await downloadSortSwiftCsv(signal);
  if (saved || !local?.file) return saved;
  // An older browser copy may create the shared file once. A competing upload wins.
  const migrated=await uploadSortSwiftCsv(local,null,{signal,keepExisting:true});
  return migrated??await downloadSortSwiftCsv(signal);
}

function inventoryCard({key,skuId,productId,name,number,set,setCode,rarity,condition,printing,language,image,quantity,listingId,conflict}: ManagementCard): ManagementCard {
  return {key,skuId,productId,name,number,set,setCode,rarity,condition,printing,language,image,quantity,listingId,conflict};
}

function storefrontSnapshot({cards,identity,seller,marketplaceSellerKey,repeatedProducts,duplicates,conflicts,invalidQuantities,filename,importedAt,complete}: ManagementInventory): ManagementInventory {
  return {
    cards:cards.map(inventoryCard),identity,seller,marketplaceSellerKey,duplicates,conflicts,invalidQuantities,filename,importedAt,complete,
    repeatedProducts:repeatedProducts?.map(({productId,variants})=>({productId,variants:variants.map(inventoryCard)})),
  };
}

export async function uploadStorefrontSnapshot(inventory: ManagementInventory, revision: string | null, options?: WriteOptions) {
  const snapshot=storefrontSnapshot(inventory);
  const saved=await uploadFile(storefrontPath,new Blob([JSON.stringify(snapshot)]),snapshot,revision,options);
  return saved?{...snapshot,storefrontRevision:saved.revision}:null;
}

async function downloadStorefrontSnapshot(signal: AbortSignal) {
  const saved=await downloadFile(storefrontPath,signal);
  if (!saved) return null;
  const parsed=JSON.parse(await saved.file.text()) as ManagementInventory|null;
  if (!parsed || !Array.isArray(parsed.cards) || !Number.isFinite(parsed.importedAt) || !parsed.identity) {
    throw Error("The saved TCGplayer inventory is invalid.");
  }
  return {...storefrontSnapshot(parsed),filename:saved.filename,complete:saved.complete,storefrontRevision:saved.revision};
}

export async function restoreStorefrontSnapshot(local: ManagementInventory|null, signal: AbortSignal) {
  const saved=await downloadStorefrontSnapshot(signal);
  if (saved || !local) return saved;
  const migrated=await uploadStorefrontSnapshot(local,null,{signal,keepExisting:true});
  return migrated??await downloadStorefrontSnapshot(signal);
}
