import { paintSave } from "./tools/paint-save.mjs";
import { saveCommitPlugin } from "./tools/save-commit.mjs";

export default {
  base: "./",
  plugins: [paintSave(), saveCommitPlugin()],
  build: { license: { fileName: "third-party.txt" } },
};
