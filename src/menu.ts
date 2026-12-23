// The start screen: load progress first, then car, time of day, quality and
// starting spot. It lives in #loading, which the first game frame removes.
const $ = (s: string): any => document.querySelector(s);

export function recall(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
export function remember(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {}
}

/** Show a loading stage and let the browser paint it before blocking work. */
export function stage(done: number, text: string) {
  $("#load").value = done;
  $("#stage").textContent = text;
  return new Promise((resolve) => setTimeout(resolve, 30));
}

/**
 * Wait for 開始. Choices are copied into the in-game selects and stored.
 * Returns the chosen spot as an index into names.
 */
export async function startMenu(names: string[], skip: boolean) {
  const spot = $("#m-spot") as HTMLSelectElement;
  names.forEach((name, i) => spot.add(new Option(name, String(i))));
  spot.value = recall("fuji-spot") ?? "0";
  if (!spot.value) spot.selectedIndex = 0;
  if (skip) return spot.selectedIndex;
  for (const id of ["car", "quality"]) {
    const game = $("#" + id) as HTMLSelectElement,
      menu = $("#m-" + id) as HTMLSelectElement;
    menu.innerHTML = game.innerHTML;
    menu.value = game.value;
    // The game's own change handlers store the value; the car one also
    // reloads, so it is stored here instead.
    menu.onchange = () => {
      game.value = menu.value;
      if (id === "car") {
        remember("fuji-car", menu.value);
        const url = new URL(location.href);
        if (url.searchParams.has("car")) {
          url.searchParams.set("car", menu.value);
          history.replaceState(null, "", url);
        }
      } else game.dispatchEvent(new Event("change"));
    };
  }
  spot.onchange = () => remember("fuji-spot", spot.value);
  const time = $("#time") as HTMLInputElement,
    slider = $("#m-time") as HTMLInputElement,
    clock = () =>
      ($("#m-clock").textContent =
        `${String(Math.floor(+slider.value / 60)).padStart(2, "0")}:${String(+slider.value % 60).padStart(2, "0")}`);
  slider.value = time.value;
  clock();
  slider.oninput = () => {
    time.value = slider.value;
    time.dispatchEvent(new Event("input"));
    clock();
  };
  await stage(1, "載入完成");
  $("#loading").classList.add("ready");
  const button = $("#start") as HTMLButtonElement;
  button.disabled = false;
  button.focus();
  await new Promise<void>((resolve) => {
    button.onclick = () => resolve();
    // A pad's A or Start button starts too.
    const poll = () => {
      if (!button.isConnected || button.disabled) return;
      const pressed = [...(navigator.getGamepads?.() ?? [])].some(
        (p) => p?.buttons[0]?.pressed || p?.buttons[9]?.pressed,
      );
      if (pressed) resolve();
      else requestAnimationFrame(poll);
    };
    poll();
  });
  button.disabled = true;
  await stage(1, "準備車輛…");
  return spot.selectedIndex;
}
