import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { Copy, ExternalLink, Eye, Image as ImageIcon, Pencil } from "lucide-react";

type CellOptions = {edit?: () => void; viewImage?: () => void; tcgListing?: string};
type CellActions = CellOptions & {value?: string; viewData?: () => void; tcgPlayer?: string; x: number; y: number; anchor: HTMLElement; bounds: DOMRect};

function CellContextMenu({actions,onClose}: {actions: CellActions;onClose: ()=>void}) {
  const menu=useRef<HTMLDivElement>(null);
  const [failed,setFailed]=useState<CellActions|null>(null);
  useLayoutEffect(()=>{
    const node=menu.current;
    if (!node) return;
    node.style.left=Math.max(4,Math.min(actions.x,window.innerWidth-node.offsetWidth-4))+"px";
    node.style.top=Math.max(4,Math.min(actions.y,window.innerHeight-node.offsetHeight-4))+"px";
  },[actions,failed]);
  useLayoutEffect(()=>{
    menu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus({preventScroll:true});
  },[actions]);
  useEffect(()=>{
    const outside=(event: PointerEvent)=>{
      if (event.target instanceof Node && !menu.current?.contains(event.target)) onClose();
    };
    const scrolled=()=>{
      const bounds=actions.anchor.getBoundingClientRect();
      if (bounds.left!==actions.bounds.left || bounds.top!==actions.bounds.top) onClose();
    };
    document.addEventListener("pointerdown",outside);
    window.addEventListener("scroll",scrolled,true);
    window.addEventListener("resize",onClose);
    return ()=>{
      document.removeEventListener("pointerdown",outside);
      window.removeEventListener("scroll",scrolled,true);
      window.removeEventListener("resize",onClose);
    };
  },[actions,onClose]);

  const copy=async ()=>{
    try {
      if (actions.value===undefined) return;
      await navigator.clipboard.writeText(actions.value);
      onClose();
    } catch {
      setFailed(actions);
    }
  };

  return <div ref={menu} className="cell-context-menu" role="menu" aria-label={actions.viewData?"Row actions":"Cell actions"}
    onBlur={event=>{if (!event.currentTarget.contains(event.relatedTarget)) onClose();}}
    onKeyDown={event=>{
      if (event.key==="Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      const items=Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]'));
      const index=items.findIndex(item=>item===document.activeElement);
      const next=event.key==="ArrowDown"?(index+1)%items.length:
        event.key==="ArrowUp"?(index+items.length-1)%items.length:
        event.key==="Home"?0:event.key==="End"?items.length-1:undefined;
      if (next!==undefined) {
        event.preventDefault();
        items[next]?.focus({preventScroll:true});
      }
    }}>
    {actions.viewData && <button type="button" role="menuitem" onClick={()=>{onClose();actions.viewData?.();}}><Eye size={15}/> View Data</button>}
    {actions.tcgPlayer && <a role="menuitem" href={actions.tcgPlayer} target="_blank" rel="noopener noreferrer"
      onClick={onClose}><ExternalLink size={15}/> Open TCG Player</a>}
    {actions.edit && <button type="button" role="menuitem" onClick={()=>{onClose();actions.edit?.();}}><Pencil size={15}/> Edit</button>}
    {actions.value!==undefined && <button type="button" role="menuitem" onClick={()=>void copy()}><Copy size={15}/> Copy</button>}
    {actions.tcgListing && <a role="menuitem" href={actions.tcgListing} target="_blank" rel="noopener noreferrer"
      onClick={onClose}><ExternalLink size={15}/> Open TCG Listing</a>}
    {actions.viewImage && <button type="button" role="menuitem" onClick={()=>{onClose();actions.viewImage?.();}}><ImageIcon size={15}/> View Image</button>}
    {failed===actions && <p className="cell-copy-error" role="status">Copy failed</p>}
  </div>;
}

export function useCellContextMenu() {
  const [actions,setActions]=useState<CellActions|null>(null);
  const close=useCallback(()=>setActions(null),[]);
  const showCellMenu=(event: MouseEvent<HTMLElement>,options?: CellOptions)=>{
    if (!(event.target instanceof Element) || event.defaultPrevented) return;
    const cell=event.target.closest<HTMLTableCellElement>("td,th");
    if (!cell || !event.currentTarget.contains(cell)) return;
    event.preventDefault();
    event.stopPropagation();
    const check=cell.querySelector<HTMLInputElement>('input[type="checkbox"]');
    const value=cell.dataset.copyValue??(check?String(check.checked):cell.innerText.trim());
    const bounds=cell.getBoundingClientRect();
    setActions({...options,value,anchor:cell,bounds,x:event.clientX||bounds.left,y:event.clientY||bounds.bottom});
  };
  const showRowMenu=(event: MouseEvent<HTMLTableRowElement>,viewData: ()=>void,tcgPlayer?: string)=>{
    event.preventDefault();
    event.stopPropagation();
    const anchor=event.currentTarget;
    const bounds=anchor.getBoundingClientRect();
    setActions({viewData,tcgPlayer,anchor,bounds,x:event.clientX||bounds.left,y:event.clientY||bounds.bottom});
  };
  const showHeaderMenu=(event: MouseEvent<HTMLTableElement>)=>{
    if (event.target instanceof Element && event.target.closest("th")) showCellMenu(event);
  };
  return {showCellMenu,showRowMenu,showHeaderMenu,cellMenu:actions?<CellContextMenu actions={actions} onClose={close}/>:null};
}
