// The dev server's write-back for the road marking editor: one fixed data file,
// from this machine only. It is not part of the built game.
import { rename, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { serialise, validate } from "../src/paintdata.ts";
import * as edits from "../src/paintedits.ts";

const MOST = 1e6; // bytes
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

/** Writes `target`, whatever the request asks: nothing names a file. */
export function paintHandler(target, form = { serialise, validate }) {
  return (req, res) => {
    const end = (status, message = "") => {
      res.writeHead(status, {
        "content-type": "application/json",
        connection: "close",
      });
      res.end(JSON.stringify({ ok: status === 200, message }));
    };
    const { host = "", origin } = req.headers;
    if (req.method !== "POST") return end(405);
    // A foreign page, or a name that was pointed at this machine, is refused.
    if (
      !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(
        req.socket.remoteAddress,
      ) ||
      !LOCAL.test(host) ||
      (origin && origin !== `http://${host}` && origin !== `https://${host}`)
    )
      return end(403);
    // Only JSON: a form on another site cannot send it without a preflight.
    if (!/^application\/json\b/.test(req.headers["content-type"] ?? ""))
      return end(415);
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size <= MOST) chunks.push(chunk);
    });
    req.on("end", async () => {
      if (size > MOST) return end(413);
      let text;
      try {
        text = form.serialise(form.validate(JSON.parse(Buffer.concat(chunks))));
      } catch (e) {
        return end(400, String(e.message));
      }
      try {
        await writeFile(target + ".tmp", text);
        await rename(target + ".tmp", target);
        end(200);
      } catch (e) {
        end(500, String(e.message));
      }
    });
  };
}

export function paintSave() {
  const file = (name) =>
    fileURLToPath(new URL(`../src/road-data/${name}`, import.meta.url));
  const target = file("north-paint.json"),
    changes = file("paint-edits.json");
  return {
    name: "paint-save",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/__paint", paintHandler(target));
      server.middlewares.use("/__paintedits", paintHandler(changes, edits));
    },
    // The editor saved it: do not reload the page under its feet. The next
    // load reads the new file.
    handleHotUpdate({ file, server, modules }) {
      if (file !== target && file !== changes) return;
      for (const module of modules) server.moduleGraph.invalidateModule(module);
      return [];
    },
  };
}
