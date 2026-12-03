"use client";

import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { Columns3, Copy, RefreshCw, Settings2, Upload } from "lucide-react";
import { inventoryCacheScope } from "../lib/client-api";
import { runImportWorker } from "../lib/import-client";
import {
  checkSellerIdentity, compareManagement, configuredMarketplaceSellerKey, isMissingOrUnverified, managementTotals, marketplaceSellerKey,
  missingOrUnverifiedInventoryIds, sellerConfig, sellerSnapshotMatches,
  type ManagementInventory, type ManagementRow, type ParsedManagementInventory, type Seller,
} from "../lib/tcg-management";
import {
  emptyManagementWorkspace, readManagementWorkspace, saveManagementPreference,
  removeLegacyManagementCopies,
  type ManagementWorkspace,
} from "../lib/tcg-management-cache";
import {
  defaultManagementView, emptyManagementFilters, filterManagementRows, managementColumns, managementFacets, managementFilterValues,
  type ManagementColumn, type ManagementFilters, type ManagementView,
} from "../lib/tcg-management-view";
import { refreshMarketplaceInventory } from "../lib/tcg-marketplace";
import { marketplaceAuthorizedSellerKey } from "../lib/tcg-marketplace-page";
import { refreshStorefrontPrices } from "../lib/tcgcsv-management";
import { restoreSortSwiftCsv, restoreStorefrontSnapshot, uploadSortSwiftCsv, uploadStorefrontSnapshot } from "../lib/tcg-management-account";
import { maxSortSwiftCsvBytes } from "../lib/sortswift-csv";
import CardImagePreview, { type CardImage } from "./CardImagePreview";
import { useSavedCardData } from "./CardSalesDialog";
import { tcgPlayerCardUrl, tcgPlayerListingUrl } from "../lib/tcgplayer-card-link";
import { useCellContextMenu } from "./CellContextMenu";
import ColumnDialog from "./ColumnDialog";
import InventoryCell from "./InventoryCell";
import ManagementImportDialog, { type ImportProgress, type ManagementFiles } from "./ManagementImportDialog";
import Modal from "./Modal";
import WorkspaceNav from "./WorkspaceNav";
import { AppBrand } from "./AppBrand";

const emptyPrices={};
const pageSizes=[25,50,100];
const cardSections=[
  {key:"discrepancies",title:"Discrepancies",empty:"No missing or unverified cards."},
  {key:"verified",title:"Verified cards",empty:"No verified cards."},
] as const;
const firstPages={discrepancies:1,verified:1};
const filterLabels={set:"Set",condition:"Condition",language:"Language",printing:"Printing"};
const priceColumns=new Set<ManagementColumn>(["listPrice","marketPrice","priceDifference","pricePercent","listingValue",
  "marketValue","shippingPrice","sortPrice","sortPriceDifference"]);
const percent=new Intl.NumberFormat(undefined,{style:"percent",maximumFractionDigits:1});
const number=new Intl.NumberFormat(undefined);
const summaryCurrency=new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"});
const dateFormat=new Intl.DateTimeFormat(undefined,{dateStyle:"medium",timeStyle:"short"});
const imageColumn={key:"csv:Image",label:"Image",kind:"text"} as const;
const toMoney=(cents: number | null)=>cents===null?"—":(cents/100).toFixed(2);
const toSummaryMoney=(cents: number | null)=>cents===null?"—":summaryCurrency.format(cents/100);
const date=(time: number | null)=>time===null?"—":dateFormat.format(time);
const message=(problem: unknown)=>problem instanceof Error?problem.message:String(problem);
const formatCount=(count: number|null)=>count===null?"—":number.format(count);

function PriceCell({row,column}: {row: ManagementRow; column: "listPrice"|"marketPrice"|"priceDifference"|"pricePercent"}) {
  const value=row[column];
  if (column==="marketPrice") return value===null
    ? <span className="muted" title="Market price unavailable">—</span>
    : <>{toMoney(value)}</>;
  const difference=column==="priceDifference"||column==="pricePercent";
  const color=value===null?"muted":difference && value>0?"management-positive":difference && value<0?"danger-text":undefined;
  const display=column==="pricePercent"?(value===null?"—":percent.format(value/100)):toMoney(value);
  return <span className={color}>{display}</span>;
}

