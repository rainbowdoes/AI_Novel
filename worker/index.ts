import handler from "vinext/server/fetch-handler";
import {protectRequest} from "../lib/access";

export default {
  async fetch(request:Request,env:Cloudflare.Env,ctx:ExecutionContext){
    const denial=protectRequest(request,env.QIYE_PASSWORD,import.meta.env.DEV);
    if(denial)return denial;
    return handler.fetch(request,env,ctx);
  }
};
