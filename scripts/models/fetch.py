"""Downloads the free models the restaurant is made from, about 200 MB. See make.sh.

People and movements: Microsoft Rocketbox, MIT, https://github.com/microsoft/Microsoft-Rocketbox
Cars: PSX Style Cars by GGBot, CC0, https://opengameart.org/content/psx-style-cars
"""
import io
import sys
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.request import Request, urlopen

from cast import CLIPS, PEOPLE

ROCKETBOX = "https://raw.githubusercontent.com/microsoft/Microsoft-Rocketbox/0943055db6ec570bcef9f2c8b41c9e5467c808f9/Assets"
CARS_ZIP = "https://opengameart.org/sites/default/files/psx_style_cars_by_ggbot_august2023.zip"


def wanted():
    for name, code, has_hair in PEOPLE:
        folder = f"Avatars/Adults/{name}"
        yield f"{folder}/Export/{name}.fbx"
        for part in ["body", "head"] + ["opacity"] * has_hair:
            yield f"{folder}/Textures/{code}_{part}_color.tga"
    for name, file, _, _ in CLIPS:
        # The ones that walk move forward, the others stay in place.
        yield f"Animations/all_animations_max_motextr_{'xy' if name.startswith('walk') else 'static'}/{file}.max.fbx"


def get(url: str) -> bytes:
    with urlopen(Request(url, headers={"User-Agent": "fetch.py"})) as reply:
        return reply.read()


def main(downloads: Path):
    downloads.mkdir(parents=True, exist_ok=True)
    with ThreadPoolExecutor(8) as pool:
        for path, data in zip(wanted(), pool.map(lambda path: get(f"{ROCKETBOX}/{path}"), wanted())):
            (downloads / Path(path).name).write_bytes(data)
    zipfile.ZipFile(io.BytesIO(get(CARS_ZIP))).extractall(downloads / "cars")


main(Path(sys.argv[1]))
