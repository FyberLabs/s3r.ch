"use client";
import { gatewayUrl } from "@/lib/feed-gateway";
import {useEffect,useRef} from "react";
import {attachPublicHls} from "@/lib/public-media-player";
export function PublicFeedVideo({url,poster,onError,isPlaylist=false,ticket}:{url:string;poster?:string;onError:()=>void;isPlaylist?:boolean;ticket?:string}) {
  const video=useRef<HTMLVideoElement>(null), player=useRef<ReturnType<typeof attachPublicHls>|null>(null);
  const failure=useRef(onError);failure.current=onError;
  const playlist=isPlaylist || /\.m3u8(?:$|[?#])/i.test(url);
  const source=gatewayUrl("media",new URLSearchParams({url,kind:"video",...(ticket?{context:ticket}:{})}));
  useEffect(()=>{
    const element=video.current;if(!source || !element || !playlist)return;
    const controller=attachPublicHls(element,source,new URL(source, window.location.href).origin,()=>failure.current());
    player.current=controller;
    return ()=>{controller.destroy();player.current=null;};
  },[playlist,source]);
  return <video crossOrigin="anonymous" ref={video} controls preload="none" src={playlist?undefined:source} poster={poster}
    onPlay={()=>player.current?.start()} onError={()=>failure.current()} className="max-h-96 max-w-full"/>;
}
