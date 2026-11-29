import { X } from "lucide-react";
import { inventoryTags } from "../lib/domain";

type Props = {
  value: string;
  draft: string;
  options: string[];
  disabled: boolean;
  autoFocus: boolean;
  onDraftChange: (value: string) => void;
  onAdd: (value: string) => void;
  onRemove: (tag: string) => void;
};

export default function InventoryTagEditor({value,draft,options,disabled,autoFocus,onDraftChange,onAdd,onRemove}: Props) {
  const tags=inventoryTags([value]);
  const selected=new Set(tags.map(tag=>tag.toLowerCase()));
  const known=new Set(options.map(tag=>tag.toLowerCase()));
  const newTags=tags.filter(tag=>!known.has(tag.toLowerCase()));
  const addDraft=()=>{
    onAdd(draft);
    onDraftChange("");
  };
  return <div className="inventory-tag-editor">
    {newTags.length>0 && <ul className="inventory-tag-list" aria-label="Selected tags">
      {newTags.map(tag=><li key={tag}>
        <span>{tag}</span>
        <button type="button" disabled={disabled} aria-label={"Remove "+tag} onClick={()=>onRemove(tag)}><X size={13}/></button>
      </li>)}
    </ul>}
    <div className="inventory-tag-entry">
      <label>
        New tag
        <input type="text" value={draft} disabled={disabled} autoFocus={autoFocus}
          onChange={event=>onDraftChange(event.target.value)}
          onKeyDown={event=>{
            if (event.key==="Enter" && !event.nativeEvent.isComposing) {
              event.preventDefault();
              addDraft();
            }
          }}/>
      </label>
      <button type="button" className="button small-button" disabled={disabled || !draft.trim()}
        onClick={addDraft}>Add</button>
    </div>
    <fieldset className="inventory-tag-options" disabled={disabled}>
      <legend>Existing tags</legend>
      {options.length ? <div className="inventory-tag-choices">
        {options.map(tag=><label className="check-label" key={tag}>
          <input type="checkbox" value={tag} checked={selected.has(tag.toLowerCase())}
            onChange={event=>event.target.checked ? onAdd(tag) : onRemove(tag)}/>
          <span>{tag}</span>
        </label>)}
      </div> : <p className="small muted">No existing tags</p>}
    </fieldset>
  </div>;
}
