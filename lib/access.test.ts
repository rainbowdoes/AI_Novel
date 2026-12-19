import {test} from "node:test";
import assert from "node:assert/strict";
import {protectRequest,authorAccess} from "./access";

test("本地服务拒绝外站写入及其他主机名",()=>{
  const request=new Request("http://127.0.0.1:3000/api/books");
  assert.equal(protectRequest(request,undefined,true),null);
  assert.equal(protectRequest(new Request(request,{method:"POST",headers:{origin:"https://example.com"}}),undefined,true)?.status,403);
  assert.equal(protectRequest(new Request("http://example.com/"),undefined,true)?.status,403);
});

test("生产环境必须配置密码，外部认证头不能充当身份",()=>{
  const url="https://example.com/mcp";
  const req=new Request(url,{headers:{"oai-authenticated-user-id":"author"}});
  assert.equal(protectRequest(req,undefined,false)?.status,503);
  assert.equal(protectRequest(req,"test-only",false)?.status,401);
  const auth="Basic "+btoa("author:test-only");
  assert.equal(authorAccess(auth,"test-only",false),true);
  assert.equal(authorAccess(auth,"wrong",false),false);
  assert.equal(protectRequest(new Request(url,{headers:{authorization:auth}}),"test-only",false),null);
});