function ManagementCell({row,column}: {row: ManagementRow; column: ManagementColumn}) {
  if (column==="image") return <InventoryCell value={row.image||null} column={imageColumn} cardName={row.name||"Card"}/>;
  if (column==="name") return <button type="button" className="cell-card-name" aria-haspopup="menu">{row.name||"—"}</button>;
  if (column==="marketPrice" || column==="listPrice" || column==="priceDifference" || column==="pricePercent")
    return <PriceCell row={row} column={column}/>;
  if (column==="listingValue" || column==="marketValue" || column==="shippingPrice" || column==="sortPrice" || column==="sortPriceDifference")
    return toMoney(row[column]);
  if (column==="status") return <>
    <span className={"management-status "+(row.status==="Matched"?"management-positive":row.status.startsWith("Missing")||row.status==="Quantity Mismatch"?"management-discrepancy":"muted")}>{row.status}</span>
    {row.comparisonNote && <span className="management-status-note small muted">{row.comparisonNote}</span>}
  </>;
  const value=row[column];
  return typeof value==="number"?formatCount(value):value||"—";
}

function SellerSettings({seller,error,onSave,onClose}: {
  seller: Seller; error: string; onSave: (name: string, reference: string, key: string)=>Promise<void>; onClose: ()=>void;
}) {
  const [name,setName]=useState(seller.name);
  const [reference,setReference]=useState(seller.url||seller.id);
  const [key,setKey]=useState(()=>configuredMarketplaceSellerKey(seller));
  const [saving,setSaving]=useState(false);
  return <Modal title="TCG Management settings" error={error} onClose={()=>{if(!saving)onClose();}}>
    <form onSubmit={event=>{
      event.preventDefault();
      setSaving(true);
      void onSave(name,reference,key).finally(()=>setSaving(false));
    }}>
      <div className="modal-body management-form">
        <label>Storefront name<input value={name} maxLength={100} required onChange={event=>setName(event.target.value)}/></label>
        <label>TCGplayer storefront URL or seller ID
          <input value={reference} maxLength={2048} onChange={event=>setReference(event.target.value)}/>
        </label>
        <label>TCGplayer Seller Key<input value={key} maxLength={80} autoComplete="off"
          onChange={event=>setKey(event.target.value)}/></label>
        <a className="text-button" href={seller.url||"https://www.tcgplayer.com/sellers"} target="_blank" rel="noreferrer">
          {seller.url?"Open configured storefront":"Find a seller on TCGplayer"}
        </a>
      </div>
      <div className="modal-footer">
        <button type="button" className="button" disabled={saving} onClick={onClose}>Cancel</button>
        <button type="submit" className="button primary" disabled={saving || !name.trim()}>Save settings</button>
      </div>
    </form>
  </Modal>;
}

