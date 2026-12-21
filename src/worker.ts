self.onmessage = async (e) => {
  try {
    const [map, dem] = await Promise.all([
      fetch(e.data + "world.json").then((r) => r.json()),
      fetch(e.data + "dem.bin").then((r) => r.arrayBuffer()),
    ]);
    postMessage({ map, dem }, { transfer: [dem] });
  } catch (e) {
    postMessage({ error: String(e) });
  }
};
