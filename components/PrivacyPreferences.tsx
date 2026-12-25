"use client";
import { useEffect, useState } from "react";
import { privacyPreferences } from "@/lib/privacy-preferences";
export function PrivacyPreferences() {
  const [detected,setDetected]=useState(false);
  useEffect(()=>{
    const local=privacyPreferences(null,(navigator as Navigator & {globalPrivacyControl?:boolean}).globalPrivacyControl);
    setDetected(local.globalPrivacyControl);
  },[]);
  return <p role="status">{detected ? "Global Privacy Control detected. Your opt-out applies to sale and sharing." : "Sale and cross-context advertising sharing are off for everyone."}</p>;
}