function DiscrepancyIdsDialog({rows,onClose}: {rows: ManagementRow[]; onClose: ()=>void}) {
  const [idField,setIdField]=useState<"productId"|"skuId">("productId");
  const [copyStatus,setCopyStatus]=useState("");
  const output=useRef<HTMLTextAreaElement>(null);
  const {text,count,missing,unverified,withoutId,withOtherId}=useMemo(()=>missingOrUnverifiedInventoryIds(rows,idField),[rows,idField]);
  const idLabel=idField==="productId"?"Product ID":"SKU ID";
  const otherIdLabel=idField==="productId"?"SKU ID":"Product ID";

  async function copyIds() {
    try {
      await navigator.clipboard.writeText(text);
      setCopyStatus("IDs copied.");
    } catch {
      output.current?.focus();
      output.current?.select();
      setCopyStatus("Clipboard access failed. Copy the selected IDs manually.");
    }
  }

  return <Modal title="Missing and unverified IDs" onClose={onClose}>
    <div className="modal-body management-form">
      <p className="muted">{formatCount(missing)} missing · {formatCount(unverified)} unverified across the full comparison</p>
      <label>ID type
        <select value={idField} onChange={event=>{
          setIdField(event.target.value==="skuId"?"skuId":"productId");
          setCopyStatus("");
        }}>
          <option value="productId">TCGplayer Product ID</option>
          <option value="skuId">TCGplayer SKU ID</option>
        </select>
      </label>
      {count>0 && <label>{idLabel}s for {formatCount(count)} of {formatCount(count+withoutId)} rows
        <textarea ref={output} aria-label={idLabel+" list"} readOnly rows={5} value={text}/>
      </label>}
      {!count && !withoutId && <p>No missing or unverified cards.</p>}
      {withoutId>0 && <p className="muted">
        {formatCount(withoutId)} {withoutId===1?"row has":"rows have"} no {idLabel}.
        {withOtherId>0 && ` Switch to ${otherIdLabel} to get IDs for ${formatCount(withOtherId)} of those rows.`}
      </p>}
      {copyStatus && <p role="status">{copyStatus}</p>}
    </div>
    <div className="modal-footer">
      <button type="button" className="button" onClick={onClose}>Close</button>
      <button type="button" className="button primary" disabled={!text} onClick={()=>void copyIds()}><Copy size={16}/> Copy IDs</button>
    </div>
  </Modal>;
}

