import test from "node:test";
import assert from "node:assert/strict";
import { useMediaTenant } from "../components/useMediaTenant";

test("build-time media configuration exposes only a validated tenant",async()=>{
  const original=process.env.NEXT_PUBLIC_MEDIA_TENANT_ID;
  try {
    for(const value of [undefined,"private-invalid-value","11111111-1111-4111-8111-111111111111"]) {
      if(value===undefined)delete process.env.NEXT_PUBLIC_MEDIA_TENANT_ID;else process.env.NEXT_PUBLIC_MEDIA_TENANT_ID=value;
      assert.equal(useMediaTenant(), value?.startsWith("11111111-") ? value : null);
    }
  }finally{if(original===undefined)delete process.env.NEXT_PUBLIC_MEDIA_TENANT_ID;else process.env.NEXT_PUBLIC_MEDIA_TENANT_ID=original;}
});
