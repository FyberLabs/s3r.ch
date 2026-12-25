import {parseGroupCommand,parseGroupCommandResult,groupRequestLimit,groupResponseLimit,type GroupCommandAction} from "./media-group-command";
import {readBoundedIdentityJson} from "./identity/bounded-json";
export function groupTransport(principal:string,fetcher:typeof fetch,clock:()=>number,fail:()=>never){
  const deadline=(signal?:AbortSignal)=>AbortSignal.any([...(signal?[signal]:[]),AbortSignal.timeout(4000)]);
  async function request(action:GroupCommandAction,body:Record<string,unknown>,signal:AbortSignal){
    const parsed=parseGroupCommand(action,body,principal),raw=JSON.stringify(parsed);
    if(new TextEncoder().encode(raw).length>groupRequestLimit(action))return fail();
    signal.throwIfAborted();
    const response=await fetcher("/media/groups/"+action,{method:"POST",credentials:"same-origin",redirect:"error",cache:"no-store",signal,
      headers:{"Content-Type":"application/json"},body:raw});
    if(response.status!==200||response.headers.get("content-type")?.split(";")[0]!=="application/json"){
      await response.body?.cancel().catch(()=>{});return fail();
    }
    const result=parseGroupCommandResult(action,await readBoundedIdentityJson(response,groupResponseLimit(action),signal),parsed,clock(),principal);
    signal.throwIfAborted();return result;
  }
  return {deadline,request};
}