export default function TCGManagement({onSignOut,legacyScope,marketplaceRefreshAllowed=false}: {
  onSignOut?:()=>void;legacyScope?:string;marketplaceRefreshAllowed?:boolean;
}) {
  const {showCellMenu,showRowMenu,showHeaderMenu,cellMenu}=useCellContextMenu();
  const {openCardData,cardDataDialog}=useSavedCardData();
  const [workspace,setWorkspace]=useState<ManagementWorkspace>(emptyManagementWorkspace);
  const [loaded,setLoaded]=useState(false);
  const [pages,setPages]=useState(firstPages);
  const [dialog,setDialog]=useState<"owned"|"settings"|"columns"|"discrepancyIds"|null>(null);
  const [image,setImage]=useState<CardImage|null>(null);
  const [progress,setProgress]=useState<ImportProgress|null>(null);
  const [error,setError]=useState("");
  const [dialogError,setDialogError]=useState("");
  const [status,setStatus]=useState("");
  const [storageError,setStorageError]=useState("");
  const [syncWarning,setSyncWarning]=useState("");
  const writing=useRef(false);
  const refreshController=useRef<AbortController|null>(null);
  const viewWriter=useRef<Promise<unknown>>(Promise.resolve());
  const scope=useCallback(()=>legacyScope??inventoryCacheScope(),[legacyScope]);

  useEffect(()=>{
    const key=scope();
    const controller=new AbortController();
    const {signal}=controller;
    const restore=async ()=>{
      if (!key) throw Error("Sign in to open your TCG Management workspace.");
      const warnings: string[]=[];
      const saved=await readManagementWorkspace(key).catch(()=>{
        warnings.push("This browser could not load your local preferences.");
        return emptyManagementWorkspace;
      });
      signal.throwIfAborted();
      const [inventory,csv]=await Promise.allSettled([
        restoreStorefrontSnapshot(saved.listed,signal),restoreSortSwiftCsv(saved.owned,signal),
      ]);
      signal.throwIfAborted();
      const next={...saved,issues:{...saved.issues}};
      const migrated: ("listed"|"owned")[]=[];
      if (inventory.status==="fulfilled") {
        next.listed=inventory.value??saved.listed;
        if (inventory.value) {
          delete next.issues.listed;
          if (saved.listed) migrated.push("listed");
        }
      } else {
        warnings.push("Could not load the account’s TCGplayer inventory. "+message(inventory.reason));
      }
      if (csv.status==="fulfilled") {
        next.owned=csv.value??saved.owned;
        if (csv.value) {
          delete next.issues.owned;
          if (saved.owned) migrated.push("owned");
        }
      } else {
        warnings.push("Could not load the account’s SortSwift CSV. "+message(csv.reason));
      }
      if (migrated.length) await removeLegacyManagementCopies(key,migrated).catch(()=>{
        warnings.push("The account files loaded. This browser could not remove its older copies.");
      });
      if (signal.aborted) return;
      setWorkspace(next);
      setSyncWarning(warnings.join(" "));
    };
    void restore().catch(()=>{
      if (!signal.aborted) setStorageError(key?"This browser could not open the saved TCG Management workspace.":"Sign in to open your TCG Management workspace.");
    }).finally(()=>{
      if (!signal.aborted) setLoaded(true);
    });
    return ()=>{
      controller.abort();
      refreshController.current?.abort();
    };
  },[scope]);

  const ready=loaded && !storageError && !progress;
  const open=(target: typeof dialog)=>{
    setDialogError("");
    setError("");
    setDialog(target);
  };
  const changeView=(patch: Partial<ManagementView>, resetPage=true)=>{
    const next={...workspace.view,...patch};
    setWorkspace(current=>({...current,view:next}));
    if (resetPage) setPages(firstPages);
    const key=scope();
    if (!key) return;
    viewWriter.current=viewWriter.current.then(()=>saveManagementPreference(key,"view",next)).catch(()=>{
      setError("Could not save the table preferences in this browser.");
    });
  };
  const changeFilters=(patch: Partial<ManagementFilters>)=>changeView({filters:{...workspace.view.filters,...patch}});

  const saveSeller=async (name: string, reference: string, marketplaceKey: string)=>{
    setDialogError("");
    try {
      const key=scope();
      if (!key) throw Error("Sign in before saving seller settings.");
      const seller={...sellerConfig(name,reference),marketplaceKey:marketplaceSellerKey(marketplaceKey)};
      await saveManagementPreference(key,"seller",seller);
      setWorkspace(current=>({...current,seller}));
      setDialog(null);
    } catch (problem) { setDialogError(message(problem)); }
  };

  const refreshInventory=async ()=>{
    if (writing.current || !marketplaceRefreshAllowed) return;
    if (configuredMarketplaceSellerKey(workspace.seller)!==marketplaceAuthorizedSellerKey) {
      setError("Set your TCGplayer Seller Key to "+marketplaceAuthorizedSellerKey+" to refresh Jerni TCG inventory.");
      return;
    }
    const key=scope();
    if (!key) {setError("Sign in before refreshing inventory.");return;}
    const controller=new AbortController();
    refreshController.current=controller;
    writing.current=true;
    setError("");
    setStatus("");
    setProgress({text:"Connecting to TCGplayer…",completed:0,total:1});
    try {
      const listed=await refreshMarketplaceInventory(workspace.seller,{
        allowed:marketplaceRefreshAllowed,signal:controller.signal,onProgress:({productLine,completed,total})=>{
          const label=productLine==="pokemon-japan"?"Pokémon Japan":"Pokémon";
          setProgress({text:label+" · "+formatCount(completed)+" of "+formatCount(total)+" products",
            completed:total?completed:1,total:Math.max(total,1)});
        },
      });
      controller.signal.throwIfAborted();
      setProgress({text:"Checking TCGCSV prices for your inventory sets…",completed:0,total:1});
      const tcgcsv=await refreshStorefrontPrices(listed,workspace.listed?.tcgcsv,controller.signal);
      setProgress({text:"Saving TCGplayer inventory to your account…",completed:1,total:1});
      const saved=await uploadStorefrontSnapshot({...listed,tcgcsv},workspace.listed?.storefrontRevision??null,{signal:controller.signal});
      if (!saved) throw Error("The TCGplayer inventory could not be saved.");
      setWorkspace(current=>({...current,listed:saved,issues:{...current.issues,listed:undefined}}));
      setPages(firstPages);
      setStatus("Refreshed "+formatCount(listed.cards.length)+" listings.");
    } catch (problem) {
      if (!controller.signal.aborted) setError(message(problem)+" Your previous inventory remains available.");
    } finally {
      refreshController.current=null;
      writing.current=false;
      setProgress(null);
    }
  };

  const importFiles=async (files: ManagementFiles)=>{
    if (writing.current || !files.owned) return;
    const key=scope();
    if (!key) {setDialogError("Sign in before importing inventory.");return;}
    writing.current=true;
    const filename=files.owned.name;
    const importedAt=Date.now();
    setDialogError("");
    setStatus("");
    try {
      if (files.owned.size>maxSortSwiftCsvBytes) throw Error("Choose a SortSwift CSV of up to 32 MiB.");
      setProgress({text:"Reading "+filename+"…",completed:0,total:1});
      const parsed=await runImportWorker<ParsedManagementInventory>(await files.owned.text(),"management-sortswift");
      setProgress({text:"Saving the SortSwift CSV to your account…",completed:0,total:1});
      const stored=await uploadSortSwiftCsv({...parsed,filename,importedAt,file:files.owned,complete:files.ownedComplete},
        workspace.owned?.csvRevision??null);
      if (!stored) throw Error("The SortSwift CSV could not be saved.");
      setWorkspace(current=>({...current,owned:stored,issues:{...current.issues,owned:undefined}}));
      setPages(firstPages);
      setStatus("SortSwift CSV saved to your account.");
      setDialog(null);
    } catch (problem) {
      setDialogError(filename+" · "+message(problem)+" Your previous CSV remains available.");
    } finally {
      writing.current=false;
      setProgress(null);
    }
  };

  const {seller,listed,owned,market,catalog,view,issues}=workspace;
  const sellerMatches=Boolean(listed && sellerSnapshotMatches(seller,listed));
  const sellerFileMatches=sellerMatches && listed && !listed.marketplaceSellerKey ? checkSellerIdentity(seller,listed.identity) : false;
  const rows=useMemo(()=>compareManagement(
    listed && issues.listed ? {...listed,complete:false} : listed,
    owned && issues.owned ? {...owned,complete:false} : owned,
    listed?.tcgcsv?emptyPrices:market?.prices??emptyPrices,catalog,sellerMatches,
  ),[listed,owned,market,catalog,sellerMatches,issues.listed,issues.owned]);
  const totals=useMemo(()=>managementTotals(rows),[rows]);
  const facets=useMemo(()=>managementFilterValues(rows),[rows]);
  const deferredView=useDeferredValue(view);
  const filtered=useMemo(()=>filterManagementRows(rows,deferredView),[rows,deferredView]);
  const sectionRows=useMemo(()=>{
    const result={discrepancies:[] as ManagementRow[],verified:[] as ManagementRow[]};
    for (const row of filtered) {
      (isMissingOrUnverified(row.status)?result.discrepancies:result.verified).push(row);
    }
    return result;
  },[filtered]);
  const columns=view.columns.flatMap(key=>{
    const column=managementColumns.find(candidate=>candidate.key===key);
    return column?[column]:[];
  });
  const haveData=!!listed||!!owned;
  const lastSellerPrice=sellerMatches && listed?.cards.some(card=>card.marketPrice!==null)?listed.importedAt:0;
  const priceTimestamp=listed?.tcgcsv?listed.tcgcsv.publishedAt:Math.max(lastSellerPrice,market?.importedAt??0)||null;
  const staleSource=(label: string, warning: string | undefined, source: ManagementInventory | object | null)=>
    warning && source ? <p className="banner notice" role="status">{label} may be outdated. The last import failed. {warning}</p> : null;

  return <div className="app-shell">
    <header className="topbar">
      <AppBrand />
      <div className="topbar-actions">
        <button type="button" className="button" disabled={!ready} onClick={()=>open("settings")}><Settings2 size={16}/> Settings</button>
        {onSignOut && <button className="button subtle" onClick={onSignOut}>Sign out</button>}
      </div>
    </header>
    <main className="management-page">
      <WorkspaceNav current="management"/>
      <div className="page-heading management-heading">
        <div><h1>TCG Management</h1><p>{seller.name}</p></div>
        <div className="actions">
          <button className="button primary" disabled={!ready || !marketplaceRefreshAllowed} onClick={()=>void refreshInventory()}><RefreshCw size={16}/> Refresh Inventory</button>
          <button className="button" disabled={!ready} onClick={()=>open("owned")}><Upload size={16}/> {owned?"Replace SortSwift CSV":"Upload SortSwift CSV"}</button>
        </div>
      </div>
      <p className="management-source-note muted">{marketplaceRefreshAllowed
        ?"Refresh Inventory retrieves live Pokémon and Pokémon Japan listings for the configured Seller Key."
        :"Live storefront refresh is awaiting TCGplayer’s permission."}</p>
      <dl className="management-sources" aria-label="Data sources">
        <div><dt>{listed?.marketplaceSellerKey || !listed?"Last Successful Refresh":"Saved TCGplayer snapshot"}</dt><dd>{date(listed?.importedAt??null)}</dd>
          {listed && <dd className="management-source-detail">{listed.filename} · {listed.marketplaceSellerKey
            ? sellerMatches?"Seller Key verified":"Previous Seller Key"
            : (listed.complete?"Complete export":"Partial or unconfirmed export")+(sellerFileMatches?" · Seller details match":" · Seller not verified")}</dd>}</div>
        <div><dt>Market price refresh</dt><dd>{date(priceTimestamp)}</dd>
          {listed?.tcgcsv && <dd className="management-source-detail">TCGCSV daily{listed.tcgcsv.incomplete?" · Some set prices are unavailable or older":""}</dd>}
          {!listed?.tcgcsv && market && <dd className="management-source-detail">TCGCSV daily · {date(market.importedAt)}</dd>}</div>
        <div><dt>SortSwift CSV upload</dt><dd>{date(owned?.importedAt??null)}</dd>
          {owned && <dd className="management-source-detail">{owned.filename} · {owned.complete?"Complete export":"Partial or unconfirmed export"}{owned.csvRevision?" · Saved to account":""}</dd>}</div>
      </dl>
      {storageError && <p className="banner error" role="alert">{storageError}</p>}
      {!loaded && <p className="management-source-note muted" role="status">Loading your saved account data…</p>}
      {syncWarning && <p className="banner notice" role="status">{syncWarning}</p>}
      {error && <p className="banner error" role="alert">{error}</p>}
      {status && <p className="banner notice" role="status">{status}</p>}
      {progress && !dialog && <div className="management-progress banner notice" role="status">
        <p>{progress.text}</p><progress aria-label="Inventory refresh progress" value={progress.completed} max={progress.total}/>
      </div>}
      {listed && !sellerMatches && <p className="banner notice" role="status">This snapshot belongs to the previous seller configuration. Load inventory for the configured seller to verify the comparison.</p>}
      {staleSource("TCGplayer inventory",issues.listed,listed)}
      {staleSource("SortSwift inventory",issues.owned,owned)}
      {staleSource("Daily market prices",issues.market,market)}
      {((listed?.conflicts??0)+(owned?.conflicts??0)+(listed?.invalidQuantities??0)+(owned?.invalidQuantities??0))>0 &&
        <p className="banner notice" role="status">Conflicting rows and invalid quantities are marked Unable to Verify. Missing claims are withheld for incomplete exports.</p>}
      {haveData ? <>
        <dl className="management-metrics" aria-label="Inventory summary">
          <div><dt>Unique products</dt><dd>{listed?formatCount(totals.products):"—"}</dd></div>
          <div><dt>Unique listings</dt><dd>{listed?formatCount(totals.listings):"—"}</dd></div>
          <div><dt>Total card quantity</dt><dd>{listed?formatCount(totals.tcgQuantity):"—"}</dd></div>
          <div><dt>SortSwift cards</dt><dd>{owned?formatCount(totals.sortQuantity):"—"}</dd></div>
          <div><dt>Total listed inventory value</dt><dd>{toSummaryMoney(totals.listedValue)}</dd></div>
          <div><dt>Total market inventory value</dt><dd>{toSummaryMoney(totals.marketValue)}</dd></div>
          <div><dt>Overall price difference</dt><dd>{toSummaryMoney(totals.difference)}</dd></div>
          <div><dt>Listings above market</dt><dd>{formatCount(totals.above)}</dd></div>
          <div><dt>Listings below market</dt><dd>{formatCount(totals.below)}</dd></div>
          <div><dt>Missing or quantity mismatch</dt><dd>{formatCount(totals.discrepancies)}</dd></div>
          <div><dt>Missing from TCGplayer</dt><dd>{formatCount(totals.missingTcg)}</dd></div>
          <div><dt>Missing from SortSwift</dt><dd>{formatCount(totals.missingSort)}</dd></div>
          <div><dt>Unable to verify</dt><dd>{formatCount(totals.unverified)}</dd></div>
        </dl>
        <section className="inventory-panel" aria-label="Inventory comparison">
          <div className="management-toolbar">
            <label className="management-search">Search
              <input type="search" placeholder="Name, set, SKU, listing or product ID" value={view.filters.search}
                onChange={event=>changeFilters({search:event.target.value})}/>
            </label>
            <div className="actions">
              <button type="button" className="button" aria-haspopup="dialog" onClick={()=>open("discrepancyIds")}>Discrepancy IDs</button>
              <button type="button" className="button" aria-label="Table columns" aria-haspopup="dialog" onClick={()=>open("columns")}><Columns3 size={16}/> Columns</button>
              <button type="button" className="button" onClick={()=>changeView({filters:emptyManagementFilters})}>Reset filters</button>
            </div>
          </div>
          <div className="management-filters">
            {managementFacets.map((field,index)=><label key={field}>{filterLabels[field]}
              <select value={view.filters[field]} onChange={event=>changeFilters({[field]:event.target.value})}>
                <option value="">All</option>
                {view.filters[field] && !facets[index].includes(view.filters[field]) &&
                  <option value={view.filters[field]}>{view.filters[field]}</option>}
                {facets[index].map(value=><option key={value}>{value}</option>)}
              </select></label>)}
            <fieldset><legend>My price range</legend>
              <input type="number" min="0" step=".01" placeholder="Min" aria-label="Minimum listing price" value={view.filters.minimum}
                onChange={event=>changeFilters({minimum:event.target.value})}/>
              <input type="number" min="0" step=".01" placeholder="Max" aria-label="Maximum listing price" value={view.filters.maximum}
                onChange={event=>changeFilters({maximum:event.target.value})}/>
            </fieldset>
            <label>Market comparison
              <select value={view.filters.pricePosition} onChange={event=>changeFilters({pricePosition:event.target.value as ManagementFilters["pricePosition"]})}>
                <option value="">All prices</option><option value="above">Above market</option><option value="below">Below market</option>
              </select>
            </label>
            <label>Inventory status
              <select value={view.filters.comparison} onChange={event=>changeFilters({comparison:event.target.value as ManagementFilters["comparison"]})}>
                <option value="">All statuses</option><option value="discrepancies">Missing or quantity mismatch</option>
                <option value="missing-tcg">Missing from TCGplayer</option><option value="missing-sort">Missing from SortSwift</option>
                <option value="price-discrepancies">SortSwift price discrepancies</option>
                <option value="unverified">Unable to verify</option>
              </select>
            </label>
            <label>Rows per page
              <select value={view.pageSize} onChange={event=>changeView({pageSize:Number(event.target.value)})}>
                {pageSizes.map(size=><option key={size}>{size}</option>)}
              </select>
            </label>
          </div>
          {cardSections.map(section=>{
            const cards=sectionRows[section.key];
            const pageCount=Math.max(1,Math.ceil(cards.length/view.pageSize));
            const currentPage=Math.min(pages[section.key],pageCount);
            const visible=cards.slice((currentPage-1)*view.pageSize,currentPage*view.pageSize);
            const goToPage=(page: number)=>setPages(previous=>({...previous,[section.key]:page}));
            return <details key={section.key} className="management-card-section" open>
              <summary>
                {section.title}
                <span className="management-section-count muted" aria-live="polite">
                  {formatCount(cards.length)} {cards.length===1?"card":"cards"}
                </span>
              </summary>
              {visible.length ? <div className="table-scroll management-table">
                <table aria-label={section.title} onContextMenu={showHeaderMenu}><thead><tr>{columns.map(({key,label})=><th key={key} scope="col"
                  aria-sort={view.sort===key?(view.descending?"descending":"ascending"):"none"}>
                  {key==="image"?label:<button type="button" onClick={()=>changeView({sort:key,descending:view.sort===key?!view.descending:false})}>{label}</button>}
                </th>)}</tr></thead>
                <tbody>{visible.map(row=><tr key={row.key}
                  onContextMenu={event=>showRowMenu(event,()=>openCardData(row),tcgPlayerCardUrl(row.productId,row.name))}>
                  {columns.map(({key})=><td key={key} className={priceColumns.has(key)?"management-money":undefined}
                    data-copy-value={key==="image"?row.image||undefined:
                      key==="status" && row.comparisonNote?`${row.status}\n${row.comparisonNote}`:undefined}
                    onClick={event=>showCellMenu(event,{
                      tcgListing:key==="status"?tcgPlayerListingUrl(row.productId):undefined,
                      viewImage:key==="image" && row.image?()=>setImage({src:row.image,name:row.name||"Card"}):undefined,
                    })}>
                    <ManagementCell row={row} column={key}/>
                  </td>)}
                </tr>)}</tbody></table>
              </div> : <p className="management-empty muted">
                {filtered.length<rows.length?"No cards in this section match these filters.":section.empty}
              </p>}
              {pageCount>1 && <div className="table-footer management-section-footer">
                <div className="pagination" aria-label={section.title+" pagination"}>
                  <span>{currentPage} / {pageCount}</span>
                  <button type="button" className="button small-button" disabled={currentPage<=1} onClick={()=>goToPage(currentPage-1)}>Previous</button>
                  <button type="button" className="button small-button" disabled={currentPage>=pageCount} onClick={()=>goToPage(currentPage+1)}>Next</button>
                </div>
              </div>}
            </details>;
          })}
        </section>
        <p className="management-source-note muted">{listed?.tcgcsv && "TCGCSV prices are matched by product and printing. "}
          Market totals and price differences include listings with available prices. Missing cards are confirmed against complete snapshots.</p>
      </> : loaded && !storageError && <p className="management-empty muted">{marketplaceRefreshAllowed
        ?"Refresh Inventory loads your storefront. Upload a SortSwift CSV to compare it."
        :"You can upload your SortSwift CSV now to prepare for a storefront comparison."}</p>}
    </main>
    {cellMenu}
    {cardDataDialog}
    {dialog==="settings" && <SellerSettings seller={seller} error={dialogError} onSave={saveSeller} onClose={()=>setDialog(null)}/>}
    {dialog==="columns" && <ColumnDialog columns={[...managementColumns]} visibleColumns={view.columns}
      onChange={columns=>changeView({columns},false)} onReset={()=>changeView({columns:defaultManagementView.columns},false)}
      onClose={()=>setDialog(null)} onDone={()=>{void viewWriter.current.then(()=>setDialog(null));}}/>}
    {dialog==="discrepancyIds" && <DiscrepancyIdsDialog rows={rows} onClose={()=>setDialog(null)}/>}
    {dialog==="owned" &&
      <ManagementImportDialog progress={progress} error={dialogError} onClose={()=>setDialog(null)} onImport={files=>void importFiles(files)}/>}
    {image && <CardImagePreview image={image} onClose={()=>setImage(null)}/>}
  </div>;
}
