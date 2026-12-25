import { writeFileSync } from "node:fs";
import { buildRevision } from "../lib/build-revision";

writeFileSync("public/version.json", JSON.stringify({ revision: buildRevision() }) + "\n");
