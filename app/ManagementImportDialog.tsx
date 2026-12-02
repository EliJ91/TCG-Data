"use client";

import { useState } from "react";
import Modal from "./Modal";

export type ManagementImportMode = "listed"|"owned"|"market"|"all";
export type ManagementFiles = {
  listed: File | null;
  owned: File | null;
  market: File[];
  listedComplete: boolean;
  ownedComplete: boolean;
};
export type ImportProgress = {text: string; completed: number; total: number};

const titles: Record<ManagementImportMode,string>={
  listed:"Refresh TCGplayer Inventory",
  owned:"Upload SortSwift CSV",
  market:"Refresh Market Prices",
  all:"Refresh All",
};

export default function ManagementImportDialog({mode,progress,error,onClose,onImport}: {
  mode: ManagementImportMode;
  progress: ImportProgress | null;
  error: string;
  onClose: ()=>void;
  onImport: (files: ManagementFiles)=>void;
}) {
  const [files,setFiles]=useState<ManagementFiles>({listed:null,owned:null,market:[],listedComplete:false,ownedComplete:false});
  const patch=(next: Partial<ManagementFiles>)=>setFiles(current=>({...current,...next}));
  const hasListed=mode==="listed" || mode==="all";
  const hasOwned=mode==="owned" || mode==="all";
  const hasMarket=mode==="market" || mode==="all";
  const canImport=!progress && (hasListed ? Boolean(files.listed) : hasOwned ? Boolean(files.owned) : files.market.length>0);

  return <Modal title={titles[mode]} error={error} onClose={()=>{if(!progress)onClose();}}>
    <form onSubmit={event=>{event.preventDefault();if(canImport)onImport(files);}}>
      <div className="modal-body management-form">
        {hasListed && <fieldset disabled={!!progress}>
          <legend>TCGplayer inventory</legend>
          <p>In the Seller Portal, choose <strong>Pricing → Export From Live</strong> for a complete inventory snapshot.</p>
          <a className="text-button" href="https://store.tcgplayer.com/" target="_blank" rel="noreferrer">Open Seller Portal</a>
          <label>Seller Portal CSV
            <input type="file" accept=".csv,text/csv" required onChange={event=>patch({listed:event.currentTarget.files?.[0]??null})}/>
          </label>
          <label className="check-label">
            <input type="checkbox" checked={files.listedComplete} onChange={event=>patch({listedComplete:event.target.checked})}/>
            This file contains the complete live inventory
          </label>
        </fieldset>}
        {hasOwned && <fieldset disabled={!!progress}>
          <legend>SortSwift inventory{mode==="all"?" (optional)":""}</legend>
          <label>SortSwift CSV
            <input type="file" accept=".csv,text/csv" required={mode==="owned"}
              onChange={event=>patch({owned:event.currentTarget.files?.[0]??null})}/>
          </label>
          <label className="check-label">
            <input type="checkbox" checked={files.ownedComplete} onChange={event=>patch({ownedComplete:event.target.checked})}/>
            This file contains the complete SortSwift inventory
          </label>
        </fieldset>}
        {hasMarket && <fieldset disabled={!!progress}>
          <legend>Daily market prices{mode==="all"?" (optional)":""}</legend>
          <p>Choose <strong>ProductsAndPrices.csv</strong> for each set from TCGCSV, or its prices JSON. These are daily product prices. Available seller-export SKU prices take precedence.</p>
          <a className="text-button" href="https://tcgcsv.com/" target="_blank" rel="noreferrer">Open TCGCSV downloads</a>
          <label>TCGCSV price files
            <input type="file" accept=".csv,.json,text/csv,application/json" multiple required={mode==="market"}
              onChange={event=>patch({market:Array.from(event.currentTarget.files??[])})}/>
          </label>
        </fieldset>}
        {progress && <div className="management-progress" role="status">
          <p>{progress.text}</p>
          <progress aria-label="Import progress" value={progress.completed} max={progress.total}/>
        </div>}
      </div>
      <div className="modal-footer">
        <button type="button" className="button" disabled={!!progress} onClick={onClose}>Cancel</button>
        <button type="submit" className="button primary" disabled={!canImport}>{progress?"Importing…":"Import files"}</button>
      </div>
    </form>
  </Modal>;
}
