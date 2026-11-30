export function collectRegion(boundary, width, height, x, y) {
  x = Math.floor(x);
  y = Math.floor(y);
  if (x < 1 || x >= width - 1 || y < 1 || y >= height - 1 || boundary[y * width + x]) return null;
  const visited = new Uint8Array(width * height);
  const queue = new Int32Array(visited.length);
  let count = 0;
  function add(index) {
    if (boundary[index] || visited[index]) return;
    visited[index] = 1;
    queue[count++] = index;
  }
  let left = x, right = x, top = y, bottom = y;
  add(y * width + x);
  for (let read = 0; read < count; read += 1) {
    const index = queue[read];
    const col = index % width;
    const row = Math.floor(index / width);
    if (!col || !row || col === width - 1 || row === height - 1) return null;
    left = Math.min(left, col); right = Math.max(right, col);
    top = Math.min(top, row); bottom = Math.max(bottom, row);
    add(index - 1); add(index + 1); add(index - width); add(index + width);
  }
  if (count < 8) return null;
  const runs = [];
  for (let row = top; row <= bottom; row += 1) {
    let start = -1;
    for (let col = left; col <= right + 1; col += 1) {
      if (col <= right && visited[row * width + col]) { if (start < 0) start = col; }
      else if (start >= 0) { runs.push([row, start, col]); start = -1; }
    }
  }
  return { runs, pixels: count };
}

export const hatchContains = (hatch, point) => {
  const y = Math.floor(point.y);
  return hatch.runs.some(([row, left, right]) => row === y && point.x >= left && point.x < right);
};
