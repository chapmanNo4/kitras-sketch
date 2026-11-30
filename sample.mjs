import { makeLayer, makePage, uid } from './model.mjs';

export function starterPage() {
  const page = makePage('Bếp và phòng khách', 'legacy');
  page.id = 'kitras-sample-living-kitchen';
  const walls = makeLayer('Hiện trạng');
  const layout = makeLayer('Phương án');
  const notes = makeLayer('Ghi chú');
  walls.locked = true;

  const dark = '#324e69';
  const wall = '#354b60';
  const blue = '#446b8b';
  const soft = '#91a9bb';
  const red = '#b7463e';
  const line = (layer, coords, color = blue, size = 2.5, opacity = 1) => layer.strokes.push({
    id: uid(), tool: 'pen', color, size, opacity, points: coords.map(([x, y]) => ({ x, y })),
  });
  const box = (layer, x, y, w, h, color, size) => line(layer, [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]], color, size);
  const arc = (layer, x, y, radius, first, last, color, size, ratio = 1) => line(layer, Array.from({ length: 31 }, (_, i) => {
    const angle = first + (last - first) * i / 30;
    return [x + Math.cos(angle) * radius, y + Math.sin(angle) * radius * ratio];
  }), color, size);

  line(walls, [[193, 535], [193, 165], [1007, 165], [1007, 715], [295, 715]], wall, 8);
  line(walls, [[193, 639], [193, 715], [295, 715]], wall, 8);
  line(walls, [[211, 534], [211, 183], [989, 183], [989, 697], [211, 697], [211, 639]], wall, 3);
  line(walls, [[210, 639], [309, 639]], dark, 3);
  arc(walls, 211, 639, 99, -Math.PI / 2, 0, soft, 2);
  for (const [a, b] of [[319, 544], [603, 827]]) {
    line(walls, [[a, 684], [b, 684]], soft, 2);
    line(walls, [[a, 704], [b, 704]], '#81a5c5', 6);
    line(walls, [[a, 712], [b, 712]], '#b1cbdf', 2);
    line(walls, [[a, 682], [a, 714]], dark, 3);
    line(walls, [[b, 682], [b, 714]], dark, 3);
  }

  // Kitchen run with individual cabinets, sink and cooktop.
  box(layout, 670, 185, 310, 85, blue, 3);
  box(layout, 902, 270, 78, 159, blue, 3);
  for (const x of [739, 816, 900]) line(layout, [[x, 185], [x, 270]], soft, 2);
  line(layout, [[902, 341], [980, 341]], soft, 2);
  box(layout, 750, 206, 55, 42, blue, 2);
  arc(layout, 778, 226, 4, 0, 2 * Math.PI, blue, 1.7);
  box(layout, 828, 201, 60, 51, blue, 2);
  for (const x of [844, 871]) for (const y of [214, 237]) arc(layout, x, y, 7, 0, 2 * Math.PI, soft, 1.8);

  // Dining table and chairs.
  box(layout, 663, 353, 180, 119, blue, 3.4);
  for (const x of [688, 765]) for (const y of [317, 481]) box(layout, x, y, 43, 27, soft, 2);
  arc(layout, 752, 412, 17, 0, 2 * Math.PI, soft, 1.7);
  arc(layout, 752, 412, 9, 0, 2 * Math.PI, soft, 1.3);

  // Living room with sofa, rug, armchair and coffee table.
  box(layout, 313, 243, 234, 86, blue, 3.2);
  box(layout, 313, 243, 234, 24, blue, 2.2);
  box(layout, 313, 267, 24, 62, blue, 2.2);
  box(layout, 523, 267, 24, 62, blue, 2.2);
  for (const x of [399, 461]) line(layout, [[x, 268], [x, 328]], soft, 2);
  box(layout, 302, 353, 268, 217, '#97a9b6', 1.5);
  box(layout, 312, 363, 248, 197, '#bdcbd4', 1.5);
  arc(layout, 434, 443, 65, 0, 2 * Math.PI, blue, 2.8, .52);
  arc(layout, 469, 453, 15, 0, 2 * Math.PI, soft, 1.7, .7);
  box(layout, 513, 494, 70, 71, blue, 2.5);
  box(layout, 523, 504, 50, 51, soft, 1.6);
  box(layout, 346, 628, 151, 28, blue, 2.5);

  // Dimension guides and handwritten review marks are editable individual strokes.
  line(walls, [[193, 136], [193, 98]], soft, 1.7);
  line(walls, [[1007, 136], [1007, 98]], soft, 1.7);
  line(walls, [[193, 112], [1007, 112]], soft, 1.7);
  for (const x of [193, 1007]) line(walls, [[x - 8, 122], [x + 8, 102]], blue, 2.4);
  line(walls, [[1041, 165], [1070, 165], [1070, 715], [1041, 715]], soft, 1.7);
  for (const y of [165, 715]) line(walls, [[1062, y + 9], [1078, y - 9]], blue, 2.4);
  line(notes, [[873, 328], [867, 310], [838, 294], [792, 289], [745, 293], [693, 302], [654, 319], [636, 346], [631, 390], [634, 432], [648, 477], [677, 505], [726, 520], [772, 522], [823, 512], [862, 491], [882, 452], [888, 402], [884, 357], [873, 325]], red, 4, .9);
  line(notes, [[865, 496], [887, 533], [928, 557], [954, 559]], red, 3.8, .9);
  line(notes, [[936, 545], [954, 559], [937, 566]], red, 3.8, .9);
  line(notes, [[499, 590], [466, 602], [433, 607], [398, 603]], red, 3.4, .8);
  line(notes, [[412, 595], [398, 603], [411, 613]], red, 3.4, .8);
  page.layers = [walls, layout, notes];
  page.active = notes.id;
  return page;
}
