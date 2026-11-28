/** Interim deep imports until sociacl-ids exports `./owner-chain` in 0.11.4. Not a vendor patch. */
export {
  OWNER_CHAIN_GENESIS_PREV_ID,
  ownerRotateBytes,
  ownerRotateId,
  ownerSignOffBytes,
  parseOwnerRotate,
  resolveOwnerChain,
  signWithKeyring,
  normalizeLowS,
  verifyOwnerObjectRecord,
  verifyOwnerSeeGrant,
  verifyOwnerPostGrant,
  verifyOwnerSignOff,
} from "../../node_modules/sociacl-ids/dist/records.js";

export { verifyOwnerRowSignOff } from "../../node_modules/sociacl-ids/dist/owner-chain-core.js";