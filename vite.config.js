import { paintSave } from "./tools/paint-save.mjs";

export default {
  base: "./",
  plugins: [paintSave()],
  build: { license: { fileName: "third-party.txt" } },
};
