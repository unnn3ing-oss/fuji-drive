export function db() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("fuji-drive", 1);
    req.onupgradeneeded = () =>
      req.result.createObjectStore("pictures", { autoIncrement: true });
    req.onerror = () => reject(req.error);
    req.onsuccess = () => resolve(req.result);
  });
}
export function download(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
export async function album(article) {
  const req = (await db())
    .transaction("pictures")
    .objectStore("pictures")
    .getAll();
  req.onsuccess = () => {
    article.innerHTML =
      "<h2>湖畔相簿</h2>" +
      (req.result.length ? "" : "按 E 下車，再按 C 開啟相機。");
    for (const p of req.result.reverse()) {
      const a = document.createElement("a"),
        im = new Image();
      im.src = a.href = URL.createObjectURL(p.blob);
      a.download = p.name;
      a.title = p.name;
      a.append(im);
      article.append(a);
    }
  };
}
