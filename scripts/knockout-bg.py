from collections import deque
from PIL import Image
from pathlib import Path

src = Path("public/assets")


def is_bg(pixel):
    r, g, b, _a = pixel
    return r < 48 and g < 48 and b < 48 and max(r, g, b) - min(r, g, b) < 18


for name in ["house", "survivor", "monster"]:
    im = Image.open(src / f"{name}.jpg").convert("RGBA")
    pix = im.load()
    width, height = im.size
    seen = [[False] * width for _ in range(height)]
    queue = deque()
    for x in range(width):
        queue.append((x, 0))
        queue.append((x, height - 1))
    for y in range(height):
        queue.append((0, y))
        queue.append((width - 1, y))
    while queue:
        x, y = queue.popleft()
        if x < 0 or y < 0 or x >= width or y >= height or seen[y][x]:
            continue
        seen[y][x] = True
        if not is_bg(pix[x, y]):
            continue
        pix[x, y] = (0, 0, 0, 0)
        queue.extend(((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)))
    im.save(src / f"{name}.png")
    print(name, im.size)
