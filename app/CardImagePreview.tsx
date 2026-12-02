"use client";

import { useState } from "react";
import Modal from "./Modal";

export type CardImage = { src: string; name: string };

export default function CardImagePreview({image,onClose}: {image: CardImage; onClose: ()=>void}) {
  const [failedSource,setFailedSource]=useState("");
  return <Modal title={image.name} onClose={onClose} wide>
    <div className="modal-body card-image-preview">
      {failedSource===image.src ? <p role="status">Image unavailable</p> : (
        <img src={image.src} alt={image.name} referrerPolicy="no-referrer" onError={()=>setFailedSource(image.src)}/>
      )}
    </div>
  </Modal>;
}
