// The one editor page: its three editors as tabs across the top. Each tab is
// its own address, so the old ones keep working; going from one to another
// loads the page anew. The anchor and AI route editors keep drafts as you go;
// the marking editor asks before anything unsaved is lost.
import "./editor.css";

const TABS = [
  ["paint", "?edit", "標線"],
  ["roads", "?editor=roads", "道路錨點"],
  ["ai", "?editor=ai", "AI 路線"],
  ["edges", "?editor=edges", "邊界與分道"],
] as const;

export function editorTabs(current: (typeof TABS)[number][0]) {
  const bar = document.createElement("nav");
  bar.id = "ed-tabs";
  bar.setAttribute("aria-label", "編輯器分頁");
  for (const [id, href, name] of TABS) {
    const a = document.createElement("a");
    a.href = href;
    a.textContent = name;
    a.dataset.tab = id;
    if (id === current) a.setAttribute("aria-current", "page");
    bar.append(a);
  }
  document.body.prepend(bar);
  document.body.classList.add("has-tabs");
}
