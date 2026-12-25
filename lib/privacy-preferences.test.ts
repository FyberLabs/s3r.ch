import test from "node:test";
import assert from "node:assert/strict";
import { privacyPreferences } from "./privacy-preferences";
test("either GPC signal opts out and missing signals never authorize sale or sharing",()=>{
  for(const header of [null,"0","1","true"])for(const browser of [undefined,false,true,"true",1]){
    const result=privacyPreferences(header,browser);
    assert.equal(result.globalPrivacyControl,header==="1" || browser===true);
    assert.equal(result.saleAllowed,false);assert.equal(result.sharingAllowed,false);assert.ok(Object.isFrozen(result));
  }
});
