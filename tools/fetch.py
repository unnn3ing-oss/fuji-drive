import requests, pathlib, time


def fetch(x, y, w, h):
    bbox = ",".join(f"{i:.6f}" for i in (x, y, x + w, y + h))
    p = pathlib.Path("/tmp/osm" + bbox)
    if not p.exists():
        r = requests.get(
            "https://api.openstreetmap.org/api/0.6/map?bbox=" + bbox,
            headers={"User-Agent": "FujiDrive/0.1 (GitHub unnn3ing-oss)"},
        )
        if r.status_code == 400 and w > 0.01:
            for i in range(2):
                for j in range(2):
                    fetch(x + i * w / 2, y + j * h / 2, w / 2, h / 2)
            return
        r.raise_for_status()
        p.write_bytes(r.content)
        time.sleep(1)


for i in range(3):
    for j in range(2):
        fetch(138.675 + i * 0.04, 35.485 + j * 0.0325, 0.04, 0.0325)
