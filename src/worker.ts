self.onmessage = async (e) => {
  try {
    const [map, profile, survey, align, dem, ground, roadside] =
      await Promise.all([
        fetch(e.data + "world.json").then((r) => r.json()),
        fetch(e.data + "profile.json").then((r) => r.json()),
        fetch(e.data + "ring-survey.json").then((r) => r.json()),
        fetch(e.data + "ring-align.json").then((r) => r.json()),
        fetch(e.data + "dem.bin").then((r) => r.arrayBuffer()),
        fetch(e.data + "ground.bin").then((r) => r.arrayBuffer()),
        fetch(e.data + "roadside.bin").then((r) => {
          if (!r.ok) throw new Error("roadside.bin " + r.status);
          return r.arrayBuffer();
        }),
      ]);
    postMessage(
      { map, profile, survey, align, dem, ground, roadside },
      { transfer: [dem, ground, roadside] },
    );
  } catch (e) {
    postMessage({ error: String(e) });
  }
};
