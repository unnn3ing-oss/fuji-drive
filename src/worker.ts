self.onmessage = async (e) => {
  try {
    const [map, profile, survey, dem, ground] = await Promise.all([
      fetch(e.data + "world.json").then((r) => r.json()),
      fetch(e.data + "profile.json").then((r) => r.json()),
      fetch(e.data + "ring-survey.json").then((r) => r.json()),
      fetch(e.data + "dem.bin").then((r) => r.arrayBuffer()),
      fetch(e.data + "ground.bin").then((r) => r.arrayBuffer()),
    ]);
    postMessage(
      { map, profile, survey, dem, ground },
      { transfer: [dem, ground] },
    );
  } catch (e) {
    postMessage({ error: String(e) });
  }
};
