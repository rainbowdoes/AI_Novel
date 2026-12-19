import {timingSafeEqual} from "node:crypto";
import {Buffer} from "node:buffer";

// This edition has one local author. Identity never comes from a client-supplied user ID.
export function authorAccess(auth:string|null, password:string|undefined, dev:boolean){
  if(!password)return dev;
  if(!auth)return false;
  const supplied=Buffer.from(auth);
  const expected=Buffer.from("Basic "+Buffer.from("author:"+password).toString("base64"));
  return supplied.length===expected.length&&timingSafeEqual(supplied,expected);
}

export function protectRequest(req:Request,password:string|undefined,dev:boolean){
  const url=new URL(req.url);
  if(dev&&!["localhost","127.0.0.1","[::1]"].includes(url.hostname))return new Response("Local host required",{status:403});
  const origin=req.headers.get("origin");
  if(req.method!=="GET"&&req.method!=="HEAD"&&origin&&origin!==url.origin){
    return new Response("Cross-origin write refused",{status:403});
  }
  if(!password&&!dev)return new Response("Configure the QIYE_PASSWORD secret before use.",{status:503});
  if(!authorAccess(req.headers.get("authorization"),password,dev)){
    return new Response("Sign in as author.",{status:401,headers:{
      "WWW-Authenticate":'Basic realm="Qiye", charset="UTF-8"',
      "Cache-Control":"no-store"
    }});
  }
  return null;
}
