// "存檔加本機 commit" from any of the editors, under the dev server only: it is
// loaded behind import.meta.env.DEV, so the built game holds none of it.
const headers = { "x-fuji-editor": "1", "content-type": "application/json" };

export type Kind = "paint" | "anchors" | "routes" | "edges";
export type Result = { saved: boolean; committed: boolean; message: string };

async function ask(route: string, body?: unknown) {
  const res = await fetch(`/__save/${route}`, {
    headers,
    ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
  });
  const reply = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(reply.message || `HTTP ${res.status}`);
  return reply;
}

/** The saved anchors file of the project, or null when there is none. */
export const loadProject = (): Promise<{
  text: string | null;
  modified?: number;
}> => ask("load");

/** Asks, then saves and commits. Gives what came of it, or null if nothing
 * was done. */
export async function saveAndCommit(
  kind: Kind,
  data: unknown,
): Promise<Result | null> {
  if (document.getElementById("sc-dialog")) return null;
  const box = document.createElement("dialog");
  box.id = "sc-dialog";
  box.innerHTML = `<h3>存檔加本機 commit</h3><dl></dl><p id="sc-warn"></p>
<label>commit 訊息（可留空）<input id="sc-message" maxlength="500" /></label>
<p id="sc-result" role="status"></p>
<p><button id="sc-ok" disabled>存檔並 commit</button> <button id="sc-cancel">取消</button></p>`;
  document.body.append(box);
  const $ = <T extends HTMLElement = HTMLButtonElement>(id: string) =>
    box.querySelector(`#${id}`) as unknown as T;
  const say = (words: string) => ($("sc-result").textContent = words);
  let result: Result | null = null,
    busy = false;
  const closed = new Promise<Result | null>((done) =>
    box.addEventListener("close", () => {
      box.remove();
      done(result);
    }),
  );
  $("sc-cancel").onclick = () => box.close();
  // Nothing is left unsaid by closing while it is being done.
  box.addEventListener("cancel", (e) => busy && e.preventDefault());
  box.showModal();
  try {
    const plan = await ask("preview", { kind, data });
    const list = box.querySelector("dl")!;
    for (const [name, value] of [
      ["分支", plan.branch ?? "（無）"],
      ["檔案", plan.file],
      ["變更", plan.summary],
    ]) {
      const dt = document.createElement("dt"),
        dd = document.createElement("dd");
      dt.textContent = name;
      dd.textContent = value;
      list.append(dt, dd);
    }
    $("sc-warn").textContent = [
      plan.refuse && `只會存檔，不會 commit：${plan.refuse}。`,
      plan.dirty && "磁碟上的這個檔案有還沒 commit 的修改，會被這次內容取代。",
      kind === "anchors" && "遊戲不會讀取這個檔案。",
      "只 commit 這一個檔案，不會推送。",
    ]
      .filter(Boolean)
      .join("");
    const ok = $("sc-ok");
    if (plan.refuse) ok.textContent = "只存檔";
    ok.disabled = false;
    ok.onclick = async () => {
      busy = true;
      ok.disabled = $<HTMLButtonElement>("sc-cancel").disabled = true;
      say("處理中…");
      try {
        result = await ask("commit", {
          kind,
          data,
          message: $<HTMLInputElement>("sc-message").value,
          branch: plan.branch ?? undefined,
        });
        say(result!.message);
      } catch (e: any) {
        say(`失敗：${e.message}`);
      }
      busy = false;
      $("sc-cancel").disabled = false;
      $("sc-cancel").textContent = "關閉";
    };
  } catch (e: any) {
    say(`無法連接本機開發伺服器：${e.message}`);
  }
  return closed;
}
